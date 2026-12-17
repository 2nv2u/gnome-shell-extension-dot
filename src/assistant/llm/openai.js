/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The OpenAI-compatible chat-completions dialect, plain HTTP, no SDK. A wire that is
// not this one is a class of its own, never a flag; the socket is http.js's.

import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { ChatEngine } from "./engine.js";
import { LlmHttp } from "./http.js";

const LOG_PREFIX = "dot-llm:";

// Seconds, a laptop's first token can take a while, but a stopped turn must not
// hold a connection open.
const STREAM_TIMEOUT = 30;

export class OpenAIEngine extends ChatEngine {
  constructor(options = {}) {
    super(options);
    this.name = "openai";
    // Opt-in on a streaming reply; an endpoint that refuses the parameter is
    // told to stop asking (`_sse`).
    this.usageOptIn = true;
    // The reasoning level every chat asks with ("" = send no parameter); an
    // endpoint that refuses it is told to stop asking the same way (`_sse`).
    this.reasoning = String(options.reasoning || "");
  }

  // `model` overrides the configured id for this one call (the chat's own
  // model, picked at the composer's model button); empty keeps the default.
  // `withReasoning` is false for the title preflight: a name is not worth
  // reasoning tokens.
  _payload(messages, tools, model = "", withReasoning = true) {
    const payload = {
      model: model || this.model,
      messages: messages,
      stream: true,
    };
    // The endpoint's own count, asking is what makes the popover's number a
    // measurement; its chunk carries no choices.
    if (this.usageOptIn !== false) {
      payload.stream_options = { include_usage: true };
    }
    if (withReasoning && this.reasoning) {
      payload.reasoning_effort = this.reasoning;
    }
    if (tools && tools.length) {
      payload.tools = tools;
    }
    return payload;
  }

