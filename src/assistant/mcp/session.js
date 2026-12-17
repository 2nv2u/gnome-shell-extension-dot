/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// One external MCP server: handshake, tool list, calls, HTTP exchanges per
// message; no capabilities declared (no server-initiated channel to serve).

import { I18n } from "../i18n.js";
import {
  JsonRpc,
  McpContent,
  SessionGone,
  PROTOCOL_VERSION,
  SUPPORTED_VERSIONS,
} from "./jsonrpc.js";

const LOG_PREFIX = "dot-mcp-session:";

// tools/list is cursor-paginated. The cap is for a server whose cursor never
// runs out: without it a broken nextCursor loops forever inside a refresh.
const MAX_PAGES = 20;

export class MCPSession {
  // What the server is told about us. `name` is the id another server's logs
  // and tool descriptions see, so it names the product rather than the host.
  static CLIENT_INFO = {
    name: "gnome-dot",
    title: "Dot for GNOME",
    version: "1.0",
  };

  // The transport is handed in so this half, handshake, pagination, retry,
  // is protocol with no socket: the probe drives it over a stand-in.
  constructor(name, config, transport) {
    this.name = name;
    this.config = config || {};
    this.url = this.config.url || "";
    this.transport = transport;
    this.serverInfo = null;
    this.capabilities = {};
    this.protocolVersion = "";
    this.connected = false;
    this.error = "";
    this._tools = [];
  }

  // Whether the row names something this transport can reach: a `command`
  // instead of a `url` is stdio, and stdio is parked.
  static reachable(config) {
    return Boolean((config || {}).url);
  }

  // What the status popover shows as the server's address.
  static target(config) {
    const row = config || {};
    return row.url || [row.command || "", ...(row.args || [])].join(" ").trim();
  }

  get tools() {
    return this._tools;
  }

  // Connect and read the tool list. Throws with the reason, the pool keeps the
  // server offline and shows that text rather than retrying on its own.
  async connect() {
    await this.#handshake();
    this._tools = await this.listTools();
    console.info(
      LOG_PREFIX,
      `'${this.name}' at ${this.url}: ${this._tools.length} tool(s), ` +
        `protocol ${this.protocolVersion}, server ` +
        `${this.serverInfo ? this.serverInfo.name : "?"}` +
        `${this.serverInfo && this.serverInfo.version ? ` ${this.serverInfo.version}` : ""}`,
    );
  }

  // Re-connect if the connection was dropped (a server restart, a close).
  async ensure() {
    if (!this.connected) {
      await this.connect();
    }
  }

  async #handshake() {
    const reply = await this.transport.send(
      JsonRpc.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCPSession.CLIENT_INFO,
      }),
    );
    const result = JsonRpc.unwrap(reply) || {};
    const version = result.protocolVersion || PROTOCOL_VERSION;
    if (!SUPPORTED_VERSIONS.includes(version)) {
      // The server answered with a version we do not speak. There is nothing to
      // negotiate: the spec says the client disconnects.
      throw new Error(
        I18n._(
          "server speaks MCP {version}, this client speaks {supported}",
          "{version}",
          version,
          "{supported}",
          SUPPORTED_VERSIONS.join(", "),
        ),
      );
    }
    this.protocolVersion = version;
    this.transport.protocolVersion = version;
    this.serverInfo = result.serverInfo || null;
    this.capabilities = result.capabilities || {};
    this.connected = true;
    this.error = "";
    // The spec's second handshake half: a notification answered 202, no body. A
    // server that predates it refuses, not a reason to give up on it.
    try {
      await this.transport.send(
        JsonRpc.notification("notifications/initialized"),
      );
    } catch (e) {
      console.debug(
        LOG_PREFIX,
        `'${this.name}' refused notifications/initialized:`,
        e.message,
      );
    }
  }

  // The tool list, following the cursors. Rows are this app's shape, MCP's
  // `inputSchema` becomes `parameters`, the name every tool row in the app uses.
  async listTools() {
    const tools = [];
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result =
        JsonRpc.unwrap(
          await this.#request("tools/list", cursor ? { cursor: cursor } : {}),
        ) || {};
      for (const tool of result.tools || []) {
        if (!tool || !tool.name) {
          continue;
        }
        tools.push({
          name: tool.name,
          description: tool.description || "",
          parameters: tool.inputSchema || { type: "object", properties: {} },
        });
      }
      cursor = result.nextCursor || null;
      if (!cursor) {
        return tools;
      }
    }
    console.warn(
      LOG_PREFIX,
      `'${this.name}' kept paginating past ${MAX_PAGES} pages, ` +
        `${tools.length} tool(s) registered`,
    );
    return tools;
  }

  // Run one tool. Never throws: a failure is a result the model can read, in
  // the shape the tool table hands it.
  async call(name, args) {
    try {
      await this.ensure();
      const result = JsonRpc.unwrap(
        await this.#request("tools/call", {
          name: name,
          arguments: args || {},
        }),
      );
      return McpContent.read(result);
    } catch (e) {
      this.error = e.message;
      return { result: `Error: ${e.message}`, images: [], success: false };
    }
  }

  // One request, with the one retry the transport's session loss asks for.
  async #request(method, params) {
    try {
      return await this.transport.send(JsonRpc.request(method, params));
    } catch (e) {
      if (!(e instanceof SessionGone)) {
        throw e;
      }
      console.info(
        LOG_PREFIX,
        `'${this.name}' lost its session, initializing again`,
      );
      this.connected = false;
      await this.#handshake();
      return await this.transport.send(JsonRpc.request(method, params));
    }
  }

  // End the session (the spec's DELETE). Called when the server is removed or
  // switched off, or when the app quits.
  async close() {
    this.connected = false;
    try {
      await this.transport.close();
    } catch (e) {
      console.debug(LOG_PREFIX, `closing '${this.name}' failed:`, e.message);
    }
    this._tools = [];
  }

  // The row the status popover draws, and the row the preferences page reads.
  status() {
    return {
      name: this.name,
      type: "remote",
      target: MCPSession.target(this.config),
      enabled: this.config.enabled !== false,
      online: this.connected,
      error: this.error,
      tools: this._tools
        .map((tool) => ({ name: tool.name, description: tool.description }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
}
