/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The shell half of the `gnome` service, operations that only exist inside the
// shell process; every call is control(method, args_json).

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import {
  SHELL_APPLICATION_ID,
  SHELL_RESOURCE_PATH,
  SHELL_INTERFACE_NAME,
} from "../../interface.js";
import * as Utils from "../../extension/utils.js";
import { I18n } from "../i18n.js";
import { ToolImage } from "./image.js";
import { NO_ARGS } from "./schema.js";

const LOG_PREFIX = "dot-tools-shell:";

const TOOL_TIMEOUT = 5000;
const SCREENSHOT_TIMEOUT = 15000; // renders + writes asynchronously in the shell

const WINDOW_ID = {
  type: "object",
  properties: {
    window_id: { type: "integer", description: "Window id from window_list" },
  },
  required: ["window_id"],
};

// Session-bus proxy to the extension's shell service.
class ShellBridge {
  constructor() {
    this._proxy = null;
  }

  #ensure() {
    if (this._proxy === null) {
      // A Gio.DBusProxy's async call is `call` (the blocking one is
      // `call_sync`), and it only becomes awaitable once promisified.
      Utils.Promisify.ensure([
        [Gio.DBusProxy.prototype, "call", "call_finish"],
      ]);
      // The last string is the interface **name**, a resource path fails
      // g_dbus_is_interface_name() and leaves a NULL proxy with no GError.
      this._proxy = Gio.DBusProxy.new_for_bus_sync(
        Gio.BusType.SESSION,
        Gio.DBusProxyFlags.DO_NOT_AUTO_START,
        null,
        SHELL_APPLICATION_ID,
        SHELL_RESOURCE_PATH,
        SHELL_INTERFACE_NAME,
        null,
      );
      if (this._proxy === null) {
        console.error(LOG_PREFIX, "could not build the shell service proxy");
      }
    }
    return this._proxy;
  }

  available() {
    try {
      const proxy = this.#ensure();
      return proxy !== null && proxy.get_name_owner() !== null;
    } catch (e) {
      console.debug(LOG_PREFIX, "shell proxy unavailable:", e.message);
      return false;
    }
  }

  // One shell call as the shell's own row: {ok, value, error}, the value stays
  // structured, so screenshot reads its bytes before anything is stringified.
  async raw(method, args = {}, timeout = TOOL_TIMEOUT) {
    if (!this.available()) {
      // The service is exported by the extension while its GNOME tools switch
      // is on, so either that switch is off or the app is running standalone.
      return {
        ok: false,
        error:
          "shell control is unavailable, the extension is not " +
          "exporting its shell service (its 'GNOME tools' switch decides)",
      };
    }
    let reply;
    try {
      reply = await this.#ensure().call(
        "control",
        new GLib.Variant("(ss)", [method, JSON.stringify(args)]),
        Gio.DBusCallFlags.NONE,
        timeout,
        null,
      );
    } catch (e) {
      return {
        ok: false,
        error: `shell call '${method}' failed: ${e.message}`,
      };
    }
    let payload;
    try {
      // deepUnpack(), never unpack(), the shallow form hands JSON.parse the
      // variant's string form; every tool answered "bad shell reply".
      const unpacked = reply ? reply.deepUnpack() : [];
      payload = JSON.parse(unpacked[0]);
    } catch (e) {
      return {
        ok: false,
        error: `bad shell reply for '${method}': ${e.message}`,
      };
    }
    if (payload.error) {
      return { ok: false, error: payload.error };
    }
    return { ok: true, value: payload.result };
  }

  // …and the same as text: strings as-is, everything else pretty-printed.
  async call(method, args = {}, timeout = TOOL_TIMEOUT) {
    const out = await this.raw(method, args, timeout);
    if (!out.ok) {
      return `Error: ${out.error}`;
    }
    return typeof out.value === "string"
      ? out.value
      : JSON.stringify(out.value, null, 2);
  }
}

const BRIDGE = new ShellBridge();

export class ShellTools {
  // Whether the extension's shell service answers right now, a probe's
  // reachability check; the tools themselves degrade per call (shellJson).
  static available() {
    return BRIDGE.available();
  }

  static async call(method, args = {}, timeout = TOOL_TIMEOUT) {
    return BRIDGE.call(method, args, timeout);
  }

