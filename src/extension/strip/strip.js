/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The drop-down strip's shell half: docking, sizing, sliding and the question's window — the
// Assistant holds the geometry and calls into it.

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Shell from "gi://Shell";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

import {
  APPLICATION_NAME,
  APPLICATION_ID,
  ASSISTANT_NAME,
  RESOURCE_PATH,
  WindowState,
  DROPDOWN_ANIM,
  DROPDOWN_MIN_HEIGHT,
  WINDOW_WIDTH,
  WINDOW_HEIGHT,
} from "../../interface.js";
import * as Utils from "../utils.js";
import { StripSize } from "./size.js";
import { StripSlide } from "./slide.js";
import { StripPrompt } from "./prompt.js";

const LOG_PREFIX = "dot-extension:";

export class Strip {
  constructor(assistant) {
    this.assistant = assistant;
    // Live drop-down state: seeded from the preference, kept current by the app's
    // `dropdown` property. The shell docks on every present while this is on.
    this._dropdown = this.assistant.settings.get_boolean("dropdown-mode");
    // The mode as the extension comes up: a strip that starts docked and comes up
    // floating is this line against the app's own "drop-down mode" report.
    console.debug(LOG_PREFIX, "drop-down mode:", this._dropdown ? "on" : "off");
    // Whether the strip sits at its dock frame: only a strip that is there
    // slides, and one never shown has no actor to slide.
    this._docked = false;
    // The one window the drop-down code owns: the app's own top level. Its dialogs
    // share the wm_class and must never be docked, sized or slid.
    this._strip = null;
    this._stripUnmanaged = 0;
    // The question's window — held above, focused, claimed, released — lives in
    // its own object (prompt.js).
    this.prompt = new StripPrompt(this);
    // Actors whose moves are watched, one watch per actor, recreated on each map.
    this._dragWatched = new WeakSet();
    // The strip's size at the last look: a different one is a resize, not a drag,
    // and a resize is the user's.
    this._stripSize = null;
    // The height request and the ladder that lands it live in their own object
    // (size.js); the strip finds the windows they size.
    this.size = new StripSize(this);
    // Whether the strip holds the focus (the notify fires only on a change), seeded from the
    // focus it already has, or one that had it would not hide on the first click away.
    this._hadFocus = this._isStripWindow(global.display.focus_window);
    // Whether the strip is in use: the app's answer to the hide decision, the pushed copy for
    // the blocking path; the hide itself asks it fresh.
    this._inUse = false;
    // Debounce for snapping a dragged strip back: a drag fires x/y notify per frame.
    this._repinTimer = new Utils.Timer(180);
    // The slide — park, ease, settle — lives in its own object (slide.js).
    this.slide = new StripSlide(this);

    // The strip's way in is the shell's `map`, not the app's `present`: by then the
    // shell's map ease is running, and an actor eases one set of properties at a time.
    this._mapWatch = global.window_manager.connect("map", (wm, actor) =>
      this._onWindowMap(wm, actor),
    );
    // Focus loss hides a docked strip unless the app says it is in use, asked fresh at the
    // loss; a question's window takes its focus back here.
    this._focusWatch = global.display.connect(
      "notify::focus-window",
      (display) => this._hideOnFocusLost(display),
    );
  }

  // The mode the app reports: set it, then act on it — a docked strip starts
  // small right away when the mode turns on, and leaves the dock when it turns off.
  setDropdown(value) {
    this._dropdown = value;
    if (value) {
      this._placeDropdown();
      // A strip docked while it is on its landing page starts small right away:
      // switching the mode does not re-announce the state.
      this._applyWindowState(this.assistant.windowState);
    } else {
      this._releaseDropdown();
    }
  }

  // A display flip: the icon already redrew (the caller said so); the docked strip slides
  // back under the panel, the app holds its unmap past DROPDOWN_ANIM so it is still mapped here.
  hideOnDisplay(value) {
    if (value || !this._dropdown || !this._docked) return;
    this._docked = false;
    // A height request still on its way is not asked again for a window that
    // has just been asked to leave.
    this.size._endSizeWait();
    this.slide._endSlideWait();
    const wins = this._assistantWindows();
    if (!wins.length) return;
    for (const win of wins) {
      this.slide._slideDropdown(win, 0, -win.get_frame_rect().height, 0);
    }
  }

  // The app's answer to the hide decision; when it goes false the question is over and the
  // strip takes its focus back.
  setInUse(value) {
    this._inUse = Boolean(value);
    if (!this._inUse) {
      this.prompt._askHeading = "";
      this.prompt._releasePrompt();
      this.prompt._refocusStrip();
    }
  }

