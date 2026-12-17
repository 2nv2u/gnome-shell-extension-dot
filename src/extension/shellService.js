/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Meta from "gi://Meta";
import Shell from "gi://Shell";

import { messageTray } from "resource:///org/gnome/shell/ui/main.js";
import { NotificationDestroyedReason } from "resource:///org/gnome/shell/ui/messageTray.js";

import * as DBus from "./dbus.js";
import * as Utils from "./utils.js";
import {
  SHELL_APPLICATION_ID,
  SHELL_RESOURCE_PATH,
  SHELL_INTERFACE,
} from "../interface.js";

const LOG_PREFIX = "dot-shell:";

// Shell-control service: the window/workspace/monitor/screenshot ops that only
// exist in the shell process; replies are JSON {"result"|"error"} strings.
export class ShellService extends DBus.OwnerService {
  constructor() {
    super(SHELL_APPLICATION_ID, SHELL_RESOURCE_PATH, SHELL_INTERFACE);
    // GJS does not promisify an introspected async C call, armed exactly as
    // gnome-shell's own screenshot UI arms them.
    Utils.Promisify.ensure([
      [Shell.Screenshot.prototype, "screenshot_stage_to_content"],
      [Shell.Screenshot, "composite_to_stream"],
    ]);
    this._tools = this._buildTools();
    this._notifSnapshot = null;
    this.link();
    console.info(LOG_PREFIX, "shell control exported as", SHELL_APPLICATION_ID);
  }

  destroy() {
    super.destroy();
    this._tools = null;
    this._notifSnapshot = null;
  }

  // -- D-Bus entry point --
  // An `…Async` handler: a screenshot finishes after the call returns.

  controlAsync(parameters, invocation) {
    // The in-args arrive **already unpacked, as one array**, unpacking again
    // is a TypeError.
    let [method, argsJson] = parameters;
    let reply = (obj) =>
      invocation.return_value(new GLib.Variant("(s)", [JSON.stringify(obj)]));

    let args;
    try {
      args = argsJson ? JSON.parse(argsJson) : {};
    } catch (e) {
      reply({ error: "Invalid args JSON: " + e.message });
      return;
    }

    let tool = this._tools[method];
    if (!tool) {
      reply({ error: "Unknown method: " + method });
      return;
    }

    // The handler runs inside the try and only a returned Promise is chained:
    // a throw inside `Promise.resolve(fn(…))` escapes as a JSError.
    try {
      let result = tool.handler(args);
      if (result instanceof Promise) {
        // Async tools (screenshot) complete the invocation when done.
        result
          .then((value) => reply({ result: value }))
          .catch((e) => reply({ error: e.message }));
        return;
      }
      reply({ result });
    } catch (e) {
      reply({ error: e.message });
    }
  }

  // -- helpers --

  _windows() {
    return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
  }

  _find_window(args) {
    let id = Number(args?.window_id);
    if (!Number.isInteger(id))
      throw new Error("window_id (integer) is required");
    let window = this._windows().find((w) => w.get_id() === id);
    if (!window) throw new Error("No window with id " + id);
    return window;
  }

  _window_info(window) {
    let frame = window.get_frame_rect();
    return {
      id: window.get_id(),
      title: window.get_title() || "",
      app: window.get_wm_class() || "",
      workspace: window.get_workspace().index(),
      focused: window.has_focus(),
      minimized: window.minimized,
      maximized: window.maximized_horizontally && window.maximized_vertically,
      bounds: {
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
      },
    };
  }

  _workspaces() {
    let manager = global.workspace_manager;
    let list = [];
    for (let i = 0; i < manager.get_n_workspaces(); i++) {
      list.push({
        index: i,
        active: i === manager.get_active_workspace_index(),
        windows: manager.get_workspace_by_index(i).list_windows().length,
      });
    }
    return list;
  }

  _workspace_index(args) {
    let index = Number(args?.index);
    if (!Number.isInteger(index))
      throw new Error("index (integer) is required");
    if (index < 0 || index >= global.workspace_manager.get_n_workspaces())
      throw new Error("workspace index out of range");
    return index;
  }

  _monitor_index(args) {
    let index = Number(args?.monitor);
    if (!Number.isInteger(index))
      throw new Error("monitor (integer) is required");
    if (index < 0 || index >= global.display.get_n_monitors())
      throw new Error("monitor index out of range");
    return index;
  }

