/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The assistant's own MCP endpoint: one `/mcp` on 127.0.0.1 for other clients to
// drive the chat's table. Only the libsoup half, the meaning is protocol.js.

import Soup from "gi://Soup?version=3.0";

import { JsonRpc } from "./jsonrpc.js";
import { McpProtocol } from "./protocol.js";

const LOG_PREFIX = "dot-mcp-endpoint:";

export class McpEndpoint {
  // The constants the rest of the app reads (the preferences page's subtitle,
  // the status popover's row) live with the protocol that answers them.
  static SERVER_INFO = McpProtocol.SERVER_INFO;
  static ENDPOINT = McpProtocol.ENDPOINT;
  static DEFAULT_PORT = McpProtocol.DEFAULT_PORT;

  // `source` is the current chat's table, through the window's contract half
  // (application.js builds it); `config` carries the port and the Bearer key.
  constructor(source, config = {}) {
    this.protocol = new McpProtocol(source, config);
    this._server = null;
    this._error = "";
  }

  get port() {
    return this.protocol.port;
  }

  get key() {
    return this.protocol.key;
  }

  // -- lifecycle --

  start(port = this.port, key = this.key) {
    this.protocol.port = Number(port) || McpEndpoint.DEFAULT_PORT;
    this.protocol.key = key || "";
    if (this._server !== null) {
      if (this.status().running) {
        return this.status();
      }
      this.stop();
    }
    const server = new Soup.Server();
    // One default handler for every path: libsoup matches by stripping components,
    // so a `/mcp` handler would also take `/mcp/gnome`.
    server.add_handler(null, (srv, message, path, query) =>
      this.#onRequest(srv, message, path, query),
    );
    try {
      // Loopback only, the spec's second security warning, and the reason this
      // is listen_local rather than listen_all.
      server.listen_local(this.port, Soup.ServerListenOptions.IPV4_ONLY);
    } catch (e) {
      server.disconnect();
      this._error = e.message;
      console.warn(
        LOG_PREFIX,
        `could not listen on 127.0.0.1:${this.port}:`,
        e.message,
      );
      return this.status();
    }
    this._server = server;
    this._error = "";
    console.info(
      LOG_PREFIX,
      `serving http://127.0.0.1:${this.port}${McpEndpoint.ENDPOINT}` +
        (this.key ? " (Bearer key required)" : " (no auth, localhost only)"),
    );
    return this.status();
  }

  stop() {
    if (this._server !== null) {
      this._server.disconnect();
      this._server = null;
    }
    // A stop is the preference's act, not a failure: the last listen error is history,
    // not state, and the popover reads a stopped endpoint with no error as unasked-for.
    this._error = "";
    return this.status();
  }

  status() {
    return {
      running: this._server !== null,
      port: this.port,
      endpoint: McpEndpoint.ENDPOINT,
      auth: this.key ? "bearer" : "none",
      tools: this.protocol.tools,
      error: this._error,
    };
  }

  // -- reading a request, writing an answer --

  #onRequest(_server, message, path, _query) {
    // The handler is called as soon as the request headers are in, and answering
    // a tools/call waits on the permission modal, so hold the response open.
    message.pause();
    const request = {
      method: message.get_method(),
      path: path || message.get_uri()?.to_string?.() || "/",
      headers: McpEndpoint.#headers(message),
      body: McpEndpoint.#body(message),
    };
    Promise.resolve()
      .then(() => this.protocol.handle(request))
      .then((answer) => this.#respond(message, answer))
      .catch((e) => {
        console.error(
          LOG_PREFIX,
          "the endpoint failed on one request:",
          e.message,
        );
        this.#respond(message, {
          status: 500,
          type: "application/json",
          body: JSON.stringify(
            JsonRpc.error(
              null,
              JsonRpc.INTERNAL_ERROR,
              `endpoint failure: ${e.message}`,
            ),
          ),
        });
      })
      .finally(() => message.unpause());
  }

  static #headers(message) {
    const headers = {};
    const source = message.get_request_headers();
    for (const name of source.get_names()) {
      headers[name.toLowerCase()] = source.get(name);
    }
    return headers;
  }

  // The request body. libsoup buffers a server's request body (accumulate is on
  // for the path-handler path), and flatten() is the accessor for it.
  static #body(message) {
    try {
      const bytes = message.get_request_body()?.flatten?.();
      return bytes ? new TextDecoder().decode(bytes.get_data()) : "";
    } catch (e) {
      console.debug(LOG_PREFIX, "could not read the request body:", e.message);
      return "";
    }
  }

  #respond(message, answer) {
    message.set_status(answer.status, answer.reason || null);
    const headers = message.get_response_headers();
    for (const [name, value] of Object.entries(answer.headers || {})) {
      headers.append(name, String(value));
    }
    if (answer.body) {
      message.set_response(
        answer.type || "application/json",
        Soup.MemoryUse.COPY,
        new TextEncoder().encode(answer.body),
      );
    }
  }
}
