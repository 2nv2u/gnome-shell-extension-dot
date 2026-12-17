/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The one module in `llm/` that touches libsoup, the way `mcp/http.js` does over there:
// the socket stays here and nothing here decides what a request means.

import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Soup from "gi://Soup?version=3.0";

import * as Utils from "../../extension/utils.js";
import { USER_AGENT } from "../../interface.js";

// The one default every caller overrides: a streamed answer and a counting call
// are not patient about the same thing.
const DEFAULT_TIMEOUT = 30;

export class LlmHttp {
  static #promised = false;

  // The two async calls the engines await (Soup's send, the line reader) only
  // become awaitable once promisified, GJS keeps the C callback required.
  static ensureAsync() {
    if (LlmHttp.#promised) {
      return;
    }
    Utils.Promisify.ensure([
      [Soup.Session.prototype, "send_async", "send_finish"],
      [Gio.DataInputStream.prototype, "read_line_async", "read_line_finish"],
    ]);
    LlmHttp.#promised = true;
  }

  // POST one JSON body and hand back the status and the **body stream**, unread,
  // the streaming path reads an answer over minutes, so nothing may drain it first.
  static async open(url, payload, auth = {}, options = {}) {
    LlmHttp.ensureAsync();
    // One session per request, as every one of these is a connection of its own:
    // a stream holds it for as long as the answer takes.
    const session = new Soup.Session({
      timeout: options.timeout || DEFAULT_TIMEOUT,
    });
    const message = LlmHttp.#request(
      url,
      payload,
      auth,
      options.accept || "application/json",
    );
    const body = await session.send_async(
      message,
      GLib.PRIORITY_DEFAULT,
      options.cancellable || null,
    );
    return {
      status: message.status_code,
      reason: message.reason_phrase || "",
      body: body,
    };
  }

  // POST answered whole, status and text, not a parsed body: a missing route
  // answers with HTML, and the caller has to tell that from a number.
  static async post(url, payload, auth = {}, options = {}) {
    const reply = await LlmHttp.open(url, payload, auth, {
      timeout: options.timeout,
      accept: "application/json",
    });
    return {
      status: reply.status,
      reason: reply.reason,
      text: await LlmHttp.readAll(reply.body),
    };
  }

  // A body as a line reader, `data:` lines and a JSON object's one line alike;
  // `close_base_stream` so the connection goes when the reader does.
  static reader(body) {
    return new Gio.DataInputStream({
      base_stream: body,
      close_base_stream: true,
    });
  }

  // One line, decoded, or `null` when the body is over: the last line, a
  // cancelled read and a read that went away mid-flight all end it the same way.
  static async readLine(reader, cancellable = null) {
    let result = null;
    try {
      result = await reader.read_line_async(GLib.PRIORITY_DEFAULT, cancellable);
    } catch (e) {
      return null;
    }
    const bytes = Array.isArray(result) ? result[0] : result;
    if (bytes === null || bytes === undefined) {
      return null;
    }
    return LlmHttp.decode(bytes);
  }

  // A short body, read to the end.
  static async readAll(body) {
    const reader = LlmHttp.reader(body);
    let text = "";
    for (;;) {
      const line = await LlmHttp.readLine(reader, null);
      if (line === null) {
        return text; // EOF, or a read that went away, what arrived is what there is
      }
      text += line;
    }
  }

  // The first bytes of an error response's body, enough to name the complaint,
  // short enough to stay one log line.
  static errorBody(body) {
    try {
      const reader = LlmHttp.reader(body);
      const result = reader.read_bytes(600, null);
      const bytes = Array.isArray(result) ? result[0] : result;
      return bytes ? LlmHttp.decode(bytes).replace(/\s+/g, " ").trim() : "";
    } catch (e) {
      return ""; // the status is the report then
    }
  }

  static #request(url, payload, auth, accept) {
    const message = new Soup.Message({
      method: "POST",
      // libsoup 3 wants a GUri, not a string.
      uri: GLib.Uri.parse(url, GLib.UriFlags.NONE),
    });
    // libsoup 3: headers live on the message's Soup.Headers, not on the message.
    const headers = message.get_request_headers();
    headers.append("Accept", accept);
    // Dot's own identity: libsoup 3 sends no User-Agent unless one is set.
    headers.append("User-Agent", USER_AGENT);
    if (auth.apiKey) {
      headers.append("Authorization", `Bearer ${auth.apiKey}`);
    }
    // libsoup 3 takes the content type as the first argument (it replaces the
    // Content-Type header itself); libsoup 2 had it after the body.
    message.set_request_body_from_bytes(
      "application/json",
      new GLib.Bytes(new TextEncoder().encode(JSON.stringify(payload))),
    );
    return message;
  }

  static decode(bytes) {
    const data = bytes && bytes.get_data ? bytes.get_data() : bytes;
    if (typeof data === "string") {
      return data;
    }
    return new TextDecoder().decode(data);
  }
}
