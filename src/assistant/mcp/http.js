/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The Streamable HTTP client: one POST per message, JSON or SSE back. The GET
// half is deliberately not implemented; a 404 on our id means SessionGone.

import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

import * as Utils from "../../extension/utils.js";
import { USER_AGENT } from "../../interface.js";
import { JsonRpc, SessionGone } from "./jsonrpc.js";

const LOG_PREFIX = "dot-mcp-http:";

// Connect is the socket's; a tool call gets the long one because an external
// server's tool can be doing anything, or waiting on a permission modal.
const REQUEST_TIMEOUT = 60;
const CALL_TIMEOUT = 300;

export class HttpTransport {
  static #promised = false;

  // Soup's buffered read is the async call this transport awaits; GJS does not
  // wrap an introspected method on its own.
  static ensureAsync() {
    if (HttpTransport.#promised) {
      return;
    }
    Utils.Promisify.ensure([
      [Soup.Session.prototype, "send_and_read_async", "send_and_read_finish"],
    ]);
    HttpTransport.#promised = true;
  }

  // `url` is the MCP endpoint itself (what the user typed); `headers` are the
  // server's extra ones, an Authorization for a hosted server is the usual case.
  constructor(url, options = {}) {
    HttpTransport.ensureAsync();
    this.url = url;
    this.headers = options.headers || {};
    this.sessionId = "";
    this.protocolVersion = "";
    this._http = new Soup.Session({
      timeout: options.timeout || REQUEST_TIMEOUT,
    });
  }

  static callTimeout() {
    return CALL_TIMEOUT;
  }

  // POST one message and read the reply: the JSON-RPC message the server sent,
  // or null when the message was a notification (the spec's 202, no body).
  async send(message) {
    const request = this.#request(message);
    let bytes = null;
    try {
      bytes = await this._http.send_and_read_async(
        request,
        GLib.PRIORITY_DEFAULT,
        null,
      );
    } catch (e) {
      throw new Error(`${this.url}: ${e.message}`);
    }
    const status = request.status_code;
    const body = bytes ? new TextDecoder().decode(bytes.get_data()) : "";
    if (status === 404 && this.sessionId) {
      throw new SessionGone(`${this.url}: session ${this.sessionId} is gone`);
    }
    if (status === 202 || (status >= 200 && status < 300 && !body)) {
      return null;
    }
    if (status >= 400) {
      // The body is the whole report: an MCP server that refuses says why in
      // it, and a proxy in front of one says why in HTML.
      const detail = body ? `, ${body.replace(/\s+/g, " ").slice(0, 300)}` : "";
      throw new Error(
        `${this.url}: HTTP ${status} ${request.reason_phrase || ""}${detail}`.trim(),
      );
    }
    const id = message.id ?? null;
    const reply = this.#reply(request, body, id);
    const header = request.get_response_headers().get_one("mcp-session-id");
    if (header) {
      this.sessionId = header;
    }
    return reply;
  }

  // The polite goodbye. A server that does not support it answers 405, which is
  // not a failure, the session is over either way.
  async close() {
    if (!this.sessionId) {
      return;
    }
    const request = new Soup.Message({
      method: "DELETE",
      uri: GLib.Uri.parse(this.url, GLib.UriFlags.NONE),
    });
    this.#writeHeaders(request);
    try {
      await this._http.send_and_read_async(
        request,
        GLib.PRIORITY_DEFAULT,
        null,
      );
    } catch (e) {
      console.debug(LOG_PREFIX, `DELETE ${this.url} failed:`, e.message);
    }
    this.sessionId = "";
  }

  #request(message) {
    const request = new Soup.Message({
      method: "POST",
      uri: GLib.Uri.parse(this.url, GLib.UriFlags.NONE),
    });
    this.#writeHeaders(request);
    request.set_request_body_from_bytes(
      "application/json",
      new GLib.Bytes(new TextEncoder().encode(JSON.stringify(message))),
    );
    return request;
  }

  #writeHeaders(request) {
    const headers = request.get_request_headers();
    // The spec requires both types in Accept even for a JSON-only client: a
    // server that can only stream refuses one that does not name event-stream.
    headers.append("Accept", "application/json, text/event-stream");
    // Dot's own identity; a server row that configures its own User-Agent
    // replaces it below, the user's choice wins.
    headers.append("User-Agent", USER_AGENT);
    if (this.sessionId) {
      headers.append("Mcp-Session-Id", this.sessionId);
    }
    if (this.protocolVersion) {
      headers.append("MCP-Protocol-Version", this.protocolVersion);
    }
    for (const [name, value] of Object.entries(this.headers)) {
      headers.replace(name, String(value));
    }
  }

  // The reply body, read by its content type.
  #reply(request, body, id) {
    const type = (request.get_response_headers().get_one("content-type") || "")
      .split(";")[0]
      .trim();
    if (type === "text/event-stream") {
      return JsonRpc.readSse(body, id);
    }
    if (!body) {
      return null;
    }
    return JsonRpc.parse(body);
  }
}
