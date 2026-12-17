/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The protocol half of `/mcp`: a plain request row in, a plain response row out,
// no socket. A **proxy**, tools answer from the source handed in.

import GLib from "gi://GLib";

import { ToolOrigin } from "../tool/origin.js";
import {
  JsonRpc,
  McpContent,
  PROTOCOL_VERSION,
  SUPPORTED_VERSIONS,
} from "./jsonrpc.js";

const LOG_PREFIX = "dot-mcp-endpoint:";

export class McpProtocol {
  static SERVER_INFO = {
    name: "dot",
    title: "Dot desktop control",
    version: "1.0",
  };

  static DESCRIPTION = "GNOME desktop control and assistant self-control tools";

  static INSTRUCTIONS =
    "Tools of the Dot GNOME Shell extension, running on the user's " +
    "desktop: GNOME desktop control (windows, workspaces, monitors, " +
    "screenshots, notifications, processes, apps, volume, brightness, quick " +
    "settings, power actions), clipboard, and assistant self-control including " +
    "chat control. Every name carries the family it belongs to: `gnome.` for " +
    "desktop control, `assistant.` for the assistant itself, and the name a " +
    "user added MCP server gives for its own tools. Sensitive tools ask the " +
    "user for confirmation before they run; tools the user disabled are not " +
    "listed at all.";

  static ENDPOINT = "/mcp";
  static DEFAULT_PORT = 8282;

  // `source` answers which tools exist and what running one returns, the
  // caller hands in the chat's table, so nothing here knows about tools.
  constructor(source, config = {}) {
    this._source = source;
    this.key = config.key || "";
    this.port = Number(config.port) || McpProtocol.DEFAULT_PORT;
    this._tools = 0;
  }

  // How many tools the last `tools/list` served, what the status popover and
  // the `GET /` description report.
  get tools() {
    return this._tools;
  }

  // `{method, path, headers, body}` → `{status, reason?, type?, body?, headers?}`.
  async handle(request) {
    const row = request || {};
    const path = (row.path || "").split("?")[0];
    const headers = row.headers || {};

    const guard = this.#guard(headers);
    if (guard !== null) {
      return guard;
    }

    if (row.method === "GET" && path === "/") {
      return {
        status: 200,
        type: "application/json",
        body: JSON.stringify({
          name: McpProtocol.SERVER_INFO.name,
          title: McpProtocol.SERVER_INFO.title,
          version: McpProtocol.SERVER_INFO.version,
          endpoint: McpProtocol.ENDPOINT,
          transport: "streamable-http",
          description: McpProtocol.DESCRIPTION,
          tools: this._tools,
          auth: this.key ? "bearer" : "none",
        }),
      };
    }

    // The old per-family paths: one endpoint serves both now, and a client
    // configured against them is told so, not left with a bare 404.
    if (path === "/mcp/gnome" || path === "/mcp/assistant") {
      return {
        status: 404,
        type: "application/json",
        body: JSON.stringify({
          error: "Not Found, Dot's tools are all on /mcp",
        }),
      };
    }

    if (path !== McpProtocol.ENDPOINT) {
      return {
        status: 404,
        type: "application/json",
        body: JSON.stringify({
          error: `Not Found, this server serves ${McpProtocol.ENDPOINT}`,
        }),
      };
    }

    if (row.method === "GET") {
      // The spec's answer for a server that offers no server-initiated stream.
      return { status: 405, reason: "Method Not Allowed" };
    }
    if (row.method === "DELETE") {
      // Stateless: there is no session to end.
      return { status: 405, reason: "Method Not Allowed" };
    }
    if (row.method !== "POST") {
      return { status: 405, reason: "Method Not Allowed" };
    }

    return this.#post(row.body, headers);
  }