  // How many images a request carries, the number that explains a body size
  // the message count does not.
  static #images(payload) {
    let count = 0;
    for (const message of payload.messages || []) {
      if (Array.isArray(message.content)) {
        count += message.content.filter(
          (part) => part && part.type === "image_url",
        ).length;
      }
    }
    return count;
  }

  // Reads the SSE body line by line and hands every `data:` payload to
  // `onEvent`, until [DONE], EOF, or the cancellable fires.
  async _sse(payload, onEvent, cancellable) {
    const url = `${this.apiBase}/chat/completions`;
    const started = GLib.get_monotonic_time();
    OpenAIEngine.debug(
      `→ ${url} model=${payload.model} reasoning=${payload.reasoning_effort || "off"} ` +
        `messages=${payload.messages.length} tools=${(payload.tools || []).length} ` +
        `images=${OpenAIEngine.#images(payload)} body=${JSON.stringify(payload).length} chars`,
    );

    let reply = null;
    try {
      reply = await LlmHttp.open(
        url,
        payload,
        { apiKey: this.apiKey },
        {
          timeout: STREAM_TIMEOUT,
          accept: "text/event-stream",
          cancellable: cancellable,
        },
      );
    } catch (e) {
      if (
        e &&
        (e.code === Gio.IOErrorEnum.CANCELLED ||
          e.matches?.(Gio.IOErrorEnum.CANCELLED))
      ) {
        return;
      }
      throw new Error(`${this.apiBase}: ${e.message}`);
    }
    if (reply.status >= 400) {
      // The body answers "why did it refuse", the status line alone never says
      // what a 400 over a follow-up round after a tool result meant.
      const detail = LlmHttp.errorBody(reply.body);
      // A refused usage opt-out comes off the payload and the round is asked again,
      // safe and bounded: nothing was read, and the retry carries no field.
      if (payload.stream_options && detail.includes("stream_options")) {
        console.warn(
          LOG_PREFIX,
          `${this.apiBase} refuses stream_options, its token counts stay ` +
            "hidden and the popover reports this app's own estimate",
        );
        this.usageOptIn = false;
        delete payload.stream_options;
        return this._sse(payload, onEvent, cancellable);
      }
      // A refused level comes off the payload and the round is asked again,
      // the same bounded retry: nothing was read, and from then on the
      // endpoint's own default decides.
      if (payload.reasoning_effort && detail.includes("reasoning_effort")) {
        console.warn(
          LOG_PREFIX,
          `${this.apiBase} refuses reasoning_effort, the level stays off and ` +
            "the endpoint's own default decides",
        );
        this.reasoning = "";
        delete payload.reasoning_effort;
        return this._sse(payload, onEvent, cancellable);
      }
      throw new Error(
        `${this.apiBase}: HTTP ${reply.status} ` +
          `${reply.reason}${detail ? `, ${detail}` : ""}`.trim(),
      );
    }
    OpenAIEngine.debug(
      `← HTTP ${reply.status} after ${ChatEngine.ms(started)}ms`,
    );

    const seen = {
      events: 0,
      content: 0,
      reasoning: 0,
      calls: 0,
      finish: "",
      usage: null,
    };
    const lines = LlmHttp.reader(reply.body);
    try {
      for (;;) {
        const raw = await LlmHttp.readLine(lines, cancellable);
        if (raw === null) {
          return; // EOF or cancel, the stream simply ends
        }
        const line = raw.trim();
        if (!line.startsWith("data:")) {
          continue;
        }
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          return;
        }
        let event = null;
        try {
          event = JSON.parse(data);
        } catch (e) {
          continue; // a partial or garbage line is not an event
        }
        OpenAIEngine.#tally(seen, event);
        if (ChatEngine.verbose > 1 && seen.events === 1) {
          OpenAIEngine.debug(`  first event: ${data.slice(0, 300)}`);
        }
        onEvent(event);
      }
    } finally {
      // What the round actually produced, the difference between a model that
      // stopped, a backend that truncated, and a stream that never started.
      OpenAIEngine.debug(
        `← ${seen.events} event(s) in ${ChatEngine.ms(started)}ms: ${seen.content} chars, ` +
          `${seen.reasoning} reasoning, ${seen.calls} tool-call delta(s)` +
          `${seen.finish ? `, finish_reason=${seen.finish}` : ", no finish_reason"}` +
          `${seen.usage ? `, tokens ${OpenAIEngine.#tokenLine(seen.usage)}` : ""}`,
      );
      if (seen.events === 0) {
        // A warning, not info: this is the one thing about a round worth seeing
        // with no flags at all, the answer was empty and nothing said so.
        console.warn(
          LOG_PREFIX,
          `${this.apiBase} answered ${payload.model} with no events at all`,
        );
      }
    }
  }

  // Counts one SSE event without touching what `onEvent` gets.
  static #tally(seen, event) {
    seen.events += 1;
    for (const choice of event.choices || []) {
      const delta = choice.delta || {};
      seen.content += (delta.content || "").length;
      seen.reasoning += (delta.reasoning_content || "").length;
      seen.calls += (delta.tool_calls || []).length;
      if (choice.finish_reason) {
        seen.finish = choice.finish_reason;
      }
    }
    if (event.usage) {
      // The chunk a backend puts after the last choice, some send it unasked, some
      // never, which is why the popover says which of the two numbers it shows.
      seen.usage = event.usage;
    }
  }

  static #tokenLine(usage) {
    const one = ChatEngine.usage(usage);
    return `${one.prompt} in / ${one.completion} out / ${one.total} total`;
  }

  // Streams one completion. `sink` sees content, reasoning and tool-call
  // deltas; returns when the stream is done or cancelled.
  async stream(messages, tools, sink, cancellable = null, model = "") {
    await this._sse(
      this._payload(messages, tools, model),
      (event) => this._dispatch(event, sink),
      cancellable,
    );
  }

  _dispatch(event, sink) {
    for (const choice of event.choices || []) {
      const delta = choice.delta || {};
      if (delta.content) {
        sink.onContent(delta.content);
      }
      if (delta.reasoning_content) {
        sink.onReasoning(delta.reasoning_content);
      }
      if (delta.tool_calls) {
        sink.onToolCalls(delta.tool_calls);
      }
    }
    if (event.usage) {
      sink.onUsage(event.usage);
    }
  }

  // A small standalone call, the chat title preflight. No tools, no history,
  // so a single-slot backend never queues the answer behind it, and no level:
  // a name is not worth reasoning tokens.
  async complete(messages, model = "") {
    let text = "";
    await this._sse(
      this._payload(messages, null, model, false),
      (event) => {
        for (const choice of event.choices || []) {
          text += (choice.delta || {}).content || "";
        }
      },
      null, // cancellable, GJS counts it as an argument even when it is null
    );
    return text.trim();
  }

  // No counting route in this shape, the wire reports a round's tokens in the
  // reply's usage chunk and answers nothing beforehand.
}
