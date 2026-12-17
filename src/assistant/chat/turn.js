/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The turn's machinery: a message or a press becomes a turn, run until no pending call.

import Gio from "gi://Gio";

import * as Utils from "../../extension/utils.js";
import { ChatMessage, ChatSignal, TurnSink } from "./message.js";
import { ChatPrompt, TITLE_SYSTEM_PROMPT } from "./prompt.js";
import { ToolCall } from "../tool/call.js";
import { ToolImage } from "../tool/image.js";

const LOG_PREFIX = "dot-chat:";

export class ChatTurn {
  // The session the loop runs over: its history and tools, its dialect, its
  // turn state and the signals it emits.
  constructor(session) {
    this._session = session;
    // The naming preflight's in-flight guard: one call per chat, set while the
    // title call is out.
    this._naming = false;
  }

  // `images` are optional captures riding with the text, only the shell's screenshot
  // prompt sends them; a picture with no text is still a message.
  async send(text, images = null) {
    const session = this._session;
    const trimmed = (text || "").trim();
    if (!trimmed && !(images && images.length)) {
      return;
    }
    session.touch();
    if (session._active) {
      // Enter during a stream queues the message; it starts when the turn
      // ends. The capture rides along, or a mid-turn screenshot is dropped.
      session._queued.push({ text: trimmed, images: images });
      return;
    }
    const user = new ChatMessage("user", trimmed);
    session.attach(user, images);
    await this.#runTurn(user);
  }

  // A control press is its own turn, queued like a typed message, no gate: the user's act on a
  // surface the model drew, not a tool call.
  async act(action) {
    const session = this._session;
    session.touch();
    if (session._active) {
      session._queued.push({ action: action });
      return;
    }
    await this.#runTurn(this.#actionMessage(action));
  }

  // The turn's machinery, shared by a typed message and an application action:
  // claim the turn, record the message, run it, then start the next queued one.
  async #runTurn(message) {
    const session = this._session;
    session._active = true;
    session._cancelled = false;
    session._cancellable = new Gio.Cancellable();
    // One segment per question: the user's message and every round the answer
    // takes share an id, because on screen they are one exchange.
    session._turnSegment = ++session._segment;
    session.emit(ChatSignal.CHANGED);

    session._record(message);
    session.emit(ChatSignal.MESSAGE_CREATED, message);
    // Naming waits for the answer stream to prove itself, a preflight ahead of it
    // would queue the reply behind the title call on a single-slot backend.

    try {
      await this.#run();
    } finally {
      session._active = false;
      session._cancellable = null;
      // CHANGED re-sorts the sidebar: the round has stamped lastUsed by now, so
      // the answer that just landed moves to the top.
      session.emit(ChatSignal.CHANGED);
    }