  // The app is gone: everything the window code mirrors is forgotten, the
  // question's window keeps its above state until the next attach claims it.
  forget() {
    this._docked = false;
    this._inUse = false;
    this.prompt._askHeading = "";
    this.prompt._releasePrompt(true);
    this.size._endSizeWait();
    this.slide._endSlideWait();
    this._dropStrip();
  }

  // The strip's window, the only one the drop-down code may touch; first the app
  // the shell knows, else any window whose wm_class is the app id.
  _assistantWindows() {
    if (this._strip) return [this._strip];
    if (!this.assistant.application) {
      this.assistant.application = Shell.AppSystem.get_default().lookup_app(
        `${APPLICATION_NAME}.desktop`,
      );
      if (!this.assistant.application) {
        console.debug(
          LOG_PREFIX,
          "drop-down: no",
          `${APPLICATION_NAME}.desktop`,
          "app known to the shell",
        );
      }
    }
    const found = this.assistant.application ? this.assistant.application.get_windows() : [];
    const wins = found.length
      ? found
      : global
          .get_window_actors()
          .map((actor) => actor.meta_window)
          .filter((win) => this._isAssistantWindow(win));
    if (!wins.length) return [];
    // Nothing adopted yet (the extension came back, the app kept its windows): the strip is the
    // one titled with the app's name (window.js), a popped-out surface carries the surface's name.
    let strip = null;
    for (const win of wins) {
      // A question's window is not the strip either, and hosted-and-hidden it has
      // no parent for the guard below to see (`_isPromptWindow`).
      if (this._isTransientOfAssistant(win) || this.prompt._isPromptWindow(win))
        continue;
      if (this._isStripWindow(win)) {
        strip = win;
        break;
      }
    }
    if (!strip) {
      console.debug(
        LOG_PREFIX,
        "drop-down: no strip window of the app to adopt",
      );
      return [];
    }
    return [this._adoptStrip(strip)];
  }

  // Whether a window is the assistant's, its wm_class is the app id, the desktop
  // entry's StartupWMClass.
  _isAssistantWindow(win) {
    return !!win && win.get_wm_class() === APPLICATION_ID;
  }

  // Whether a window is the strip: the app's own top level, its title is the app's name,
  // fixed at construction (window.js); a popped-out surface carries the surface's, not the app's.
  _isStripWindow(win) {
    return !!win && win.get_title() === ASSISTANT_NAME;
  }

  // Opened *from* another of the app's windows, asked the way mutter knows it
  // (`get_transient_for`), the strip has no parent, so it answers false.
  _isTransientOfAssistant(win) {
    const parent = win.get_transient_for();
    return !!parent && this._isAssistantWindow(parent);
  }

  // Claim a window as the strip at its first map, dropped when it goes away, the
  // `unmanaged` handler is disconnected by hand; the window outlives the extension.
  _adoptStrip(win) {
    if (this._strip === win) return win;
    this._dropStrip();
    this._strip = win;
    this._stripUnmanaged = win.connect("unmanaged", () => {
      if (this._strip === win) this._dropStrip();
    });
    console.debug(LOG_PREFIX, `drop-down: strip window is ${win.get_id()}`);
    return win;
  }

  _dropStrip() {
    if (this._strip && this._stripUnmanaged) {
      try {
        this._strip.disconnect(this._stripUnmanaged);
      } catch (e) {
        // the window is already gone, its handler went with it
      }
    }
    this._strip = null;
    this._stripUnmanaged = 0;
  }

  // Dock the strip under the panel on every present, position is the shell's, size
  // never; `afterDrag` leaves a resized frame alone.
  _placeDropdown(afterDrag = false) {
    if (!this._dropdown) return 0;
    const wins = this._assistantWindows();
    // A present before the app maps one: `_docked` stays false, the strip still
    // slides when it shows up.
    if (!wins.length) {
      console.debug(LOG_PREFIX, "drop-down: no assistant window to dock");
      return 0;
    }
    const monitor = global.display.get_primary_monitor();
    let height = 0;
    for (const win of wins) {
      const area = win.get_work_area_for_monitor(monitor);
      const frame = win.get_frame_rect();
      height = frame.height;
      const before = this._stripSize;
      this._stripSize = { width: frame.width, height: frame.height };
      // A resize is not a drag, snapping back mid-grab is what made resizing feel
      // impossible; a size that changed is the user's work.
      if (
        afterDrag &&
        before &&
        (before.width !== frame.width || before.height !== frame.height)
      ) {
        continue;
      }
      // A window that has never been sized reports a frame of 0; WINDOW_WIDTH is
      // the width the app asks GTK for, and it is only needed to center.
      const width = Math.min(frame.width || WINDOW_WIDTH, area.width);
      const x = area.x + Math.round((area.width - width) / 2);
      // Move, never resize: the frame rect is the buffer minus CSD shadow extents,
      // so feeding it back overwrote what the user had just dragged.
      win.move_frame(true, x, area.y);
      this._watchDrag(win);
      console.debug(
        LOG_PREFIX,
        `drop-down: docked at ${x},${area.y} ${width}x${height} ` +
          `(work area ${area.width}x${area.height}, monitor ${monitor})`,
      );
    }
    this._docked = true;
    return height;
  }

