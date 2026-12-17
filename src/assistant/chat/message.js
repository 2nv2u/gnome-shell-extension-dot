/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { A2Surface } from "../a2ui/surface.js";
import { ToolImage } from "../tool/image.js";

// Signals the stream emits: message-created/updated (ChatMessage), tool-call/tool-result
// (event dicts), title (text), changed (stream state), surface-changed (A2UI surface or null).
export const ChatSignal = {
  MESSAGE_CREATED: "message-created",
  MESSAGE_UPDATED: "message-updated",
  TOOL_CALL: "tool-call",
  TOOL_RESULT: "tool-result",
  TITLE: "title",
  CHANGED: "changed",
  SURFACE: "surface-changed",
};

export class ChatMessage {
  #thumb = null;
  #thumbTried = false;

  constructor(role, content = "") {
    this.role = role;
    this.content = content;
    this.date = new Date();
    this.toolCalls = null;
    this.toolCallId = null;
    // Set when an `action=list` reply's text became the `ToolTable.droppedText` marker
    // (#dropToolList); not serialized, and it stops a later meta call rewriting it again.
    this.dropped = false;
    // What a tool captured or the shell attached to a prompt: [{data, mime,
    // width, height}]. Memory only, see historyJson and _payload.
    this.images = null;
    // kind: "reasoning" display-only (never recorded, stored or sent); "visual" a frozen record,
    // stored, drawn, never sent (§2); "action" a press, sent, drawn in the note row, not a bubble.
    this.kind = "";
    // A visual's A2UI surface (kind `"visual"`): the frozen record the stream draws
    // and the store writes, display only, `json()` carries none of it.
    this.surface = null;
    // A press's words (kind `"action"`): {name, label} for the note row's disc, display only.
    this.press = null;
    // Which display bubble this entry was cut from, see ChatSession._record.
    // Serialized for the store (`stored()`), never for the model (`json()`).
    this.segment = 0;
  }

  // The capture's copy (160x90 JPEG, ToolImage.thumbnail), read through this accessor so
  // a rebuilt bubble cannot disagree; the attempt is remembered, not retried per ask.
  get thumb() {
    if (
      !this.#thumb &&
      !this.#thumbTried &&
      this.images &&
      this.images.length
    ) {
      this.#thumbTried = true;
      this.#thumb = ToolImage.thumbnail(this.images[0]);
    }
    return this.#thumb;
  }

  set thumb(copy) {
    this.#thumb = copy && copy.data ? copy : null;
    this.#thumbTried = true;
  }

  append(text, finished = false) {
    this.content += text || "";
    return finished;
  }

  // Whether this record draws a bubble row, the one rule drawnCount and the rebuild
  // share.
  draws() {
    return (
      this.role !== "tool" &&
      this.kind !== "reasoning" &&
      this.kind !== "action" &&
      Boolean(this.content || this.thumb || this.kind === "visual")
    );
  }

  json() {
    const out = { role: this.role, content: this.content };
    if (this.toolCalls) {
      out.tool_calls = this.toolCalls;
    }
    if (this.toolCallId) {
      out.tool_call_id = this.toolCallId;
    }
    if (this.images) {
      out.images = this.images;
    }
    return out;
  }

  // The store's record without the pixels: a base64 PNG is a megabyte and the
  // history rides every later turn; a reopened chat keeps the tool's text plus the copy.
  stored() {
    const out = this.json();
    delete out.images;
    if (this.segment) {
      out.segment = this.segment;
    }
    // When the message happened, for the stream's time stamps only. `json()`
    // is what the model is asked with, and it carries no dates.
    out.date = this.date ? this.date.getTime() : null;
    if (this.thumb && this.thumb.data) {
      out.thumb = this.thumb;
    }
    // The display kind and what it carries; none of it rides `json()`, the wire text alone.
    if (this.kind) {
      out.kind = this.kind;
    }
    if (this.press) {
      out.press = this.press;
    }
    if (this.surface) {
      out.surface = this.surface.toStored();
    }
    return out;
  }

