/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The app's side of src/interface.js: the extension drives the window through
// it; the tool table is not, the app's own /mcp endpoint reaches it in-process.

import GLib from "gi://GLib";

import * as DBus from "../extension/dbus.js";
import { DBUS_INTERFACE, ChatState, WindowState } from "../interface.js";

const LOG_PREFIX = "dot-service:";

export class AssistantService extends DBus.ApplicationService {
  constructor(application, handlers) {
    super(application, DBUS_INTERFACE);
    this.handlers = handlers;
    this._display = false;
    this._running = false;
    // Seeded from config.json (standalone), overwritten by initialize, honest
    // from the first GetAll, even for a client that connects late.
    this._dropdown = Boolean(application.config && application.config.dropdown);
    // The `dropdown-mode` preference as of the last initialize, the only thing
    // telling whether the mode still matches; null until an extension reports one.
    this._preference = null;
    // Whether an extension drives this app (its initialize arrived): the dock,
    // keybinding, shell tools and hide-on-close are gated on it.
    this._hosted = false;
    // Seeded `idle`, nothing to continue yet; `startChats()` re-announces the
    // real one, forced: the extension's proxy cache predates this process.
    this._chatState = ChatState.IDLE;
    // Seeded `closed`, the app starts hidden, nothing on screen to give room
    // to; the window reports the real one from its map/unmap.
    this._windowState = WindowState.CLOSED;
    // Whether the strip is in use, a question's window stands over it. Seeded
    // false so a late client reads it; `question()` opens it, the answer lands it.
    this._inUse = false;
    // The question that opened it, as announced: kept so an extension that attaches
    // while one is waiting can be told the text again (`replayQuestion`).
    this._asked = null;
  }

  // -- properties (the extension reads and writes them) --

  get display() {
    return this._display;
  }

  set display(value) {
    // No dedupe on purpose, one deadlocked the menu: a stale `true` hid Show
    // and every write then matched the app's real `false`.
    this._display = value;
    console.debug(LOG_PREFIX, "display =", value);
    this._set_property_boolean("display", value);
  }

  get running() {
    return this._running;
  }

  set running(value) {
    if (this._running === value) {
      return;
    }
    this._running = value;
    this._set_property_boolean("running", value);
  }

  // The mode as rendered: the preference decides, the window's toggle can
  // override it, `_chooseDropdown` decides which wins.
  get dropdown() {
    return this._dropdown;
  }

  set dropdown(value) {
    const mode = Boolean(value);
    if (this._dropdown === mode) {
      return;
    }
    this._dropdown = mode;
    this._set_property_boolean("dropdown", mode);
    this._announceChoice();
  }

  // Whether the mode is the window's own override, the one fact the extension
  // cannot work out itself; true → take the app's mode, else re-seed its key.
  get dropdown_choice() {
    return this._preference !== null && this._dropdown !== this._preference;
  }

  // Whether an extension drives this app (its `initialize` arrived): what the
  // window may offer, and whether closing it hides or quits.
  get hosted() {
    return this._hosted;
  }

  // Only this process outlives the extension, so it judges which input is newer:
  // a moved preference wins; a re-pushed one keeps the override.
  _chooseDropdown(config) {
    const live = "dropdown" in config ? Boolean(config.dropdown) : null;
    const preference =
      "dropdown_preference" in config
        ? Boolean(config.dropdown_preference)
        : null;
    let mode = this._dropdown;
    if (preference !== null) {
      if (this._preference === null) {
        mode = live === null ? this._dropdown : live;
      } else if (preference !== this._preference) {
        mode = preference;
      }
      this._preference = preference;
    } else if (live !== null) {
      mode = live;
    }
    console.info(
      LOG_PREFIX,
      `drop-down: shell ${live}, preference ${preference}, rendering ${mode}` +
        (mode === preference ? "" : " (the window's own override)"),
    );
    return mode;
  }

  _announceChoice() {
    this._set_property_boolean("dropdown_choice", this.dropdown_choice);
  }

  // The conversation state, derived, reported on every change, read-only; the
  // extension draws its panel icon off it.
  get chat_state() {
    return this._chatState;
  }

  set chat_state(value) {
    // No dedupe, like `display`: the first report must reach the extension even
    // matching the seeded value, it sizes the strip.
    this._chatState = value;
    console.debug(LOG_PREFIX, "chat state =", value);
    this._set_property_string("chat_state", value);
  }

