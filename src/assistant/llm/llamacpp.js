/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// llama.cpp's server: the OpenAI-compatible wire, plus the one thing that wire does not
// have, a way to be told a round's size before paying for it.

import GLib from "gi://GLib";

import { ChatEngine } from "./engine.js";
import { OpenAIEngine } from "./openai.js";
import { LlmHttp } from "./http.js";

const LOG_PREFIX = "dot-llm:";

// `POST {apiBase}/chat/completions/input_tokens`: the exact size of the round, chat
// template, tool schemas and placeholders included, for one tokenizer pass.
const COUNTER_PATH = "chat/completions/input_tokens";

// A counting call answers one small object. It is not the 30 s a streamed answer
// gets: a server that cannot count should say so quickly, not after a timeout.
const COUNT_TIMEOUT = 10;

export class LlamaCppEngine extends OpenAIEngine {
  constructor(options = {}) {
    super(options);
    this.name = "llamacpp";
    // Whether this endpoint answers the counting route: false once refused, so it is
    // asked once per run, a fact about one address, so it lives here.
    this.counts = null;
  }

  // The endpoint's own count of the next round, or null when nobody can ask,
  // what null means and what the caller keeps.
  async countTokens(messages, tools, model = "") {
    if (this.counts === false) {
      return null;
    }
    const url = `${this.apiBase}/${COUNTER_PATH}`;
    const payload = { model: model || this.model, messages: messages };
    if (tools && tools.length) {
      payload.tools = tools;
    }
    const started = GLib.get_monotonic_time();
    let answer = null;
    try {
      answer = await LlmHttp.post(
        url,
        payload,
        { apiKey: this.apiKey },
        {
          timeout: COUNT_TIMEOUT,
        },
      );
    } catch (e) {
      // A transport failure says nothing about whether the route exists, so the
      // next round asks again and this one is the estimate's.
      console.warn(LOG_PREFIX, `${url}: ${e.message}`);
      return null;
    }
    const tokens = LlamaCppEngine.#countOf(answer.text);
    if (answer.status < 400 && tokens !== null) {
      LlamaCppEngine.debug(
        `→ ${url} model=${payload.model} messages=${messages.length} ` +
          `tools=${(tools || []).length} ← ${tokens} tokens in ` +
          `${ChatEngine.ms(started)}ms`,
      );
      this.counts = true;
      return tokens;
    }
    const brief = LlamaCppEngine.#brief(answer.text);
    if (tokens === null || [404, 405, 501].includes(answer.status)) {
      // The route is not there, a fact about this endpoint for the rest of the run,
      // said once so the journal does not fill up.
      this.counts = false;
      console.warn(
        LOG_PREFIX,
        `${url} answered HTTP ${answer.status}${brief ? `, ${brief}` : ""}, ` +
          "this model's context stays this app's own estimate",
      );
    } else {
      console.warn(
        LOG_PREFIX,
        `${url}: HTTP ${answer.status}${brief ? `, ${brief}` : ""}`,
      );
    }
    return null;
  }

  // The number a counting call answers: `input_tokens` first, the completion names
  // read too, so a server counting in the wire's own vocabulary still counts.
  static #countOf(text) {
    let row = null;
    try {
      row = JSON.parse(text);
    } catch (e) {
      return null; // an HTML error page is not a count
    }
    for (const key of ["input_tokens", "prompt_tokens", "total_tokens"]) {
      const value = Number(row && row[key]);
      if (Number.isFinite(value) && value >= 0) {
        return value;
      }
    }
    return null;
  }

  // One line out of an error body, short enough to stay a log line.
  static #brief(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);
  }
}
