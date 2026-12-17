/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The glue between the window and the app's rest: engine and pool signals,
// the `display`/`present` traffic, and the window's key handling.

import Gtk from "gi://Gtk?version=4.0";
import Gdk from "gi://Gdk?version=4.0";

import { EngineSignal } from "../engine.js";
import { PoolSignal } from "../mcp/pool.js";

const LOG_PREFIX = "dot-window:";

export class WindowSignals {
  // { window, header, composer }
  constructor({ window, header, composer }) {
    this._window = window;
    this._header = header;
    this._composer = composer;
  }

  connect() {
    const window = this._window;

    window.engine.connect(EngineSignal.TRANSCRIBED, (link, payload) => {
      const text = payload && payload.length ? payload[0] : "";
      if (text) {
        this._composer.setText(text);
        this._composer.grabFocus();
      }
    });
    window.engine.connect(EngineSignal.DAEMON_UP, () => {
      window.tts?.configure(window.config.tts || {});
      // Both audio controls read the engine's *cached* state, and a daemon that
      // just appeared has pushed nothing yet, ask once, and refresh the widgets.
      window.engine.audioStatus();
      window.refreshHeader();
    });
    // The other edge: with no daemon the app runs on mock audio, so the bubble
    // speakers have nothing to start and the mic face has no engine behind it.
    window.engine.connect(EngineSignal.DAEMON_DOWN, () =>
      window.refreshHeader(),
    );

    // A server connected, dropped or changed its list: every open chat rebuilds
    // its table, and `refresh` reads the pool synchronously.
    window.mcp.connect(PoolSignal.CHANGED, () => {
      window.refreshTools();
      window.refreshHeader();
    });

    // Announce a present when the window comes forward, it re-pins a docked
    // strip, and an active window's present does not re-fire.
    window.connect("notify::is-active", () => {
      const service = window.application.service;
      if (!service) {
        return;
      }
      if (window.is_active) {
        service.presentWindow();
        this.focusComposer();
      }
    });

    // The `display` property follows the window itself: whoever brings it up,
    // the panel's Show/Hide state matches what is on screen.
    window.connect("map", () => {
      console.debug(LOG_PREFIX, "window mapped");
      // The window coming up is use: the idle clock restarts and both reports go
      // out; a fresh chat reads pristine, strip small.
      window.activity();
      this.focusComposer();
      // The journal's mark is only true while the window is on screen, so the
      // map re-derives it.
      window.syncScheduledMark();
      // A hide pauses the spinners and GTK 4.24 never resumes them; rebuild.
      window._stream.resumeSpinners();
      if (window.application.service) {
        window.application.service.display = true;
        // Ask the shell to place the strip as soon as it is on screen: docking
        // rides `present`, and a window shown without focus never fires is-active.
        window.application.service.presentWindow();
      }
    });
    window.connect("unmap", () => {
      console.debug(LOG_PREFIX, "window unmapped");
      // Both reports with the unmap: `closed` whatever it holds, the shell has
      // its small strip back before the window is shown again.
      window.announceState();
      // and the journal's pressed state lets go with it, rather than sitting
      // there through the strip's slide-out.
      window.syncScheduledMark();
      if (window.application.service) {
        window.application.service.display = false;
      }
    });

    const keys = new Gtk.EventControllerKey();
    keys.connect("key-pressed", (controller, keyval, keycode, state) => {
      if (keyval === Gdk.KEY_Escape) {
        // Escape cancels the chat **in front**, a turn running in another chat
        // is not what the key under the window in front means.
        if (window.chatActive) {
          window.current?.cancel();
          return true;
        }
        if (this._header.searchOpen()) {
          this._header.closeSearch();
          return true;
        }
        if (window.config.dropdown) {
          // Drop-down convention: Escape puts the strip away, through the display
          // property, not close(), so the extension slides it up under the panel.
          if (window.application.service) {
            window.application.service.display = false;
          } else {
            window.close();
          }
          return true;
        }
      }
      if (state & Gdk.ModifierType.CONTROL_MASK && keyval === Gdk.KEY_f) {
        this._header.openSearch();
        return true;
      }
      return false;
    });
    window.add_controller(keys);
  }

  // Hand the keyboard to the composer, the shell activating the window picks no
  // focus widget; skipped when a text widget already holds it.
  focusComposer() {
    const focus = this._window.get_focus();
    if (
      focus instanceof Gtk.Entry ||
      focus instanceof Gtk.Text ||
      focus instanceof Gtk.SearchEntry
    ) {
      return;
    }
    this._composer.grabFocus();
  }
}
