/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Entry point of the assistant app: launched by the extension, driven over
// D-Bus (service.js), config arrives with `initialize`, never the launch line.

import { exit, programArgs, programInvocationName } from "system";

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Adw from "gi://Adw?version=1";

import {
  APPLICATION_ID,
  RESOURCE_PATH,
  ServiceSignal,
  DROPDOWN_ANIM,
} from "../interface.js";
import * as Utils from "../extension/utils.js";
import { Engine, EngineSignal } from "./engine.js";
import { LLMClient } from "./llm.js";
import { ChatEngine } from "./llm/engine.js";
import { I18n } from "./i18n.js";
import { Log } from "./log.js";
import { HttpTransport } from "./mcp/http.js";
import { McpEndpoint } from "./mcp/endpoint.js";
import { ServerPool } from "./mcp/pool.js";
import { AssistantService } from "./service.js";
import { AssistantWindow } from "./window/window.js";

const LOG_PREFIX = "dot-application:";

// Service mode waits this long for `initialize`, else falls back to config.json.
const START_CHATS_TIMEOUT = 3000;

// What `initialize` carries, one list for the merge and the report; an absent
// name is kept (push's half: ../extension/assistant.js).
const CONFIG_SECTIONS = [
  "llm",
  "tts",
  "stt",
  "mcp",
  "permissions",
  "shell",
  "tools",
  "workspace",
  "ambient",
  // A section this list does not name is dropped on the way in, the icon
  // pickers would then only read config.json's copy, which hosting lacks.
  "icons",
];
const CONFIG_VALUES = [
  "system_prompt",
  "dropdown",
  "transparent",
  "idle_timeout",
  "popup_timeout",
];

// Startup steps and the command line, as classmethods (no stray functions).
class Launch {
  // GApplication rejects unknown options, so -v/-vv come out of argv before it
  // sees them; only the log level is a command-line setting.
  static popFlags(argv) {
    const rest = [];
    for (const arg of argv) {
      if (arg === "-v" || arg === "-vv") {
        Log.verbose = arg.length - 1;
        continue;
      }
      rest.push(arg);
    }
    return rest;
  }

  // The config the daemon cares about, only the audio stack; the MCP halves
  // are this process's own (mcp/).
  static daemonConfig(config) {
    return { tts: config.tts || {}, stt: config.stt || {} };
  }

  // Standalone fallback (under the extension `initialize` is authoritative).
  static loadConfig() {
    const file = Gio.File.new_for_uri(import.meta.url)
      .get_parent()
      .get_child("config.json");
    if (!file.query_exists(null)) {
      return {};
    }
    try {
      const [, bytes] = file.load_contents(null);
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) {
      console.warn(LOG_PREFIX, "could not read config.json:", e.message);
      return {};
    }
  }
}