    this.#drainQueue();
  }

  // A queued turn starts when the previous ends; with none left, the next round's count is
  // measured in the background, so the turn does not pay for a round it has not sent.
  #drainQueue() {
    const session = this._session;
    if (session._queued.length && !session._cancelled) {
      const next = session._queued.shift();
      if (next.action) {
        this.act(next.action);
      } else {
        this.send(next.text, next.images);
      }
      return;
    }
    session.measureContext();
  }

  // The press as a user message: the surface's `userMessage`, else the action named with its
  // context, display only, the note row's record.
  #actionMessage(action) {
    const name = String((action || {}).name || "an action");
    const label = action && (action.title || action.surfaceId);
    let text =
      action && action.userMessage
        ? String(action.userMessage)
        : `The user pressed "${name}"` + (label ? ` in "${label}"` : "") + ".";
    const context = action ? action.context : null;
    if (context && Object.keys(context).length) {
      text += `\ncontext: ${JSON.stringify(context)}`;
    }
    const message = new ChatMessage("user", text);
    message.kind = "action";
    message.press = { name: name, label: label ? String(label) : "" };
    return message;
  }

  // The rounds: one stream per round, retried on error, until the answer carries no pending call.
  async #run() {
    const session = this._session;
    let assistant = null;
    let round = 0;
    while (!session._cancelled) {
      round += 1;
      const sink = new TurnSink(session, assistant);
      const payload = session._payload();
      let error = null;
      for (let attempt = 0; attempt < 4 && !session._cancelled; attempt++) {
        if (attempt > 0) {
          // The failed attempt's words start over, or the record carries the
          // concatenation of both attempts.
          sink.reset();
          await Utils.Timer.sleep(1000);
        }
        try {
          await session.llm.stream(
            payload,
            session.tools.definitions(),
            sink,
            session._cancellable,
            session.model,
          );
          error = null;
          break;
        } catch (e) {
          error = e;
          console.warn(
            LOG_PREFIX,
            `stream error (attempt ${attempt + 1}/4):`,
            e.message,
          );
        }
      }
      assistant = sink.assistant;

      if (error !== null && !session._cancelled) {
        const message = assistant || session._createMessage("assistant");
        if (message.content !== "") {
          // The notice follows the round's own words: a line between them, or
          // they run together into one word.
          message.append("\n\n");
        }
        message.append(
          `Unfortunately an API stream connection failure happened: ${error.message}`,
        );
        session.emit(ChatSignal.MESSAGE_UPDATED, message, message.content);
        break;
      }

      const pending = sink.pending();
      if (session._cancelled) {
        // The history stops where it stands, said out loud because a turn
        // cut off after a tool result otherwise reads as the model giving up.
        console.info(
          LOG_PREFIX,
          `turn cancelled in round ${round}: the history stops at ` +
            `${session._messages.length} messages`,
        );
        break;
      }

      if (!pending.length) {
        // End of turn, finish the assistant message and stop.
        if (sink.text) {
          session._record(new ChatMessage("assistant", sink.text));
        } else {
          // A round with neither text nor a tool call ends the turn empty,
          // the line a "read the tool result, said nothing" report turns on.
          console.info(
            LOG_PREFIX,
            `${session.llm.name} answered with neither text nor tool calls ` +
              `(round ${round}, ${session._messages.length} messages in the history)`,
          );
          if (assistant === null) {
            session._createMessage("assistant");
          }
        }
        if (!session.scheduled) {
          session._tts.feed("", true);
        }
        break;
      }

      // Tool segment, the reply is recorded together with its tool calls.
      const entry = new ChatMessage("assistant", sink.text);
      entry.toolCalls = pending.map((call) => ({
        id: call.id,
        type: "function",
        function: {
          name: call.name,
          arguments: ChatPrompt.validArguments(call.args),
        },
      }));
      session._record(entry);

      for (const call of pending) {
        if (session._cancelled) {
          break;
        }
        const result = await this.#runTool(call);
        const toolMessage = new ChatMessage("tool", result.result);
        toolMessage.toolCallId = call.id;
        // Pixels ride the record, not the text, the note row prints the text, the model
        // is shown the image (_payload).
        toolMessage.images =
          result.images && result.images.length ? result.images : null;
        toolMessage.thumb = result.thumb || null;
        session._record(toolMessage);
      }
    }
    // A turn that produced no delta at all (an error, an empty reply) still
    // gets named, the preflight falls back to the first line.
    this.nameOnce();
    // Stamp the turn's end as last use before the save, so disk and sidebar
    // show the same value.
    session.touch();
    session.save();
  }

  // One call through the table: the gate as for any call, the envelope the note row draws.
  async #runTool(call) {
    const session = this._session;
    // Malformed arguments reach the handler as raw text, the model sees what
    // it asked for (`ToolCall.args` owns the parse and the fallback).
    const args = ToolCall.args(call.args);
    // Logged before the gate runs: a call missing here was never asked for, a model
    // that stopped talking, versus a prompt that never landed.
    console.info(LOG_PREFIX, `tool call: ${call.name} ${call.args || "{}"}`);
    // A source's meta entry is drawn as the tool it dispatches to (`gnome::window_list`),
    // with that tool's arguments, the envelope is this app's shape (window/turnNotes.js).
    const shown = session.tools.resolve(call.name, args);
    session.emit(ChatSignal.TOOL_CALL, {
      callId: call.id,
      name: shown.name,
      arguments: shown.arguments,
      source: shown.source,
      list: shown.list,
    });
    const result = await session.tools.call(call.name, args);
    // A `list` answer's definitions are worth their tokens for the one round
    // they are read in; the next call on that source replaces them (#dropToolList).
    if (result.evict) {
      this.#dropToolList(result.evict, result.evictText);
    }
    // The small copy is made once, here: the note row draws it, the record
    // keeps it for the store, the model never sees a worse copy of a full one.
    if (result.images && result.images.length) {
      result.thumb = ToolImage.thumbnail(result.images[0]);
    }
    // The flag is the tool's own: a crop answers with images too but must not replace
    // the screen it was cut from.
    if (result.capture) {
      session._setOriginal(result.images);
    }
    session.emit(ChatSignal.TOOL_RESULT, {
      callId: call.id,
      name: shown.name,
      result: result.result,
      success: result.success,
      thumb: result.thumb || null,
    });
    return result;
  }

  // Replaces an `action=list` reply's text with the table's marker, the `tool_calls`
  // entry stays paired (a broken pair answers 400), and the chunk on disk keeps its definitions.
  #dropToolList(service, text) {
    const asked = new Map();
    let dropped = 0;
    for (const message of this._session._messages) {
      for (const call of message.toolCalls || []) {
        asked.set(call.id, call.function || {});
      }
      if (message.role !== "tool" || message.dropped || !message.toolCallId) {
        continue;
      }
      const call = asked.get(message.toolCallId);
      if (!call || call.name !== service) {
        continue;
      }
      let action = "";
      try {
        action = JSON.parse(call.arguments || "{}").action || "";
      } catch (e) {
        continue;
      }
      if (action !== "list") {
        continue;
      }
      message.content = text;
      message.dropped = true;
      dropped += 1;
    }
    if (dropped) {
      console.info(
        LOG_PREFIX,
        `dropped ${dropped} ${service} tool list(s) from the history`,
      );
    }
  }

  // The naming preflight: one call per chat, on the first delta, or the turn's end if none.
  nameOnce() {
    const session = this._session;
    if (session.title || this._naming) {
      return;
    }
    const first = session._messages.find((message) => message.role === "user");
    if (!first) {
      return;
    }
    this._naming = true;
    this.#nameFrom(first.content);
  }

  // Preflight: a standalone tiny call, never ahead of the answer, so a
  // single-slot backend cannot queue the answer behind the title.
  async #nameFrom(text) {
    const session = this._session;
    let title = "";
    try {
      const raw = await session.llm.complete(
        [
          { role: "system", content: TITLE_SYSTEM_PROMPT },
          { role: "user", content: text },
        ],
        session.model,
      );
      title = ChatPrompt.cleanTitle(raw);
      console.debug(LOG_PREFIX, `title call answered: ${JSON.stringify(raw)}`);
    } catch (e) {
      console.warn(LOG_PREFIX, "title error:", e.message);
    } finally {
      this._naming = false;
    }
    // Only the model's own name is set: a failed or empty call leaves the
    // chat unnamed ("New chat") and the next turn tries again.
    if (title) {
      session.setChatTitle(title);
    }
  }
}
