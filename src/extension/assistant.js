/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GioUnix from "gi://GioUnix";
import GLib from "gi://GLib";
import St from "gi://St";
import GObject from "gi://GObject";
import Shell from "gi://Shell";

import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import {
  APPLICATION_NAME,
  APPLICATION_ID,
  RESOURCE_PATH,
  ASSISTANT_NAME,
  MimeType,
  DBUS_INTERFACE,
  ServiceSignal,
  ChatState,
} from "../interface.js";
import * as DBus from "./dbus.js";
import { Strip } from "./strip/strip.js";
import { SettingsBridge } from "./settingsBridge.js";
import * as Utils from "./utils.js";

const LOG_PREFIX = "dot-extension:";
const DESKTOP_FILE = GLib.get_user_data_dir() + "/applications/Dot.desktop";

const AssistantIcon = GObject.registerClass(
  class AssistantIcon extends St.Icon {
    _init(extension) {
      super._init({
        icon_size: 18,
      });
      let iconPath = extension.metadata.path + "/icons";
      this._runningGIcon = Gio.icon_new_for_string(
        iconPath + "/active-symbolic.svg",
      );
      this._closedGIcon = Gio.icon_new_for_string(
        iconPath + "/closed-symbolic.svg",
      );
      this._idleGIcon = Gio.icon_new_for_string(
        iconPath + "/idle-symbolic.svg",
      );
      this.gicon = this._closedGIcon;
    }
    // One function of (running, display, chat_state); the open icon has to be
    // asked for, the cache is empty until the app's first forced report.
    setState(running, open) {
      if (!running) {
        this.gicon = this._closedGIcon;
      } else if (open) {
        this.gicon = this._runningGIcon;
      } else {
        this.gicon = this._idleGIcon;
      }
    }
  },
);