  // What the reported window state asks a docked strip to be as tall as, every
  // report asks, nothing remembered, never the map signal.
  _applyWindowState(state) {
    if (!this._dropdown || state == null) {
      // Two ways the shell decides nothing and they need different fixes: the mode
      // is off, or the app never reported, the contract died, not the geometry.
      console.debug(
        LOG_PREFIX,
        `drop-down: no sizing, mode ${this._dropdown ? "on" : "off"}, ` +
          `report ${state}`,
      );
      return;
    }
    const target =
      state === WindowState.CLOSED || state === WindowState.PRISTINE
        ? DROPDOWN_MIN_HEIGHT
        : this._stripDefaultHeight(this._strip);
    // console.log, not debug: this answers "the strip did not change height", and
    // GLib's writer lets MESSAGE through without G_MESSAGES_DEBUG.
    console.log(
      LOG_PREFIX,
      `drop-down: window state ${state} -> strip ${target}px`,
    );
    this.size._setStripHeight(target);
  }

  // `dropdown-height` percent of the strip's own work area, a percent, not pixels,
  // off mutter's per-window area; the layout manager's carries none.
  _stripDefaultHeight(win) {
    const area = win
      ? win.get_work_area_for_monitor(global.display.get_primary_monitor())
      : null;
    if (!area || !area.height) {
      // No area to ask or no monitors laid out yet: the window's own size is the
      // honest answer, what the app asked GTK for anyway.
      return WINDOW_HEIGHT;
    }
    const percent = this.assistant.settings.get_int("dropdown-height");
    return Math.round((area.height * percent) / 100);
  }

  // The strip's way in on the shell's `map`: an actor eases one set of properties
  // at a time, and `map` is where the shell's effect can be killed.
  _onWindowMap(wm, actor) {
    const win = actor?.meta_window;
    // The question's window is claimed before the assistant-window gate: a dialog
    // carries its own identity, never the strip's wm_class.
    if (this.prompt._isPromptWindow(win)) {
      this.prompt._holdPrompt(win);
      return;
    }
    if (!this._isAssistantWindow(win)) return;
    if (!this._dropdown) return;
    // A dialog of the same app maps through here too, docking it like the strip
    // pinned a confirmation at strip height with the turn waiting.
    if (this._strip && this._strip !== win) return;
    // …and the guard above only holds while a strip exists, what says "not the
    // strip" natively is the window's parent.
    if (this._isTransientOfAssistant(win)) return;
    // A popped-out surface maps through here too, it carries the surface's name, never the strip's.
    if (!this._isStripWindow(win)) return;
    this._adoptStrip(win);
    // Silence the shell's map animation first, its ease replaces the slide, which
    // is why the strip only appeared.
    wm.emit("kill-window-effects", actor);
    const mapped = this._placeDropdown();
    // A client-side present() does not always win activation on Wayland, the shell
    // focuses from the side that has it, which also lets the app take the keyboard.
    Main.activateWindow(win);
    // Mutter's own initial placement lands after this signal, so the pin is undone,
    // re-pin once the slide finishes.
    this._repinTimer.run(() => this._placeDropdown(), DROPDOWN_ANIM);
    if (!mapped) return;
    console.debug(LOG_PREFIX, `drop-down: strip maps at ${mapped}px`);
    // The height before the slide: the app's client-side `map` announce runs before
    // mutter has a surface to ask, that request is dropped.
    this._applyWindowState(this.assistant.windowState);
    // Park the actor where the slide starts and slide when the frame moves, a strip
    // that maps at the wrong height and resizes on screen snaps.
    if (this.size._sizeWait && !this.size._sizeWait.nudge)
      this.slide._slideWhenSettled(win, mapped);
    else this.slide._slideDropdown(win, -mapped, 0, 255);
  }

  // Mutter offers no "window moved" signal, so watch the actor's x/y (recreated on
  // every map) and re-pin once the drag settles.
  _watchDrag(win) {
    const actor = win.get_compositor_private();
    if (!actor || this._dragWatched.has(actor)) return;
    this._dragWatched.add(actor);
    const repin = () =>
      this._repinTimer.run(() => {
        if (this._dropdown && this._docked) this._placeDropdown(true);
      });
    actor.connect("notify::x", repin);
    actor.connect("notify::y", repin);
  }