  _monitor_info(index) {
    let geometry = global.display.get_monitor_geometry(index);
    // Meta's monitor objects never carried a workArea, the per-workspace call
    // is what mutter offers, the shell's MonitorConstraint uses.
    let workspace = global.workspace_manager.get_workspace_by_index(0);
    let workarea = workspace
      ? workspace.get_work_area_for_monitor(index)
      : null;
    if (!workarea || !workarea.height) workarea = geometry;
    return {
      index: index,
      primary: index === global.display.get_primary_monitor(),
      scale: global.display.get_monitor_scale(index),
      geometry: {
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
      },
      workarea: {
        x: workarea.x,
        y: workarea.y,
        width: workarea.width,
        height: workarea.height,
      },
    };
  }

  // -- screenshot (async) --

  // Capture region: null = whole stage, else the scope's rectangle.
  _capture_rect(args) {
    let scope = args.scope || "desktop";
    if (scope === "desktop") return null;
    if (scope === "window") return this._find_window(args).get_frame_rect();
    if (scope === "monitor")
      return global.display.get_monitor_geometry(this._monitor_index(args));
    if (scope === "focused_window") {
      let window = global.display.get_focus_window();
      if (!window) throw new Error("no window has focus");
      return window.get_frame_rect();
    }
    if (scope === "region") {
      let rect = {
        x: Number(args.x),
        y: Number(args.y),
        width: Number(args.width),
        height: Number(args.height),
      };
      for (let key of ["x", "y", "width", "height"])
        if (!Number.isInteger(rect[key]))
          throw new Error(`region needs an integer ${key}`);
      if (rect.width <= 0 || rect.height <= 0)
        throw new Error("region needs a positive width and height");
      return rect;
    }
    throw new Error("Unknown screenshot scope: " + scope);
  }

  // The capture leaves as bytes, not a file, the callers cannot read a path
  // back; nothing is written to disk.
  async _capture_screenshot(args) {
    let rect = this._capture_rect(args);
    // The second out-arg is the stage's scale factor, the texture is in
    // physical pixels.
    let [content, stageScale] =
      await new Shell.Screenshot().screenshot_stage_to_content();
    let scale = stageScale || 1;
    // The rectangle is in the texture's pixels, not the screen's, carry the
    // stage's scale, as the shell's selection UI multiplies.
    let region = {
      x: rect ? Math.round(rect.x * scale) : 0,
      y: rect ? Math.round(rect.y * scale) : 0,
      width: rect ? Math.round(rect.width * scale) : -1,
      height: rect ? Math.round(rect.height * scale) : -1,
    };
    let stream = Gio.MemoryOutputStream.new_resizable();
    await Shell.Screenshot.composite_to_stream(
      content.get_texture(),
      region.x,
      region.y,
      region.width,
      region.height,
      // Not a resize: shell-screenshot.c feeds it to cairo_surface_set_device_scale
      // (the cursor overlay); the PNG's pixels are always the rectangle's.
      scale,
      null,
      0,
      0,
      1,
      stream,
    );
    stream.close(null);
    let bytes = stream.steal_as_bytes().get_data();
    // Structured result (spec §4); base64_encode is flat-named, g_base64_encode
    // is no GObject class.
    let captured = {
      width:
        region.width > 0 ? region.width : content.get_texture().get_width(),
      height:
        region.height > 0 ? region.height : content.get_texture().get_height(),
    };
    console.info(
      LOG_PREFIX,
      `screenshot ${args.scope || "desktop"}: ${bytes.length} bytes of PNG ` +
        `${captured.width}x${captured.height} at scale ${scale}`,
    );
    // An object, not a JSON string, the base64 is already a megabyte of text;
    // `width`/`height` are physical pixels, restated over `scale`.
    return {
      width: captured.width,
      height: captured.height,
      format: "png",
      mime: "image/png",
      scale: scale,
      data: GLib.base64_encode(bytes),
    };
  }

  // -- notifications (the shell's own list, private API, kept defensive) --

  _notification_sources() {
    if (!messageTray) throw new Error("notification list unavailable");
    if (typeof messageTray.getSources === "function")
      return messageTray.getSources();
    return Array.from(messageTray._sources || []);
  }

  _list_notifications(args) {
    let limit =
      Number.isInteger(args.limit) && args.limit > 0
        ? Math.min(args.limit, 200)
        : 50;
    // Snapshot ids (like the a11y element ids): the model never sees the
    // shell's own objects; a new list call replaces the snapshot.
    this._notifSnapshot = new Map();
    let rows = [];
    for (let source of this._notification_sources()) {
      for (let notif of source.notifications || []) {
        let id = "n" + (this._notifSnapshot.size + 1);
        this._notifSnapshot.set(id, notif);
        rows.push({
          id: id,
          app: source.title || "",
          title: notif.title || "",
          body: notif.body || notif.bannerBodyText || "",
          time: notif.datetime ? notif.datetime.format_iso8601() : "",
        });
        if (rows.length >= limit) break;
      }
      if (rows.length >= limit) break;
    }
    return JSON.stringify(rows, null, 2);
  }