  // The window's state, read-only: the shell sizes a docked strip by it, the
  // app cannot resize a Wayland window of its own (GTK4 has no resize call).
  get window_state() {
    return this._windowState;
  }

  set window_state(value) {
    // No dedupe, same reason: a returning extension works from its proxy cache,
    // a value matching it is otherwise never seen again.
    this._windowState = value;
    console.debug(LOG_PREFIX, "window state =", value);
    this._set_property_string("window_state", value);
  }

  presentWindow() {
    this._emit_bridge("present");
  }

  // A question for the user, the gate's confirmation or `user_ask`: the signal
  // carries the text as well as the fact; reading it out rides the same signal.
  question(tool, heading, body) {
    this.in_use = true;
    this._asked = [tool || "", heading || "", body || ""];
    this._emit_bridge("question", new GLib.Variant("(sss)", this._asked));
  }

  // Re-announce to an extension that came back: a lock disables it, the app
  // keeps its dialog; the text is also the dialog's window title.
  replayQuestion() {
    if (!this._inUse || !this._asked) {
      return;
    }
    this._emit_bridge("question", new GLib.Variant("(sss)", this._asked));
  }

  // A policy decided for every chat, this process cannot write the extension's
  // key (a settings change restarts it), so the answer rides here.
  permission(tool, policy) {
    this._emit_bridge(
      "permission",
      new GLib.Variant("(ss)", [tool || "", policy || ""]),
    );
  }

  // A cadence picked from the journal's slot, the clock here is already re-timed; this
  // carries the number to the extension, which stores it as it stores a permission answer.
  ambientInterval(taskId, minutes) {
    this._emit_bridge(
      "ambient_interval",
      new GLib.Variant("(si)", [
        String(taskId || ""),
        Math.round(Number(minutes)) || 0,
      ]),
    );
  }

  // The popover's gear: prefs belong to the process that loaded the extension,
  // so this is a fire-and-forget ask, the extension's log line is the report.
  askPreferences() {
    this._emit_bridge("preferences");
  }

  get in_use() {
    return this._inUse;
  }

  set in_use(value) {
    // Deduped, unlike display/dropdown/state: this is a state the app reports,
    // not a request it re-broadcasts to resync a cached copy.
    if (this._inUse === value) {
      return;
    }
    this._inUse = value;
    if (!value) {
      // The answer landed: the text is no longer anything to find a window by.
      this._asked = null;
    }
    console.debug(LOG_PREFIX, "in_use =", value);
    this._set_property_boolean("in_use", value);
  }

  // -- contract methods: GJS hands a sync handler the in-args plus the fd list;
  // only an `…Async` handler is handed the invocation.

  quit() {
    this.handlers.quit();
  }

  initialize(config) {
    let parsed = {};
    try {
      parsed = JSON.parse(config);
    } catch (e) {
      console.error(LOG_PREFIX, "initialize: invalid config:", e.message);
      return;
    }
    // An extension drives this app from here on: the dock, keybinding and shell
    // tools unlock, and the window hides rather than quits.
    this._hosted = true;
    this._set_property_boolean("hosted", true);
    // The mode is decided here, not passed through: only this app knows whether
    // the user overrode it (`_chooseDropdown`), so look and property agree.
    parsed.dropdown = this._chooseDropdown(parsed);
    this.handlers.initialize(parsed);
    // The preference may have moved without the mode changing, re-send the
    // answer rather than rely on the mode setter's dedupe.
    this._announceChoice();
  }

  // The payload passes through exactly as it arrived, decoding a PNG here once
  // sent replacement characters to the model; the log line exposes skew.
  ask(input, type, execute, scale) {
    console.info(
      LOG_PREFIX,
      `ask: ${type} ${(input && input.length) || 0} bytes` +
        ` execute=${execute} scale=${scale}`,
    );
    this.handlers.ask(input, type, execute, Number(scale) || 1);
  }

  // The panel menu's "Close", the shell asks, this process performs it. Logged
  // like `ask`: a dead item with no line here is version skew.
  chat(action) {
    console.info(LOG_PREFIX, `chat: ${action}`);
    this.handlers.chat(action);
  }

  engines() {
    return this.handlers.engines();
  }

  tools() {
    return this.handlers.tools();
  }
}