const DotApplication = GObject.registerClass(
  class DotApplication extends Adw.Application {
    constructor(config) {
      super({
        application_id: APPLICATION_ID,
        flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
        resource_base_path: RESOURCE_PATH,
      });
      this.config = config;
      this.service = null;
      this.window = null;
      this.engine = null;
      this.mcp = null;
      this.endpoint = null;
      this._llm = null;

      this.connect("startup", () => this._startup());
      this.connect("activate", () => this._activate());
      this.connect("shutdown", () => this._shutdown());

      const quit = new Gio.SimpleAction({ name: "quit" });
      quit.connect("activate", () => this.quit());
      this.add_action(quit);
      this.set_accels_for_action("app.quit", ["<primary>q"]);
      console.info(LOG_PREFIX, "init");
    }

    _startup() {
      this.engine = Engine.get();
      this.engine.connect(EngineSignal.DAEMON_UP, () => this._daemonUp());
      // Started bare: the daemon comes up with mock audio and the real settings
      // are pushed once known, so the engine is built exactly once.
      this.engine.spawn();

      // MCP halves: pool = one session per server, endpoint = the chat's table;
      // the transport is handed in, only mcp/http.js touches libsoup.
      this.mcp = ServerPool.get(
        (config) =>
          new HttpTransport(config.url, {
            headers: config.headers || {},
            timeout: HttpTransport.callTimeout(),
          }),
      );
      this.endpoint = new McpEndpoint(
        {
          listTools: () => (this.window ? this.window.endpointTools() : []),
          call: (name, args, origin) => this._callTool(name, args, origin),
        },
        this.config.mcp || {},
      );

      this.service = new AssistantService(this, {
        quit: () => this.quit(),
        // The shell's only act of opening is the `display` write; what the window
        // shows is its own decision.
        initialize: (config) => this._initialize(config),
        ask: (input, type, execute, scale) =>
          this._ask(input, type, execute, scale),
        chat: (action) => this._chatAction(action),
        engines: () => this._enginesJson(),
        tools: () => this._toolsJson(),
      });
      this.service.link();
      this.service.running = true;

      this._buildWindow();
      // Standalone starts on config.json's `mcp` section; under the extension
      // `initialize` arrives after this and wins.
      this._applyMcp();
      // Chats wait for `initialize`; this is the fallback when it never comes.
      Utils.Timer.run(START_CHATS_TIMEOUT, () => {
        if (this.window && !this.window.started) {
          // Never told an extension drives it, the standalone face; the
          // extension's `initialize: …` line tells.
          console.info(
            LOG_PREFIX,
            "no initialize arrived from the extension, falling back to " +
              "config.json; this app is not hosted, so no dock and no " +
              "drop-down toggle",
          );
          this.window.startChats();
        }
      });
      console.info(LOG_PREFIX, "started");
    }

    // The LLM client for this app's chats, built from the current config.
    llm() {
      if (this._llm === null) {
        // The traffic log follows the command line, without it a turn is a
        // black box; it is the engine base's, every dialect logs the same way.
        ChatEngine.verbose = Log.verbose;
        this._llm = LLMClient.create(this.config);
      }
      return this._llm;
    }

    _activate() {
      if (!this.window) {
        this._buildWindow();
      }
      if (this.service && this.service.display) {
        this.window.present();
      }
    }

    _shutdown() {
      if (this.window) {
        // `destroy` rather than `save`: it also flushes the stored capture and
        // cancels a running turn.
        for (const chat of this.window.chats) {
          chat.destroy();
        }
        // The idle clock's 30-minute source is still in flight at exit.
        this.window.stopIdle();
        // …and so is every scheduled question's clock: a source left running
        // would ask into a window that is going away.
        this.window.stopScheduled();
        // The workspace link does not outlive this process either: ~/ pointing
        // at a dead app's chat folder is litter to delete by hand.
        this.window.closeWorkspaceLink();
        this.window.destroy();
        this.window = null;
      }
      if (this.service) {
        this.service.running = false;
        this.service.display = false;
        this.service.destroy();
        this.service = null;
      }
      if (this.endpoint) {
        this.endpoint.stop();
        this.endpoint = null;
      }
      if (this.mcp) {
        // The DELETE that ends each external session. Not awaited: shutdown is
        // a sync signal handler, and a server that is down would hold the exit.
        this.mcp.stopAll();
        ServerPool.reset();
        this.mcp = null;
      }
      if (this.engine) {
        this.engine.quit();
        this.engine.destroy();
        this.engine = null;
      }
      // Every Timer outlives the window its callback reads, a Wayland exit does
      // not cancel GLib sources (the extension's `disable()` makes the same call).
      Utils.Timer.destroy();
      console.info(LOG_PREFIX, "quit");
    }

    _buildWindow() {
      if (this.window) {
        return;
      }
      this.window = new AssistantWindow(this);
      this.service.connect(ServiceSignal.CHANGED_DISPLAY, (service, value) => {
        console.debug(
          LOG_PREFIX,
          "display changed:",
          value ? "present" : "hide",
        );
        // A display change can arrive with nothing to present or hide: the window
        // is gone while shutting down, and a destroyed window's unmap re-fires.
        if (!this.window) {
          return;
        }
        if (value) {
          // Not `present()`: the window decides what being opened means, only
          // this process can see whether anything is to continue.
          this.window.open();
        } else if (this.window.config.dropdown) {
          // Hold the unmap until the extension's DROPDOWN_ANIM slide finishes,
          // a re-show cancels, a shutdown cannot hide.
          Utils.Timer.run(DROPDOWN_ANIM + 100, () => {
            if (this.window && (!this.service || !this.service.display))
              this.window.hide();
          });
        } else {
          this.window.hide();
        }
      });
      this.service.connect(ServiceSignal.PRESENT, () => this.window?.present());
      if (this.service.display) {
        this.window.open();
      }
    }

    _daemonUp() {
      // The audio engines are the daemon's to serve: this process tells it what
      // it knows when it comes up, and `initialize` re-applies the preferences.
      this.engine.configure(Launch.daemonConfig(this.config));
      if (this.window) {
        this.window.applyConfig(this.config);
      }
    }

    // -- the extension's contract --

    _initialize(config) {
      // Per-section merge: keys the extension does not carry survive.
      for (const section of CONFIG_SECTIONS) {
        if (section in config) {
          this.config[section] = config[section];
        }
      }
      // …and the plain values, each says what falls back to a built-in default
      // without it.
      for (const key of CONFIG_VALUES) {
        if (key in config) {
          this.config[key] = config[key];
        }
      }
      // A new model or endpoint means a new client for the next chat.
      this._llm = null;
      this.engine.configure(Launch.daemonConfig(this.config));
      this._applyMcp();
      if (this.window) {
        this.window.applyConfig(this.config);
      }
      // What landed, at MESSAGE so it prints with no flags, one half of the
      // handshake with the extension's `initialize: …` line.
      const missing = [...CONFIG_SECTIONS, ...CONFIG_VALUES].filter(
        (name) => !(name in config),
      );
      console.log(
        LOG_PREFIX,
        "initialized from the extension's preferences:",
        ((this.config.llm || {}).models || []).length,
        "model(s), drop-down",
        this.config.dropdown ? "on" : "off",
        missing.length ? `, not sent: ${missing.join(", ")}` : "",
      );
      // …and a question that was already waiting when this extension attached: the
      // property says so, only the signal carries its text (`replayQuestion`).
      this.service.replayQuestion();
    }

    // Not awaited: a down server must not hold up the window, CHANGED rebuilds
    // the tables when one answers; re-applying is cheap.
    _applyMcp() {
      const mcp = this.config.mcp || {};
      if ("servers" in mcp) {
        this.mcp.setServers(mcp.servers).catch((e) => {
          console.warn(
            LOG_PREFIX,
            "the MCP servers could not be refreshed:",
            e.message,
          );
        });
      }
      this._applyEndpoint();
    }

    _applyEndpoint() {
      // Start or stop the Soup server; a taken port is reported by the endpoint's
      // own status (the popover shows it), not retried, another process holds it.
      const mcp = this.config.mcp || {};
      const endpoint = this.config.mcp_server || {};
      const port = mcp.port || endpoint.port || McpEndpoint.DEFAULT_PORT;
      const key = mcp.key ?? endpoint.key ?? "";
      if (!this.endpoint) {
        return;
      }
      // The extension's key is `local_server`, config.json's an `mcp_server` row;
      // the latter only turns it on with no `mcp` section to say otherwise.
      const on =
        "local_server" in mcp
          ? Boolean(mcp.local_server)
          : Boolean(endpoint.enabled);
      if (on) {
        this.endpoint.start(port, key);
      } else {
        this.endpoint.stop();
      }
    }

    // The shell's prompt: the selection or a capture (`Attachment` reads the
    // mime), whether it is the content or the instruction, and the scale.
    _ask(input, type, execute, scale) {
      this.window?.ask(input, type, execute, scale);
    }

    // The panel menu's "Close": names the act, reports refusals, the window
    // owns the chats. Unknown action = version skew.
    _chatAction(action) {
      if (action !== "idle") {
        console.warn(
          LOG_PREFIX,
          `chat action '${action}' is not one this app has`,
        );
        return;
      }
      if (!this.window) {
        console.warn(LOG_PREFIX, "idle asked before this app has a window");
        return;
      }
      if (!this.window.setPristine()) {
        console.warn(LOG_PREFIX, "idle refused, an answer is streaming");
      }
    }

    _enginesJson() {
      // Only the audio families have an engine choice, the LLM's configuration
      // is its model list, and the rows come from the daemon.
      return JSON.stringify(this.engine.engines() || []);
    }

    _toolsJson() {
      // The tool table for the extension's preferences page: every tool the app
      // implements, whether or not the current policy offers it to the model.
      return this.window ? this.window.toolCatalog() : "[]";
    }

    // One tool for the app's /mcp endpoint: the same `call()` a chat's turn
    // goes through, gate included; `origin` says who asked.
    _callTool(name, args, origin) {
      if (!this.window) {
        return {
          result: `Error: no window, '${name}' cannot run`,
          success: false,
        };
      }
      return this.window.callTool(name, args, origin);
    }
  },
);

const config = Launch.loadConfig();
const argv = Launch.popFlags(programArgs);
// cairo, not the GL default: the nglt renderer enumerates every Vulkan driver
// (creating llvmpipe just to ask it) before the window maps.
GLib.setenv("GSK_RENDERER", "cairo", true);
Log.install();
I18n.setup();
const application = new DotApplication(config);
exit(await application.runAsync([programInvocationName, ...argv]));