  _clear_notifications(args) {
    if (!this._notifSnapshot)
      throw new Error("call notification_list first, ids come from its result");
    let targets;
    if (args.id) {
      let notif = this._notifSnapshot.get(String(args.id));
      if (!notif) throw new Error("unknown notification id: " + args.id);
      targets = [notif];
    } else {
      targets = [...this._notifSnapshot.values()];
    }
    let dismissed = 0;
    for (let notif of targets) {
      try {
        notif.destroy(NotificationDestroyedReason.DISMISSED);
        dismissed++;
      } catch (e) {
        console.warn(LOG_PREFIX, "could not dismiss a notification", e.message);
      }
    }
    this._notifSnapshot.clear();
    return `dismissed ${dismissed} notification(s)`;
  }

  // -- tool table --

  _buildTools() {
    let tools = {};
    let add = (name, handler) => (tools[name] = { handler });

    add("window_list", () =>
      JSON.stringify(
        this._windows().map((w) => this._window_info(w)),
        null,
        2,
      ),
    );
    add("active_window", () => {
      let window = global.display.get_focus_window();
      return window
        ? JSON.stringify(this._window_info(window), null, 2)
        : "No focused window";
    });
    add("window_focus", (args) => {
      this._find_window(args).focus(global.get_current_time());
      return "ok";
    });
    add("window_set", (args) => {
      let window = this._find_window(args);
      let action = args.action;
      if (action === "minimize") window.minimize();
      // No `Meta.MaximizeFlags`: 49 removed the enum and the argument,
      // and the package declares 49+.
      else if (action === "maximize") window.maximize();
      else if (action === "restore") {
        window.unminimize();
        window.unmaximize();
      } else if (action === "close") window.delete(global.get_current_time());
      else if (action === "pin_top") window.make_above();
      // Not `make_unabove`: the mutter export has always been
      // meta_window_unmake_above (that is what the shell's own window menu calls).
      else if (action === "unpin_top") window.unmake_above();
      else throw new Error("Unknown window action: " + action);
      return "ok";
    });
    add("window_move_resize", (args) => {
      this._find_window(args).move_resize_frame(
        true,
        Number(args.x),
        Number(args.y),
        Number(args.width),
        Number(args.height),
      );
      return "ok";
    });
    add("window_move_to_workspace", (args) => {
      let index = this._workspace_index(args);
      // meta_window_change_workspace_by_index takes (index, append), the monitor
      // argument this used to pass is mutter 3.x, and GJS only warns about it.
      this._find_window(args).change_workspace_by_index(index, false);
      return "ok";
    });
    add("window_move_to_monitor", (args) => {
      let index = this._monitor_index(args);
      this._find_window(args).move_to_monitor(index);
      return "ok";
    });
    add("workspace", (args) => {
      let action = args.action;
      if (action === "list") return JSON.stringify(this._workspaces(), null, 2);
      if (action === "switch") {
        global.workspace_manager
          .get_workspace_by_index(this._workspace_index(args))
          .activate(global.get_current_time());
        return "ok";
      }
      if (action === "create") {
        // Not mutter 3.x's append_workspace(): 45+ is append_new_workspace,
        // activated at the timestamp, answering the new workspace, not a boolean.
        let added = global.workspace_manager.append_new_workspace(
          false,
          global.get_current_time(),
        );
        if (!added) throw new Error("could not create a workspace");
        return JSON.stringify(this._workspaces(), null, 2);
      }
      if (action === "remove") {
        let index = this._workspace_index(args);
        if (global.workspace_manager.get_n_workspaces() <= 1)
          throw new Error("refusing to remove the last workspace");
        // remove_workspace() takes the workspace, not its index, a number is a
        // marshalling error, not a removed workspace.
        global.workspace_manager.remove_workspace(
          global.workspace_manager.get_workspace_by_index(index),
          global.get_current_time(),
        );
        return JSON.stringify(this._workspaces(), null, 2);
      }
      throw new Error("Unknown workspace action: " + action);
    });
    add("monitor_list", () =>
      JSON.stringify(
        Array.from({ length: global.display.get_n_monitors() }, (_, index) =>
          this._monitor_info(index),
        ),
        null,
        2,
      ),
    );
    add("screenshot", (args) => this._capture_screenshot(args));
    add("notification_list", (args) => this._list_notifications(args));
    add("notification_clear", (args) => this._clear_notifications(args));

    return tools;
  }
}
