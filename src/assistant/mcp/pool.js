/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// One session per enabled external server, their tool rows, and the calls.
// **stdio is parked**, an async pipe read is beyond GJS/GLib.

import * as Utils from "../../extension/utils.js";
import { I18n } from "../i18n.js";
import { MCPSession } from "./session.js";

const LOG_PREFIX = "dot-mcp-pool:";

// Emitted when a server connects, drops or changes its tool list; the window
// re-applies the tool config on it, so a server that came up mid-session counts.
export const PoolSignal = {
  CHANGED: "servers-changed",
};

export class ServerPool extends Utils.Emitter {
  static #instance = null;

  // One pool for the app. `transportFor(config)` is handed in because the pool
  // stays free of libsoup, the probeability rule.
  static get(transportFor = null) {
    if (ServerPool.#instance === null) {
      ServerPool.#instance = new ServerPool({}, transportFor);
    }
    return ServerPool.#instance;
  }

  static reset() {
    ServerPool.#instance = null;
  }

  constructor(servers = {}, transportFor = null) {
    super();
    this._servers = { ...(servers || {}) };
    this._sessions = new Map();
    this._transportFor = transportFor;
    // One ensure at a time: the preferences push and the popover's refresh can
    // land in the same beat, and two threads of connecting would race the map.
    this._pending = null;
  }

  // Always true, the transport is gi and libsoup, both already required; the
  // getter stays because a family that cannot work has to say so.
  get available() {
    return true;
  }

  get servers() {
    return { ...this._servers };
  }

  // Replace the list (the preferences are authoritative): sessions of vanished
  // or switched-off servers close, the rest connect, the caller never awaits.
  async setServers(servers) {
    this._servers = { ...(servers || {}) };
    for (const [name, session] of [...this._sessions]) {
      if (!this.#enabled(name)) {
        this._sessions.delete(name);
        session.close();
      }
    }
    await this.ensure();
    return this.tools();
  }

  #enabled(name) {
    return name in this._servers && this._servers[name].enabled !== false;
  }

  // Connect every enabled server with no session yet; resolves with the failed
  // names, whose tools stay unregistered until the next ensure.
  async ensure() {
    if (this._pending !== null) {
      return this._pending;
    }
    this._pending = this.#ensureAll().finally(() => {
      this._pending = null;
    });
    return this._pending;
  }

  async #ensureAll() {
    const targets = Object.entries(this._servers).filter(
      ([name, config]) => this.#enabled(name) && !this._sessions.has(name),
    );
    if (!targets.length) {
      return [];
    }
    const failed = [];
    const settled = await Promise.allSettled(
      targets.map(async ([name, config]) => {
        if (!MCPSession.reachable(config)) {
          throw new Error("stdio servers are not supported here, set a URL");
        }
        const session = this.#open(name, config);
        await session.connect();
        this._sessions.set(name, session);
      }),
    );
    settled.forEach((outcome, index) => {
      if (outcome.status === "fulfilled") {
        return;
      }
      const name = targets[index][0];
      console.warn(
        LOG_PREFIX,
        `'${name}' unavailable: ${outcome.reason?.message || outcome.reason}`,
      );
      failed.push(name);
    });
    this.emit(PoolSignal.CHANGED);
    return failed;
  }

  // The one place the client side decides what a connection is; the transport
  // factory is the caller's, so the pool is protocol without a socket.
  #open(name, config) {
    if (this._transportFor === null) {
      throw new Error("no MCP transport is configured");
    }
    return new MCPSession(name, config, this._transportFor(config));
  }

  // Every tool of every connected server, in this app's rows: `server` is the
  // name the table prefixes with, so two servers offering one name stay two tools.
  tools() {
    const rows = [];
    for (const [server, session] of this._sessions) {
      for (const tool of session.tools) {
        rows.push({
          server: server,
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        });
      }
    }
    return rows;
  }

  // Run one tool; an offline server is connected on the way. The answer is the
  // tool table's shape: `{result, images, success}`, never a rejection.
  async call(serverName, name, args) {
    let session = this._sessions.get(serverName);
    if (session === undefined) {
      const config = this._servers[serverName];
      if (!config || !this.#enabled(serverName)) {
        return {
          result: `Error: MCP server '${serverName}' is not configured or is switched off`,
          images: [],
          success: false,
        };
      }
      if (!MCPSession.reachable(config)) {
        return {
          result:
            `Error: MCP server '${serverName}' names a command, ` +
            "stdio is not supported here",
          images: [],
          success: false,
        };
      }
      try {
        session = this.#open(serverName, config);
      } catch (e) {
        // A session that cannot even be built (no transport, a bad URL) is the
        // tool's answer, not a rejection the caller has to remember to catch.
        return { result: `Error: ${e.message}`, images: [], success: false };
      }
      this._sessions.set(serverName, session);
    }
    const answer = await session.call(name, args);
    this.emit(PoolSignal.CHANGED);
    return answer;
  }

  // One row per configured server, the shape the status popover and the
  // preferences page already share with the in-process families.
  status() {
    return Object.entries(this._servers).map(([name, config]) => {
      const session = this._sessions.get(name);
      if (session) {
        return session.status();
      }
      const enabled = config.enabled !== false;
      return {
        name: name,
        type: MCPSession.reachable(config) ? "remote" : "stdio",
        target: MCPSession.target(config),
        enabled: enabled,
        online: false,
        error: MCPSession.reachable(config)
          ? ""
          : I18n._("stdio is not supported here"),
        tools: [],
      };
    });
  }

  // The display string for the popover's header row.
  summary() {
    const total = Object.keys(this._servers).length;
    const online = Object.keys(this._servers).filter((name) =>
      this._sessions.has(name),
    ).length;
    return I18n._(
      "{online}/{total} online",
      "{online}",
      String(online),
      "{total}",
      String(total),
    );
  }

  // Close every session (the app is going away).
  async stopAll() {
    const sessions = [...this._sessions.values()];
    this._sessions.clear();
    await Promise.allSettled(sessions.map((session) => session.close()));
  }
}