  static fromJson(data) {
    const message = new ChatMessage(
      data.role || "assistant",
      data.content || "",
    );
    if (data.tool_calls) {
      message.toolCalls = data.tool_calls;
    }
    if (data.tool_call_id) {
      message.toolCallId = data.tool_call_id;
    }
    // The bubble id comes back with the entry, or the "clear everything after this
    // answer" act has nothing to match on.
    message.segment = Number(data.segment) || 0;
    // A chat stored before time stamps carry none: null, so the stream says
    // nothing about the time rather than guessing the moment of the reopen.
    message.date = data.date ? new Date(Number(data.date)) : null;
    // A stored copy with no pixels is an older chat file, no picture at all.
    if (data.thumb && data.thumb.data) {
      message.thumb = data.thumb;
    }
    // A visual's kind and surface come back with the entry, so the stream redraws
    // the record it drew before the restart.
    message.kind = data.kind || "";
    // A press's words come back the same way: the note row redraws its disc.
    if (data.press && typeof data.press === "object") {
      message.press = data.press;
    }
    if (data.surface && typeof data.surface === "object") {
      message.surface = A2Surface.fromStored(data.surface);
    }
    return message;
  }
}

// One streaming segment, the sink a dialect drives as the answer arrives.
export class TurnSink {
  constructor(session, assistant) {
    this.session = session;
    this.assistant = assistant;
    this.text = "";
    this.reasoning = null;
    this._calls = new Map();
    this._order = [];
    // Whether this round's words have begun: later rounds land on the same bubble, separated.
    this._spoke = false;
    // The prior rounds' words the bubble already carries: a retry truncates back
    // to here, the failed attempt's partial deltas dropping with them.
    this._base = assistant ? assistant.content.length : 0;
  }

  // A retry starts the round's words over: the attempt's partial deltas drop from
  // the display and from what the record would carry, the calls clear, and the
  // half-spoken sentence stops so the retry speaks clean.
  reset() {
    this.text = "";
    this._spoke = false;
    this._calls.clear();
    this._order = [];
    if (this.assistant) {
      this.assistant.content = this.assistant.content.slice(0, this._base);
      this.session.emit(
        ChatSignal.MESSAGE_UPDATED,
        this.assistant,
        this.assistant.content,
      );
    }
    if (this.reasoning) {
      this.reasoning.content = "";
      this.session.emit(ChatSignal.MESSAGE_UPDATED, this.reasoning, "");
    }
    this.session._tts.stopPlayback();
  }

  onContent(text) {
    this.session._nameOnce();
    this.text += text;
    if (this.assistant === null) {
      this.assistant = this.session._createMessage("assistant");
    } else if (text !== "" && !this._spoke && this.assistant.content !== "") {
      // Display only: the recorded entries hold each round's words alone, and
      // a reopened chat draws each round as its own bubble.
      this.assistant.append("\n\n");
    }
    if (text !== "") {
      this._spoke = true;
    }
    this.assistant.append(text);
    this.session.emit(ChatSignal.MESSAGE_UPDATED, this.assistant, text);
    // A scheduled chat speaks only when the round asks to: its answers are read
    // in a journal, not performed at the user.
    if (!this.session.scheduled) {
      this.session._tts.feed(text);
    }
  }

  onReasoning(text) {
    this.session._nameOnce();
    if (this.reasoning === null) {
      this.reasoning = this.session._createMessage(
        "assistant",
        "",
        "reasoning",
      );
    }
    this.reasoning.append(text);
    this.session.emit(ChatSignal.MESSAGE_UPDATED, this.reasoning, text);
  }

  onToolCalls(calls) {
    this.session._nameOnce();
    for (const call of calls || []) {
      const index = call.index === undefined ? this._order.length : call.index;
      if (!this._calls.has(index)) {
        this._calls.set(index, { id: "", name: "", args: "" });
        this._order.push(index);
      }
      const entry = this._calls.get(index);
      if (call.id) {
        entry.id = call.id;
      }
      const fn = call.function || {};
      if (fn.name) {
        entry.name += fn.name;
      }
      if (fn.arguments) {
        entry.args += fn.arguments;
      }
    }
  }

  // The endpoint's own count for this round, when it sends one: no signal goes out,
  // the status popover is rebuilt when it opens.
  onUsage(usage) {
    this.session._noteUsage(usage);
  }

  // [{id, name, args}] in arrival order, the calls this segment wants run.
  pending() {
    return this._order.map((index) => this._calls.get(index));
  }
}