  // The two guards: the Bearer key, and the Origin/Host pair that stops another
  // host's page reaching a localhost server (DNS rebinding, per the transport spec).
  #guard(headers) {
    const host = headers["host"] || `127.0.0.1:${this.port}`;
    const origin = headers["origin"] || "";
    if (origin && !McpProtocol.#sameHost(origin, host)) {
      console.warn(
        LOG_PREFIX,
        `refused an Origin of ${origin} (this server is ${host})`,
      );
      return {
        status: 403,
        type: "application/json",
        body: JSON.stringify({
          error: "Forbidden, the Origin does not match this server",
        }),
      };
    }
    if (this.key) {
      const sent = headers["authorization"] || "";
      if (sent !== `Bearer ${this.key}`) {
        return {
          status: 401,
          type: "application/json",
          body: JSON.stringify({ error: "Unauthorized" }),
          headers: { "WWW-Authenticate": "Bearer" },
        };
      }
    }
    return null;
  }

  static #sameHost(origin, host) {
    try {
      const uri = GLib.Uri.parse(origin, GLib.UriFlags.NONE);
      const wanted = host.split(":")[0];
      const got = (uri.get_host() || "").split("%")[0];
      if (got === wanted) {
        return true;
      }
      // localhost and 127.0.0.1 are the same place to a browser, a client
      // that typed one while Host carries the other is not an attack.
      const local = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
      return local.has(got) && local.has(wanted);
    } catch (e) {
      return false;
    }
  }

  async #post(body, headers) {
    let message = null;
    try {
      message = JsonRpc.parse(body);
    } catch (e) {
      // A body that is not JSON-RPC at all: the HTTP status carries the answer,
      // and the JSON-RPC error has no id to answer.
      return {
        status: 400,
        type: "application/json",
        body: JSON.stringify(
          JsonRpc.error(null, JsonRpc.PARSE_ERROR, e.message),
        ),
      };
    }
    if (Array.isArray(message)) {
      return {
        status: 400,
        type: "application/json",
        body: JSON.stringify(
          JsonRpc.error(
            null,
            JsonRpc.INVALID_REQUEST,
            "batching is not supported",
          ),
        ),
      };
    }
    if (JsonRpc.isNotification(message)) {
      // The spec's 202 with no body. `notifications/initialized` is the one a
      // real client sends; anything else is simply nothing to do.
      return { status: 202 };
    }
    if (!JsonRpc.isRequest(message)) {
      return {
        status: 400,
        type: "application/json",
        body: JSON.stringify(
          JsonRpc.error(
            null,
            JsonRpc.INVALID_REQUEST,
            "not a JSON-RPC request",
          ),
        ),
      };
    }

    const version = headers["mcp-protocol-version"];
    if (version && !SUPPORTED_VERSIONS.includes(version)) {
      return {
        status: 400,
        type: "application/json",
        body: JSON.stringify(
          JsonRpc.error(
            message.id,
            JsonRpc.INVALID_PARAMS,
            `unsupported MCP-Protocol-Version ${version}`,
          ),
        ),
      };
    }

    const answer = await this.#dispatch(message, McpProtocol.clientOf(headers));
    return {
      status: 200,
      type: "application/json",
      body: JSON.stringify(answer),
    };
  }

  // The client's identification off its headers, it rides with the call so the
  // confirmation on screen can say who asked.
  static clientOf(headers) {
    const agent = String(headers["user-agent"] || "").trim();
    if (agent) {
      return agent;
    }
    return String(headers["origin"] || "").trim();
  }

  async #dispatch(request, client) {
    const params = request.params || {};
    try {
      switch (request.method) {
        case "initialize":
          // A server that does not know the version the client asked for answers
          // with its own newest; the client then decides whether to stay.
          return JsonRpc.result(request.id, {
            protocolVersion: SUPPORTED_VERSIONS.includes(params.protocolVersion)
              ? params.protocolVersion
              : PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: McpProtocol.SERVER_INFO,
            instructions: McpProtocol.INSTRUCTIONS,
          });
        case "ping":
          return JsonRpc.result(request.id, {});
        case "tools/list":
          return JsonRpc.result(request.id, await this.#listTools());
        case "tools/call":
          return JsonRpc.result(
            request.id,
            await this.#callTool(params, client),
          );
        default:
          return JsonRpc.error(
            request.id,
            JsonRpc.METHOD_NOT_FOUND,
            `Dot's endpoint does not serve '${request.method}'`,
          );
      }
    } catch (e) {
      return JsonRpc.error(request.id, JsonRpc.INTERNAL_ERROR, e.message);
    }
  }

  // Our rows are `{name, description, parameters}`; MCP's are `{name,
  // description, inputSchema}`. Re-read every time: a denial applies live.
  async #listTools() {
    const rows = (await this._source.listTools()) || [];
    this._tools = rows.length;
    return {
      tools: rows.map((tool) => ({
        name: tool.name,
        description: tool.description || "",
        inputSchema: tool.parameters || { type: "object", properties: {} },
      })),
    };
  }

  // A tool that fails answers with its text and isError, a JSON-RPC error here
  // would throw away the reason. The origin row says this call is not from the chat.
  async #callTool(params, client) {
    const answer = await this._source.call(
      params.name,
      params.arguments || {},
      {
        via: ToolOrigin.MCP,
        client: client || "",
      },
    );
    return McpContent.fromTool(answer);
  }
}
