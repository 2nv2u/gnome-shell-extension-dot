/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// What every chat dialect has in common and nothing of the wire: the address and key,
// the traffic log, the read-back shapes, no libsoup; the sockets live in http.js.

import GLib from "gi://GLib";

const LOG_PREFIX = "dot-llm:";

// The fallbacks for a row the preferences never filled in, every model row carries
// its own endpoint now (`llm-models`), so these are not a preference.
export const DEFAULT_API_BASE = "http://amy.2nv2u.net:8090/v1";
export const DEFAULT_API_KEY = "llama";

export class ChatEngine {
  // -v / -vv on the command line; an error response's body is never gated,
  // it rides in the exception the caller reports.
  static verbose = 0;

  static debug(...args) {
    // -vv: the writer drops DEBUG below that anyway, and gating here is what
    // keeps the request line from building its own JSON string for nothing.
    if (ChatEngine.verbose > 1) {
      console.debug(LOG_PREFIX, ...args);
    }
  }

  // `apiBase` arrives already resolved for one model row; trailing slashes are off,
  // because every route this family asks for appends one path to it.
  constructor(options = {}) {
    // The dialect's own name: what the traffic log, the engine table and the
    // chat's "answered with nothing" line call this wire.
    this.name = "chat";
    // The model id to ask when a call names none, every real call carries its own,
    // so this is only the fallback for whichever row built the engine.
    this.model = options.model || "";
    this.apiBase = String(options.apiBase || "").replace(/\/+$/, "");
    // An empty key sends no Authorization header at all, which is what an
    // endpoint without auth wants.
    this.apiKey = options.apiKey ?? "";
  }

  // What a chat asks an endpoint to do: the base declines what it cannot answer,
  // so the honest default for `countTokens` is null.
  async countTokens(messages, tools, model = "") {
    return null;
  }

  // -- the shapes the chat layer reads back, not the wire's --

  // A message's text, whether its content is a string or a list of parts, the
  // image a tool captured rides on a parts list (chat.js `_payload`).
  static textContent(message) {
    const content = (message || {}).content;
    if (typeof content === "string") {
      return content;
    }
    if (Array.isArray(content)) {
      return content
        .filter((part) => part && part.type === "text")
        .map((part) => part.text || "")
        .join("");
    }
    return "";
  }

  // An endpoint's usage line, normalised to three numbers, one place reads that
  // shape, so the traffic log and the chat's count cannot disagree.
  static usage(usage) {
    const prompt = Number(usage && usage.prompt_tokens) || 0;
    const completion = Number(usage && usage.completion_tokens) || 0;
    return {
      prompt: prompt,
      completion: completion,
      total: Number(usage && usage.total_tokens) || prompt + completion,
    };
  }

  // How long a call took, in the unit the traffic log prints.
  static ms(since) {
    return Math.round((GLib.get_monotonic_time() - since) / 1000);
  }
}