export class Assistant {
  constructor(extension) {
    this.extension = extension;
    // Arm the async `Properties.Get` the hide decision asks with, GJS does not
    // promisify it on its own, and a sync call would block the shell's loop
    Utils.Promisify.ensure([
      [Gio.DBusConnection.prototype, "call", "call_finish"],
    ]);
    this._i18n = new Utils.I18N(extension, gettext);
    this.settings = extension.settings;
    this.icon = new AssistantIcon(extension);
    // The desktop entry is how the shell knows this app; written on the way up,
    // an app already running never reaches run().
    this._desktopEntry();
    this.starting = false;
    // The strip's shell half lives in its own object (strip/strip.js): docking, sizing,
    // sliding, the question's window; the handlers below call into it.
    this.strip = new Strip(this);
    // A left click while the app is stopped: start it, show the window on register.
    this._showOnStart = false;
    this.dbus = new DBus.Client(APPLICATION_ID, RESOURCE_PATH, DBUS_INTERFACE);
    // The settings seam, its own file: the config build and push, the hosted
    // check, the app's quiet writes back.
    this.bridge = new SettingsBridge(this);
    this.dbus.connect(ServiceSignal.CHANGED_RUNNING, (service, value) => {
      console.debug(LOG_PREFIX, "initialize", value);
      this.starting = false;
      this._syncIcon();
      if (value) {
        // Guarded, and what was read still goes out, one unreadable key costs that
        // key alone; no push at all is the app's 3 s config.json fallback.
        let config = {};
        try {
          this.bridge._initializeConfig(config);
        } catch (e) {
          console.warn(
            LOG_PREFIX,
            "a preference could not be read,",
            e.message,
            ", sending what was read",
          );
        }
        this.bridge._pushConfig(config);
        // The app may already have a window up (it outlives a reload) and an
        // already-true property re-broadcasts nothing, pin from here too.
        this.strip._placeDropdown();
        // The starting click wanted the window up too, it shows what the app
        // restored; asking for a chat would throw away the conversation left.
        if (this._showOnStart) {
          this._showOnStart = false;
          this.display = true;
        }
      }
    });
    this.dbus.connect(ServiceSignal.PRESENT, () => this.strip._placeDropdown());
    // `chat_state` is the conversation, only the panel icon reads it
    this.dbus.connect(ServiceSignal.CHANGED_CHAT_STATE, () => this._syncIcon());
    // `window_state` drives the strip's height, size is the shell's, a Wayland
    // client cannot resize itself.
    this.dbus.connect(ServiceSignal.CHANGED_WINDOW_STATE, (service, state) =>
      this.strip._applyWindowState(state),
    );
    // The window's drop-down toggle; applied even when it equals the seeded
    // preference, both halves are idempotent.
    this.dbus.connect(ServiceSignal.CHANGED_DROPDOWN, (service, value) => {
      console.debug(LOG_PREFIX, "drop-down mode:", value ? "on" : "off");
      this.strip.setDropdown(value);
    });
    this.dbus.connect(ServiceSignal.CHANGED_DISPLAY, (service, value) => {
      // The panel icon marks the window being up, so every display flip redraws
      // it; the strip's own hide is only about the strip.
      this._syncIcon();
      this.strip.hideOnDisplay(value);
    });
    // A question never opens the strip, the shell's half is blocking it: the window
    // above and focused, the hide refused while it is up.
    this.dbus.connect(ServiceSignal.QUESTION, (service, params) => {
      const [tool, heading] = params || [];
      console.info(LOG_PREFIX, `question from the app: ${tool}, ${heading}`);
      // The heading is the dialog's own window title, so it is what the form is
      // found by; kept until the answer lands.
      this.strip.prompt._askHeading = String(heading || "");
      // The window may already be mapped, the announce and mutter's map race on
      // the bus, so claim it from what is on screen as well as from the map.
      this.strip.prompt._claimPromptWindow();
    });
    this.dbus.connect(ServiceSignal.CHANGED_IN_USE, (service, value) => {
      this.strip.setInUse(Boolean(value));
    });
    // The confirmation's lasting answer: allow/deny for all chats, written quietly,
    // a settings change here would restart the extension mid-turn.
    this.dbus.connect(ServiceSignal.PERMISSION, (service, params) => {
      const [tool, policy] = params || [];
      this.bridge._rememberPermission(tool, policy);
    });
    // The journal slot's cadence: the app re-timed its clock already; the stored
    // row follows, written quietly like the permission answer.
    this.dbus.connect(ServiceSignal.AMBIENT_INTERVAL, (service, params) => {
      const [task, minutes] = params || [];
      this.bridge._rememberInterval(task, minutes);
    });
    // The status popover's gear: the app asking for the prefs window only the shell
    // can draw. Fire-and-forget, so the log line is the whole report.
    this.dbus.connect(ServiceSignal.PREFERENCES, () => {
      console.log(LOG_PREFIX, "the app asked for the extension's preferences");
      try {
        this.extension.openPreferences();
      } catch (e) {
        console.warn(
          LOG_PREFIX,
          "could not open the extension's preferences:",
          e.message,
        );
      }
    });
    this.dbus.connect(DBus.Signal.NOTIFY_OWNER_VANISHED, (service, proxy) => {
      this._showOnStart = false;
      // The app is gone, so its question is: forget the heading and drop the claim,
      // a vanished proxy gets no `unmanaged` promise.
      this.strip.forget();
      this._syncIcon();
      // The menu state watches changed::running, synthesize it so a
      // crash (no farewell PropertiesChanged) still resets Start/Quit.
      this.dbus.emit(ServiceSignal.CHANGED_RUNNING, false);
    });
    // Re-attach by hand on a pre-existing app, no signal fires for it; the app
    // outlives the extension (a lock), and initialize is idempotent.
    this.dbus.connect(DBus.Signal.NOTIFY_PROXY_INITIALIZED, () => {
      // The line answering "I changed a preference and the running app never heard":
      // a stale cache or a pre-contract app says so here.
      console.log(
        LOG_PREFIX,
        "re-attach:",
        this.running
          ? "the app is up, pushing what the preferences hold"
          : "nothing answering on the bus",
        `owner=${this.dbus.owner} running=${this.dbus.proxy && this.dbus.proxy.running}`,
      );
      if (!this.running) return;
      // The live mode wins only when `dropdown_choice` says it is an override,
      // otherwise it is a copy of an older preference.
      if (
        this.dbus.proxy.dropdown_choice &&
        typeof this.dbus.proxy.dropdown === "boolean"
      ) {
        this.strip._dropdown = this.dbus.proxy.dropdown;
        console.log(
          LOG_PREFIX,
          "re-attach: the window's own override wins, mode:",
          this.strip._dropdown ? "on" : "off",
        );
      } else {
        console.log(
          LOG_PREFIX,
          "re-attach: no override to keep, the preference wins, mode:",
          this.strip._dropdown ? "on" : "off",
        );
      }
      this.dbus.emit(ServiceSignal.CHANGED_RUNNING, true);
      this.dbus.emit(ServiceSignal.CHANGED_DISPLAY, this.display);
      // …and the conversation: no signal fires for an already-true state, so the
      // proxy's loaded cache is re-read from here.
      this.dbus.emit(ServiceSignal.CHANGED_CHAT_STATE, this.chatState);
      // A question survives the extension being disabled, re-read the flag so a
      // strip that is up stays up; a hidden one is not opened.
      if (this.dbus.proxy.in_use) {
        this.strip._inUse = true;
      }
      // A strip already docked when the extension came back: re-pin without
      // replaying the slide-in.
      this.strip._placeDropdown();
      // …and the height from the app's report, a window off screen is sized by
      // its next map, not here.
      this.strip._applyWindowState(this.windowState);
      // A waiting question's window is claimed by the `question` announce this
      // process gets replayed on `initialize`, the flag alone does not name it.
    });
    this.dbus.link();
    if (this.settings.get_boolean("auto-start")) this.run();
  }

