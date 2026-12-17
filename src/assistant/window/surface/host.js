/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The band and the pop-outs: the band's verdicts, and the windows surfaces pop
// into; windowed is runtime state, the chat's record never learns it.

import { A2Surface } from "../../a2ui/surface.js";
import { SurfaceWindow } from "./window.js";
import { ChatStore } from "../../chat/store/store.js";

const LOG_PREFIX = "dot-window:";

export class SurfaceHost {
  constructor(window) {
    this.window = window;
    // The surfaces popped out into windows of their own (window.js), keyed by
    // surface id; runtime only, the window's close returns one (popoutClosed).
    this._popouts = new Map();
  }

  // The band from what the chat holds: the bar draws the standing tabs, the pane draws
  // the surface or folds away on the closed verdict; the chat decides (surfaces.md §5).
  showSection(surface) {
    const chat = this.window.current;
    this.window._section.show(
      surface || null,
      chat && chat.surfaces ? chat.surfaces : [],
      chat ? chat.activeId : "",
      chat ? chat.surfaceClosed : false,
    );
    this._syncPopouts();
  }

  // The tab press: an inactive tab comes to the front and the band opens on it; the
  // active tab is the collapse handle, fold the pane away, press again to bring it back.
  activateSurface(id) {
    this.window.activity();
    const chat = this.window.current;
    if (!chat) {
      return false;
    }
    if (chat.surfaceClosed) {
      // Folded: the pressed tab comes to the front and the band re-opens on it.
      if (chat.activeId !== id) {
        chat.activateSurface(id);
      }
      return chat.openSurface();
    }
    if (chat.activeId === id) {
      // The active tab is the collapse handle.
      chat.closeSurface();
      return true;
    }
    return chat.activateSurface(id);
  }

  // The tab's close removes the surface outright, surfaces have less standing than the app
  // ever had, so there is no reversible half to keep.
  removeSurface(id) {
    this.window.activity();
    return Boolean(this.window.current) && this.window.current.removeSurface(id);
  }

  // The band's canvas size, for surface_assess: the room a surface would draw
  // into, its width and the height ceiling the band grows to.
  canvasSize() {
    return this.window._section.size();
  }

  // A control press in an interactive surface is its own turn on the chat, queued behind a running
  // one like a typed message, fire-and-forget.
  actOnSurface(action, chat = this.window.current) {
    this.window.activity();
    if (!chat) {
      return false;
    }
    chat.act(action);
    return true;
  }

  // A local-marked press runs the tool through the chat's table, the gate applies, the
  // result lands in the surface's model; no turn.
  localActionOnSurface(local, surfaceId, chat = this.window.current) {
    this.window.activity();
    if (!chat) {
      return false;
    }
    chat.runLocalAction(surfaceId, local);
    return true;
  }

  // A surface's FilePicker: choose, copy into the workspace, write the path into the
  // data model as a fresh surface, so the pop-out's reference-change check redraws.
  pickFileOnSurface(component, surface, chat = this.window.current) {
    this.window.activity();
    if (!chat || !surface) {
      return false;
    }
    this.window.files.choose((file) => {
      if (!file) {
        return;
      }
      const entry = (chat.storedSurfaces || []).find(
        (one) => one.id === surface.id,
      );
      if (!entry) {
        return;
      }
      const updated = A2Surface.fromStored(entry.surface.toStored());
      const stored = updated.components.get(component.id);
      // The control must bind its `value` to a path for the pick to land (a literal is
      // fixed text); checked before the copy, so an unbindable control leaves no file.
      if (!stored || A2Surface.pointerTo(stored, "value") === null) {
        console.warn(
          LOG_PREFIX,
          `FilePicker "${component.id}" binds no value, the pick is not taken`,
        );
        return;
      }
      const land = () => {
        const path = this.window.files.copyToWorkspace(chat, file);
        if (!path) {
          return;
        }
        updated.write(stored, "value", path);
        chat.updateSurface(surface.id, updated);
        chat.save();
      };
      // An overwrite is asked before the copy: the workspace is the user's, a
      // file of the same name already standing there is not replaced without a yes.
      this.window.files.confirmOverwrite(chat, file, land);
    });
  }

  // The surface leaves the band for a window of its own, windowed is runtime state, never the record;
  // presses route to the chat that popped it, not the front chat: the window outlives the switch.
  popOutSurface(id) {
    this.window.activity();
    const chat = this.window.current;
    if (!chat || !chat.windowSurface(id)) {
      return false;
    }
    const popout = chat.popouts.find((one) => one.id === id);
    let win = null;
    try {
      win = new SurfaceWindow(this.window.application, {
        record: popout,
        chatTitle: () => chat.title,
        mediaDir: () => ChatStore.mediaDir(chat.chatId),
        onClose: (closeId) => this.popoutClosed(closeId),
        onAction: (action) => this.actOnSurface(action, chat),
        onLocalAction: (local, surfaceId) =>
          this.localActionOnSurface(local, surfaceId, chat),
        onPickFile: (component, surface) =>
          this.pickFileOnSurface(component, surface, chat),
        onOpenChat: () => {
          this.window.openChat(chat.chatId);
        },
      });
    } catch (e) {
      // The call validated the surface already; a window that cannot draw it
      // returns the surface to the band rather than leaving the tab a hole.
      console.error(
        LOG_PREFIX,
        `the surface window for ${id} could not be opened: ${e.message}`,
      );
      chat.unwindowSurface(id);
      return false;
    }
    this._popouts.set(id, {
      chat: chat,
      window: win,
      surface: popout.surface,
    });
    win.present();
    return true;
  }

  // The window closed: the surface is a tab again, the record never moved, so the band
  // redraws and the store sees no difference; the window destroys itself once this returns.
  popoutClosed(id) {
    const entry = this._popouts.get(id);
    if (!entry) {
      return false;
    }
    this._popouts.delete(id);
    return entry.chat.unwindowSurface(id);
  }

  // Pop-out windows follow their surfaces: a chat gone or a surface removed takes its window with it; a
  // moved surface redraws.
  _syncPopouts() {
    for (const [id, entry] of this._popouts) {
      const alive =
        this.window.chats.includes(entry.chat) &&
        entry.chat.storedSurfaces.some((one) => one.id === id);
      if (!alive) {
        this._popouts.delete(id);
        entry.window.destroy();
        continue;
      }
      const popout = entry.chat.popouts.find((one) => one.id === id);
      if (popout && popout.surface !== entry.surface) {
        entry.surface = popout.surface;
        entry.window.redraw(popout);
      }
    }
  }

  // Every pop-out window goes with the pane; the chats' records are untouched
  //, a restart brings the surfaces back as tabs whatever the windows showed.
  _closePopouts() {
    for (const entry of this._popouts.values()) {
      entry.window.destroy();
    }
    this._popouts.clear();
  }
}