  // Focus loss to a window that is not the strip hides it, whether it may go is the app's
  // answer (`in_use`), asked fresh, never off the pushed cache; only a strip that HAD it is chased.
  _hideOnFocusLost(display) {
    const focused = display.focus_window;
    const hadFocus = this._hadFocus;
    // The strip holds the focus only when it has it itself; a dialog of the app is the app's
    // own act, a null focus is a transition, and the gain says so at MESSAGE.
    if (focused) {
      const holds = focused === this._strip;
      if (holds && !this._hadFocus) {
        console.log(LOG_PREFIX, "drop-down: the strip holds the focus");
      }
      this._hadFocus = holds;
    }
    // A question is blocking, the prompt takes the window and focus back before the
    // drop-down early-outs.
    if (
      this.prompt._prompt &&
      this._inUse &&
      focused &&
      !this._isAssistantWindow(focused)
    ) {
      this.prompt._focusPrompt();
    }
    // A focus loss that stays is the report users bring: the journal carries MESSAGE with no
    // flags, the gate that bailed says which; a strip that never had the focus stays quiet.
    if (!this._dropdown || !this._docked) {
      if (hadFocus && focused && !this._hadFocus) {
        console.log(
          LOG_PREFIX,
          `drop-down: focus lost, staying: dropdown=${this._dropdown}, ` +
            `docked=${this._docked}`,
        );
      }
      return;
    }
    if (!hadFocus || this._hadFocus) return;
    if (!focused) {
      console.debug(LOG_PREFIX, "drop-down: focus went nowhere, staying");
      return;
    }
    this._hideUnlessInUse();
  }

  // The hide decision, asked fresh of the app (`Properties.Get`, async — a sync call would block
  // the main loop); the reply re-checks the world, the guard catches an un-armed call.
  _hideUnlessInUse() {
    const asked = this.assistant.dbus.busConnection.call(
      APPLICATION_ID,
      RESOURCE_PATH,
      "org.freedesktop.DBus.Properties",
      "Get",
      new GLib.Variant("(ss)", [APPLICATION_ID, "in_use"]),
      null,
      Gio.DBusCallFlags.NONE,
      -1,
      null,
    );
    if (!asked || typeof asked.catch !== "function") {
      console.warn(LOG_PREFIX, "the `in_use` read was not armed, staying");
      return;
    }
    asked
      .then((reply) => {
        const focused = global.display.focus_window;
        if (
          !this._dropdown ||
          !this._docked ||
          !focused ||
          focused === this._strip
        ) {
          console.debug(
            LOG_PREFIX,
            "drop-down: the world moved while asking, staying",
          );
          return;
        }
        if (Boolean(reply.recursiveUnpack()[0])) {
          // MESSAGE: a strip that stays while no question is on screen is the
          // stuck-flag report, and this is the line that says so with no flags.
          console.log(LOG_PREFIX, "drop-down: the strip is in use, staying");
          return;
        }
        // MESSAGE: the auto-hide's verdict, the line that says the focus loss asked for it.
        console.log(LOG_PREFIX, "drop-down: focus lost, hiding");
        this.assistant.display = false;
      })
      .catch((e) =>
        console.warn(
          LOG_PREFIX,
          "the `in_use` read failed, the strip stays:",
          e && e.message ? e.message : e,
        ),
      );
  }

  // Leaving drop-down mode: back to a normal floating window, centered, geometry
  // is the shell's, a Wayland client cannot place its own window.
  _releaseDropdown() {
    this._docked = false;
    this._stripSize = null;
    // Leaving the dock cancels the height request on its way, the ladder would keep
    // re-asking heights of a now-floating window.
    this.size._endSizeWait();
    this.slide._endSlideWait();
    // Leaving the dock is an explicit mode change, the one place the shell sets the
    // size; the strip's height would come back as a short floating window.
    const wins = this._assistantWindows();
    if (!wins.length) {
      console.debug(LOG_PREFIX, "drop-down: no assistant window to release");
      return;
    }
    const monitor = global.display.get_primary_monitor();
    for (const win of wins) {
      const area = win.get_work_area_for_monitor(monitor);
      const width = Math.min(WINDOW_WIDTH, area.width);
      const height = Math.min(WINDOW_HEIGHT, area.height);
      const x = area.x + Math.round((area.width - width) / 2);
      const y = area.y + Math.round((area.height - height) / 2);
      win.move_resize_frame(true, x, y, width, height);
    }
  }

  // Teardown drops the strip's watches, timers and window handlers; the window outlives it.
  destroy() {
    global.window_manager.disconnect(this._mapWatch);
    global.display.disconnect(this._focusWatch);
    this._repinTimer.cancel();
    this.slide._endSlideWait();
    // The window outlives the extension, so its size-changed handler must be dropped
    // here, Utils.Timer.destroy() alone leaves it behind.
    this.size._endSizeWait();
    this._dropStrip();
    // A question's window outlives the extension too, the above state is left, so
    // the form stays in front until the next attach claims it.
    this.prompt._releasePrompt(true);
  }
}