  set display(value) {
    if (this.dbus.owner != null) this.dbus.proxy.display = value;
    // The icon draws from this write too, the app's broadcast is the second copy,
    // and a late one must not leave the glyph behind.
    this._syncIcon();
  }

  get display() {
    return this.dbus.owner != null && this.dbus.proxy.display;
  }

  get running() {
    return this.dbus.owner != null && this.dbus.proxy.running;
  }

  // What the app says its conversation is, derived and reported by the app, never
  // written or inferred here.
  get chatState() {
    return this.dbus.owner != null ? this.dbus.proxy.chat_state : null;
  }

  // What the app says its window is, read-only; null keeps the strip's size
  //.
  get windowState() {
    return this.dbus.owner != null ? this.dbus.proxy.window_state : null;
  }

  // The open glyph: window up, a conversation to continue, or a turn running,
  // `display` alone hid the moment another window took the focus.
  _syncIcon() {
    const running = this.running;
    const state = this.chatState;
    const open =
      this.display || state === ChatState.ACTIVE || state === ChatState.BUSY;
    // MESSAGE, not debug: with the app's `chat state:` line this is the pair for
    // "the icon does not change", one grep says which side stopped.
    console.log(
      LOG_PREFIX,
      "panel icon:",
      running ? (open ? "open" : "idle") : "closed",
      `running=${running}`,
      `display=${this.display}`,
      `chat_state=${JSON.stringify(state)}`,
      `window_state=${JSON.stringify(this.windowState)}`,
    );
    this.icon.setState(running, running && open);
  }

  // One `ask` on the wire, refusal reported, the likeliest is a signature mismatch:
  // the app survives a shell restart, an old one exports the three-argument `ask`.
  _askRemote(bytes, mimetype, execute, scale) {
    const call = this.dbus.proxy.askRemote(bytes, mimetype, execute, scale);
    if (call && typeof call.catch === "function") {
      call.catch((e) =>
        console.error(
          LOG_PREFIX,
          `ask refused by the app (${mimetype}, execute=${execute}, scale=${scale}):`,
          e && e.message ? e.message : e,
        ),
      );
    }
    return call;
  }

  async ask(bytes, mimetype, prompt = null, scale = 1) {
    if (!this.running) return;
    // A prompt is data: which chat it lands in is the app's decision, the shell has
    // no say.
    if (prompt) {
      // The instruction verbatim, it goes out before the content, so the separator
      // is the app's: a colon before a selection, none before a capture.
      this._askRemote(
        GLib.Bytes.new(this.settings.get_string(prompt)),
        MimeType.PLAIN,
        false,
        1,
      );
    }
    if (!prompt || this.settings.get_boolean("assistant-popup"))
      this.display = true;
    // The content half, `execute` says which half a call is; sending content as the
    // instruction left a plain "Selection…" as a prefix nothing completed.
    this._askRemote(bytes, mimetype, true, Number(scale) || 1);
  }

  async quit() {
    if (this.running) this.dbus.proxy.quitRemote();
  }

