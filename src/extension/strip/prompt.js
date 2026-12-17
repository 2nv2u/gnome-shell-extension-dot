/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The question's window: held above and focused, the blocking half only the shell can do
// (a Wayland client has no always-on-top); recognised by the announce's stamped heading.

import * as Main from "resource:///org/gnome/shell/ui/main.js";

const LOG_PREFIX = "dot-extension:";

export class StripPrompt {
  constructor(strip) {
    this.strip = strip;
    // The question's own window while one is open (`_holdPrompt` claims it): kept
    // above and focused, which is the blocking a Wayland client cannot ask for.
    this._prompt = null;
    this._promptUnmanaged = 0;
    // The heading of the open question, libadwaita stamps it into the dialog's
    // window title, how `_isPromptWindow` recognises it.
    this._askHeading = "";
  }

  // A question's window by its title, libadwaita stamps the announce's heading into
  // it (adw-message-dialog.c), which its parent cannot say when the chat is away.
  _isPromptWindow(win) {
    return (
      Boolean(win) &&
      Boolean(this._askHeading) &&
      win !== this.strip._strip &&
      win.get_title() === this._askHeading
    );
  }

  // Keep the question's window above and focused, the blocking half only the shell
  // can do; a Wayland client has no always-on-top.
  _holdPrompt(win) {
    if (this._prompt === win) {
      this._focusPrompt();
      return;
    }
    this._releasePrompt();
    this._prompt = win;
    this._promptUnmanaged = win.connect("unmanaged", () => {
      if (this._prompt === win) this._releasePrompt();
    });
    console.debug(LOG_PREFIX, `question window ${win.get_id()} held above`);
    win.make_above();
    this._focusPrompt();
  }

  // …or claimed from what is already on screen: the announce and mutter's map race
  // on the bus, and an extension that came back (a lock, a reload) never saw the map.
  _claimPromptWindow() {
    for (const actor of global.get_window_actors()) {
      const win = actor.meta_window;
      if (this._isPromptWindow(win)) {
        this._holdPrompt(win);
        return;
      }
    }
  }

  // Raised and focused, and only while it stands on the workspace the user is
  // looking at. Taking the focus across a workspace switch is a fight, not a modal.
  _focusPrompt() {
    const win = this._prompt;
    if (!win || !win.showing_on_its_workspace()) {
      return;
    }
    win.raise();
    if (global.display.focus_window !== win) {
      Main.activateWindow(win);
    }
  }

  // The question is over: the window goes back to ordinary, the handler goes with
  // it. `keepAbove` is for this process going away, the above state stays.
  _releasePrompt(keepAbove = false) {
    const win = this._prompt;
    if (!win) return;
    this._prompt = null;
    if (this._promptUnmanaged) {
      try {
        win.disconnect(this._promptUnmanaged);
      } catch (e) {
        // the window is already gone, its handler went with it
      }
    }
    this._promptUnmanaged = 0;
    if (keepAbove) {
      return;
    }
    try {
      win.unmake_above();
    } catch (e) {
      console.debug(
        LOG_PREFIX,
        "the question window left on its own:",
        e.message,
      );
    }
  }

  // The strip takes its focus back, mutter's next-focus choice after the question
  // closes reads as the user leaving; only while it is on screen.
  _refocusStrip() {
    const strip = this.strip;
    if (!strip._strip || !strip.assistant.display) return;
    const focused = global.display.focus_window;
    if (strip._isAssistantWindow(focused)) return;
    console.debug(
      LOG_PREFIX,
      "drop-down: question over, taking the focus back",
    );
    // Said here too: the activation is a request, and a hide running before it lands
    // would read the strip as unfocused.
    strip._hadFocus = true;
    Main.activateWindow(strip._strip);
  }
}
