/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

// The chat's token count: reported cost, the next round's estimate, the endpoint's measured count.

import { LLMModel } from "../../interface.js";
import { ChatEngine } from "../llm/engine.js";

const LOG_PREFIX = "dot-chat:";

// What one token costs in characters, for this chat's own estimate (`estimate`),
// the status row's fallback when no dialect counted the round for itself.
const CHARS_PER_TOKEN = 4;

export class ContextCount {
  constructor(session) {
    this.session = session;
    // What the endpoints reported these rounds cost, in their own count; `rounds` staying
    // 0 means no backend sent a usage line, the case the popover's estimate stands in for.
    this.usage = ContextCount.empty();
    // The endpoint's own count with the round signature it was counted from, a longer
    // history retires it; `_counting`/`_countFailed` stop a repainting popover re-asking.
    this._measured = null;
    this._counting = "";
    this._countFailed = "";
  }

  static empty() {
    return { prompt: 0, completion: 0, total: 0, rounds: 0, last: null };
  }

  // Stored names, not the wire's `prompt_tokens`: `_usageRow` writes them, `restore` reads them.
  static normalise(row) {
    const usage = ContextCount.empty();
    if (!row) {
      return usage;
    }
    usage.prompt = Number(row.prompt) || 0;
    usage.completion = Number(row.completion) || 0;
    usage.total = Number(row.total) || 0;
    usage.rounds = Number(row.rounds) || 0;
    if (row.last) {
      usage.last = {
        prompt: Number(row.last.prompt) || 0,
        completion: Number(row.last.completion) || 0,
        total: Number(row.last.total) || 0,
      };
    }
    return usage;
  }

  // One round's usage chunk, normalised and added to the running total, not a dirty
  // flag: the turn that earned it already dirties the chat for its messages.
  note(usage) {
    const one = ChatEngine.usage(usage);
    if (!one.prompt && !one.completion && !one.total) {
      return; // a chunk that says nothing is not a round that cost nothing
    }
    this.usage.prompt += one.prompt;
    this.usage.completion += one.completion;
    this.usage.total += one.total;
    this.usage.rounds += 1;
    this.usage.last = one;
  }

  // What it cost goes with the conversation: old totals would report rounds nobody asked for.
  reset() {
    this.usage = ContextCount.empty();
    this._measured = null;
    this._counting = "";
    this._countFailed = "";
  }

  // What the next round costs, counted here; `measured` is the endpoint's own figure for
  // this round (the popover drops its `≈`); pictures count but stay out.
  estimate() {
    const round = this.#round();
    const row = LLMModel.byId(
      (this.session.config.llm || {}).models,
      this.session.model,
    );
    return {
      tokens: Math.ceil((round.chars + round.toolChars) / CHARS_PER_TOKEN),
      history: Math.ceil(round.chars / CHARS_PER_TOKEN),
      toolTokens: Math.ceil(round.toolChars / CHARS_PER_TOKEN),
      window: (row && row.contextWindow) || 0,
      messages: this.session._messages.length,
      images: round.images,
      model: this.session.model,
      measured: this.#measuredFor(round),
    };
  }

  // The next round's request and its character count, one builder for both, so the two
  // figures describe the same bytes (a capture's note counts, its thumbnail does not).
  #round() {
    const messages = this.session._payload();
    const tools = this.session.tools ? this.session.tools.definitions() : [];
    let chars = 0;
    let images = 0;
    for (const message of messages) {
      chars += ChatEngine.textContent(message).length;
      if (Array.isArray(message.content)) {
        images += message.content.filter(
          (part) => part && part.type === "image_url",
        ).length;
      }
    }
    const toolChars = tools.length ? JSON.stringify(tools).length : 0;
    return {
      messages: messages,
      tools: tools,
      chars: chars,
      toolChars: toolChars,
      images: images,
      // Which round this is: every input that changes the bytes, pictures included, a
      // capture under a textless message changes no other count.
      signature: [
        this.session.model,
        messages.length,
        chars,
        toolChars,
        images,
      ].join("|"),
    };
  }

  // The endpoint's count only while it matches this round's signature, a grown history
  // or a changed model retires it, and the row goes back to the estimate.
  #measuredFor(round) {
    return this._measured && this._measured.signature === round.signature
      ? this._measured.tokens
      : null;
  }

  // The endpoint's own count of the next round's body, messages and tool definitions,
  // since template and schemas are a large part of a small window's spend; asked once per round.
  measure() {
    if (typeof this.session.llm.countTokens !== "function") {
      return null; // the mock client answers a count with nothing to count
    }
    const round = this.#round();
    const known = this.#measuredFor(round);
    if (known !== null) {
      return known;
    }
    if (this._countFailed === round.signature) {
      return null; // this round's ask already came back empty
    }
    // Asked for and not answered yet: the same promise, so a second caller looks
    // at the first ask's answer instead of putting a second request out.
    if (this._counting && this._counting.signature === round.signature) {
      return this._counting.promise;
    }
    const ask = this.session.llm
      .countTokens(round.messages, round.tools, this.session.model)
      .then((tokens) => {
        return this.#acceptCount(round.signature, tokens);
      })
      .catch((e) => {
        this._countFailed = round.signature;
        console.warn(LOG_PREFIX, `context count: ${e.message}`);
        return null;
      });
    this._counting = { signature: round.signature, promise: ask };
    return ask;
  }

  // One counting answer kept, or the round marked uncountable, a per-round verdict,
  // not the conversation's: a longer history is asked about again.
  #acceptCount(signature, tokens) {
    if (tokens === null || tokens === undefined || tokens === "") {
      this._countFailed = signature;
      return null;
    }
    const count = Number(tokens);
    if (!Number.isFinite(count) || count < 0) {
      this._countFailed = signature;
      return null;
    }
    this._measured = { signature: signature, tokens: count };
    return count;
  }
}