  // The desktop entry the app is launched from, written when missing or stale, the
  // shell knows the app only through it (dock icon, `lookup_app`, Quit).
  _desktopEntry() {
    // Nothing rides the command line, the preferences arrive over `initialize`, so
    // the Exec line is static.
    let path = this.extension.metadata.path;
    let exec = `gjs -m ${path}/assistant/application.js`;
    let icon = `${path}/icons/application.svg`;
    let appInfo = GioUnix.DesktopAppInfo.new_from_filename(DESKTOP_FILE);
    // Regenerate when missing, renamed, or pointing at a stale Exec/Icon
    // (e.g. an older install of this extension at a different path).
    if (
      appInfo &&
      appInfo.get_name() == ASSISTANT_NAME &&
      appInfo.get_string("Exec") == exec &&
      appInfo.get_string("Icon") == icon
    ) {
      return appInfo;
    }
    // The file name is the app id, not the name, the lookup keeps working when the
    // extension is renamed.
    let keyFile = GLib.KeyFile.new();
    keyFile.set_string("Desktop Entry", "Name", ASSISTANT_NAME);
    keyFile.set_string("Desktop Entry", "Type", "Application");
    keyFile.set_string("Desktop Entry", "Exec", exec);
    keyFile.set_string("Desktop Entry", "Icon", icon);
    keyFile.set_string("Desktop Entry", "StartupWMClass", APPLICATION_ID);
    keyFile.set_boolean("Desktop Entry", "NoDisplay", true);
    keyFile.set_boolean("Desktop Entry", "Terminal", false);
    keyFile.set_boolean("Desktop Entry", "StartupNotify", false);
    keyFile.set_boolean("Desktop Entry", "SingleMainWindow", true);
    // make_directory throws EXISTS on an existing directory, unguarded, that aborted
    // the save and the dock had nothing to quit.
    let dir = Gio.File.new_for_path(DESKTOP_FILE).get_parent();
    if (!dir.query_exists(null)) {
      try {
        dir.make_directory_with_parents(null);
      } catch (e) {
        console.error(
          LOG_PREFIX,
          "could not create",
          dir.get_path(),
          e.message,
        );
      }
    }
    try {
      keyFile.save_to_file(DESKTOP_FILE);
    } catch (e) {
      console.error(LOG_PREFIX, "could not save desktop file", e.message);
      return GioUnix.DesktopAppInfo.new_from_keyfile(keyFile);
    }
    // Read the saved file back rather than launching the keyfile: an AppInfo
    // built from a file carries its id, which the keyfile one does not.
    return (
      GioUnix.DesktopAppInfo.new_from_filename(DESKTOP_FILE) ||
      GioUnix.DesktopAppInfo.new_from_keyfile(keyFile)
    );
  }

  // The panel menu's Start, the flag is cleared here on purpose: a press whose app
  // never came up would otherwise show the window on whatever Start brings up.
  start() {
    this._showOnStart = false;
    this.run();
  }

  async run() {
    this.starting = true;
    let appInfo = this._desktopEntry();
    let context = Gio.AppLaunchContext.new();
    appInfo.launch([], context);
    this.application = Shell.AppSystem.get_default().lookup_app(
      `${APPLICATION_NAME}.desktop`,
    );
  }

  // Bringing the window back, asking for nothing, no new chat, the conversation
  // stays on it.
  open() {
    if (!this.running) return;
    this.display = true;
  }

  // The panel menu's "Close", this process can only ask; the chat is the app's.
  // The refusal is reported: an app surviving a restart exports no `chat` method.
  idleChat() {
    if (!this.running) return;
    const asked = this.dbus.proxy.chatRemote("idle");
    if (asked && typeof asked.catch === "function") {
      asked.catch((e) =>
        console.warn(
          LOG_PREFIX,
          "the app refused to put its conversation away:",
          e && e.message ? e.message : e,
        ),
      );
    }
  }

  // The panel button's left click and the hotkey, a stopped app is started here and
  // shown when it registers.
  toggle() {
    // A hotkey that "does nothing" is either this not running, or a stale display
    // flag hiding the write behind it.
    console.debug(
      LOG_PREFIX,
      "toggle:",
      this.running ? "running" : this.starting ? "starting" : "stopped",
      "display:",
      this.display,
    );
    if (this.running) {
      // The shell's whole act of opening, what it shows is the app's decision; the
      // shell reads no `chat_state` to make that call.
      this.display = !this.display;
      return;
    }
    if (!this.starting) {
      this._showOnStart = true;
      this.run();
    }
  }

  // Tearing the extension down drops the bridge only, a screen lock disables the
  // extension, not the app.
  destroy() {
    // The strip's watches, its timers and the window's handlers are dropped by
    // the strip itself; the bridge goes with the client.
    this.strip.destroy();
    this.dbus.destroy();
  }
}