  // The rows the tool table consumes, the same names/parameters the extension's
  // shell service dispatches on.
  definitions() {
    const call = (method, timeout) => (args) =>
      BRIDGE.call(method, args || {}, timeout);
    // The one answer that is not text: the PNG rides the result, never to disk;
    // the text keeps the metadata.
    const image = (method, timeout) => async (args) => {
      const out = await BRIDGE.raw(method, args || {}, timeout);
      if (!out.ok) {
        return { result: `Error: ${out.error}`, success: false };
      }
      // The capture comes back as a JSON value, a megabyte of base64 is not
      // worth encoding twice, so only a text reply is parsed here.
      let value = out.value;
      if (typeof value === "string") {
        try {
          value = JSON.parse(value);
        } catch (e) {
          return {
            result: `Error: bad screenshot reply: ${e.message}`,
            success: false,
          };
        }
      }
      const { data, mime, ...meta } = value || {};
      if (!data) {
        return {
          result: JSON.stringify(meta, null, 2),
          images: [],
          success: true,
        };
      }
      const shot = { data: data, mime: mime || "image/png" };
      if (ToolImage.shrinks(meta.scale)) {
        // A HiDPI capture is physical pixels; width/height describe the image
        // actually sent, also the coordinate space a click takes.
        const small = ToolImage.toLogical(shot.data, meta.scale);
        shot.data = small.data;
        meta.width = small.width;
        meta.height = small.height;
      }
      shot.width = meta.width;
      shot.height = meta.height;
      return {
        result: JSON.stringify(meta, null, 2),
        images: [shot],
        success: true,
      };
    };
    return [
      {
        name: "window_list",
        description:
          "List all normal windows across all workspaces with id, title, " +
          "app, workspace, focus state and bounds.",
        parameters: NO_ARGS,
        handler: call("window_list"),
      },
      {
        name: "active_window",
        description: "Get details of the currently focused window.",
        parameters: NO_ARGS,
        handler: call("active_window"),
      },
      {
        name: "window_focus",
        description: "Focus (raise and activate) a window by id.",
        parameters: WINDOW_ID,
        handler: call("window_focus"),
      },
      {
        name: "window_set",
        description:
          "Change a window's state by id: minimize, maximize, restore " +
          "(unminimize + unmaximize), close (asks the app to quit, may lose " +
          "unsaved work), pin_top (keep it above other windows) or unpin_top.",
        parameters: {
          type: "object",
          properties: {
            window_id: { type: "integer" },
            action: {
              type: "string",
              enum: [
                "minimize",
                "maximize",
                "restore",
                "close",
                "pin_top",
                "unpin_top",
              ],
            },
          },
          required: ["window_id", "action"],
        },
        ask: [
          I18n._("Change a window?"),
          I18n._("Dot wants to resize, move or pin a window."),
        ],
        handler: call("window_set"),
      },
      {
        name: "window_move_resize",
        description: "Move and resize a window by id to x, y, width, height.",
        parameters: {
          type: "object",
          properties: {
            window_id: { type: "integer" },
            x: { type: "integer" },
            y: { type: "integer" },
            width: { type: "integer" },
            height: { type: "integer" },
          },
          required: ["window_id", "x", "y", "width", "height"],
        },
        handler: call("window_move_resize"),
      },
      {
        name: "window_move_to_workspace",
        description:
          "Move a window to a workspace index (from workspace action=list).",
        parameters: {
          type: "object",
          properties: {
            window_id: { type: "integer" },
            index: { type: "integer" },
          },
          required: ["window_id", "index"],
        },
        handler: call("window_move_to_workspace"),
      },
      {
        name: "workspace",
        description:
          "Manage workspaces: list (index, active flag, window count), " +
          "switch (needs index), create (adds one at the end) or remove " +
          "(needs index, its windows move to the neighbouring one).",
        parameters: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["list", "switch", "create", "remove"],
            },
            index: { type: "integer", description: "For switch and remove" },
          },
          required: ["action"],
        },
        handler: call("workspace"),
      },
      {
        name: "monitor_list",
        description:
          "List monitors with index, primary flag, scale, geometry and work " +
          "area (the region a window can be placed in).",
        parameters: NO_ARGS,
        handler: call("monitor_list"),
      },
      {
        name: "window_move_to_monitor",
        description:
          "Move a window by id to another monitor (index from monitor_list).",
        parameters: {
          type: "object",
          properties: {
            window_id: { type: "integer" },
            monitor: { type: "integer" },
          },
          required: ["window_id", "monitor"],
        },
        handler: call("window_move_to_monitor"),
      },
      {
        name: "screenshot",
        description:
          "Capture the screen and look at it: the image comes back in the " +
          "result and nothing is saved to disk. The text part carries {width, " +
          "height, format, scale}, width/height are the image's own pixels, " +
          "which is also the coordinate space a click takes. scope: desktop " +
          "(whole screen), monitor (needs monitor), window (needs window_id), " +
          "focused_window, or region (needs x, y, width, height).",
        parameters: {
          type: "object",
          properties: {
            scope: {
              type: "string",
              enum: [
                "desktop",
                "monitor",
                "window",
                "focused_window",
                "region",
              ],
              description: "Defaults to desktop",
            },
            window_id: {
              type: "integer",
              description: "For scope=window (from window_list)",
            },
            monitor: {
              type: "integer",
              description: "For scope=monitor (from monitor_list)",
            },
            x: { type: "integer", description: "For scope=region" },
            y: { type: "integer", description: "For scope=region" },
            width: { type: "integer", description: "For scope=region" },
            height: { type: "integer", description: "For scope=region" },
          },
        },
        ask: [
          I18n._("Take a screenshot?"),
          I18n._("Dot wants to capture your screen."),
        ],
        // A fresh capture, the chat keeps it as the picture `screenshot_region`
        // cuts from (ToolTable.call stamps the flag, ChatSession reads it).
        capture: true,
        handler: image("screenshot", SCREENSHOT_TIMEOUT),
      },
      {
        name: "notification_list",
        description:
          "List the notifications currently in the GNOME Shell notification " +
          "list with id, app, title, body and time. The ids feed " +
          "notification_clear.",
        parameters: {
          type: "object",
          properties: {
            limit: { type: "integer", description: "Max results" },
          },
        },
        ask: [
          I18n._("Read notifications?"),
          I18n._("Dot wants to see your notifications."),
        ],
        handler: call("notification_list"),
      },
      {
        name: "notification_clear",
        description:
          "Dismiss notifications, one by id (from notification_list), or " +
          "all of them when id is omitted.",
        parameters: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Notification id from notification_list",
            },
          },
        },
        ask: [
          I18n._("Clear notifications?"),
          I18n._("Dot wants to dismiss them all."),
        ],
        handler: call("notification_clear"),
      },
    ];
  }
}
