/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Drop-down mode: the strip is hidden by the panel button/hotkey or Escape, not
// closed; the extension positions it.

import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";

import { WindowControls } from "./controls.js";

const LOG_PREFIX = "dot-window:";

export class DropdownMode {
  // { window, split, sidebarBar, header }, config and service are read off the
  // window as it stands, since applyConfig replaces the config object.
  constructor({ window, split, sidebarBar, header }) {
    this._window = window;
    this._split = split;
    this._sidebarBar = sidebarBar;
    this._header = header;
    this._toggleSide = null;

    // The toggle flips the mode live and reports over `dropdown`, never a
    // gsettings write, a settings change restarts the extension.
    this._icon = new Gtk.Image({
      icon_name: "go-top-symbolic",
      pixel_size: 14,
    });
    this._toggle = new Gtk.ToggleButton({
      active: Boolean(window.config.dropdown),
      tooltip_text: "Drop-down mode",
    });
    this._toggle.set_child(this._icon);
    // Centered, not stretched: the bar's box would make the disc an oval, GTK
    // centers the title buttons themselves for the same reason.
    this._toggle.set_valign(Gtk.Align.CENTER);
    this._toggle.add_css_class("dropdown-toggle");
    this._toggle.connect("toggled", () => {
      const active = this._toggle.get_active();
      if (Boolean(this._window.config.dropdown) === active) {
        return;
      }
      // Asking, not deciding: the preference is the extension's, a press is an
      // override for this session, reported over `dropdown`.
      this._window.config.dropdown = active;
      this.apply();
    });
    // Where it is packed follows the window controls, wherever those end up,
    // see place().
  }

  // Drop-down mode: the strip is hidden by the panel button/hotkey or Escape,
  // and positioned by the extension.
  apply() {
    // Docking needs a host: a strip with its buttons hidden and nothing to hide
    // it is a trap, so standalone gets neither mode nor toggle.
    const hosted = Boolean(this._window.application.service?.hosted);
    const dropdown = hosted && Boolean(this._window.config.dropdown);
    // Note only when something asked for the mode, at build time a hosted app
    // is not yet told it is hosted, and quiet starts stay quiet.
    if (!hosted && this._window.config.dropdown) {
      console.info(
        LOG_PREFIX,
        "no extension is hosting this app: no dock, no drop-down toggle, " +
          "keeping this window's buttons",
      );
    }
    this._toggle.set_visible(hosted);
    // Two header bars, each drawing its own controls, Adw.HeaderBar has no
    // single show-title-buttons, so each end is switched separately.
    this._header.set_show_start_title_buttons(!dropdown);
    this._header.set_show_end_title_buttons(!dropdown);
    this._sidebarBar.set_show_start_title_buttons(!dropdown);
    this._sidebarBar.set_show_end_title_buttons(!dropdown);
    // The css class the stylesheet keys the strip's look off (square top
    // corners, see styles/window.css).
    if (dropdown) {
      this._window.add_css_class("dropdown");
    } else {
      this._window.remove_css_class("dropdown");
    }
    // Report onto the contract before anything cosmetic, so a hiccup cannot
    // leave the shell with the old mode.
    if (hosted) {
      this._window.application.service.dropdown = dropdown;
    }
    // Re-place here: coming back to window mode is when the buttons beside
    // the toggle reappear.
    this.place();
    // Keep the toggle in step with the authoritative config, a prefs-driven
    // applyConfig changes the mode without a press, and point the arrow.
    if (this._toggle.get_active() !== dropdown) {
      this._toggle.set_active(dropdown);
    }
    // The icon node, not the button: setting it on the button rebuilds the image
    // child, and the 14px pixel size goes with it.
    this._icon.set_from_icon_name(
      dropdown ? "go-down-symbolic" : "go-top-symbolic",
    );
  }

  // Move the toggle to the header that draws the controls and the side they sit
  // on, re-checked every time.
  place() {
    // The sidebar's header is asked first, but only while the sidebar is shown,
    // a hidden bar still draws controls into a pane that isn't there.
    let target = this._sidebarBar;
    let controls = this._split.show_sidebar
      ? WindowControls.drawnControls(target)
      : null;
    if (!controls) {
      target = this._header;
      controls = WindowControls.drawnControls(target);
    }
    // The nearest header-bar ancestor, not the direct parent: a packed child
    // lives in the bar's internal box, which has to let go of it first.
    const host = this._toggle.get_ancestor(Adw.HeaderBar);
    // No controls to follow (docked: the switches removed them), compute the
    // answer libadwaita would have, from the layout and the split state.
    if (!controls) {
      target = WindowControls.controlsInSidebar(this._split)
        ? this._sidebarBar
        : this._header;
    }
    // The side the controls widget is on when it is there, else the half of
    // gtk-decoration-layout that holds close.
    const onStart = controls
      ? controls.side === Gtk.PackType.START
      : WindowControls.closeOnStart();
    const side = onStart ? "start" : "end";
    // Already beside the controls? They are first on the start side and last on
    // the end, the neighbour reads the other way round.
    const beside =
      controls &&
      (onStart
        ? this._toggle.get_prev_sibling() === controls
        : this._toggle.get_next_sibling() === controls);
    const atEdge =
      !controls &&
      (onStart
        ? !this._toggle.get_prev_sibling()
        : !this._toggle.get_next_sibling());
    // Where it is going, for the log: answers a "wrong place" report from the
    // debug output rather than another round of guessing.
    const where =
      `${side} of the ${target === this._sidebarBar ? "sidebar" : "chat"} header` +
      (controls ? "" : " (no window buttons drawn)");
    if (host === target && this._toggleSide === side && (beside || atEdge)) {
      console.debug(LOG_PREFIX, `drop-down toggle: stays at ${where}`);
      return;
    }
    this._toggleSide = side;
    this._toggle.get_parent()?.remove(this._toggle);
    // `pack_*()` always lands last, so the toggle goes into the controls' own
    // box with `insert_child_after`.
    const box = controls?.get_parent();
    if (box) {
      box.insert_child_after(
        this._toggle,
        onStart ? controls : controls.get_prev_sibling(),
      );
    } else {
      // Nothing to sit beside (docked): take the outer edge of the box, which
      // `pack_*` alone cannot hand a child.
      if (onStart) {
        target.pack_start(this._toggle);
      } else {
        target.pack_end(this._toggle);
      }
      const edge = this._toggle.get_parent();
      edge.remove(this._toggle);
      if (onStart) {
        edge.prepend(this._toggle);
      } else {
        edge.append(this._toggle);
      }
    }
    // Which header and side it landed on, and whether that was beside real
    // buttons or the fallback slot.
    console.debug(LOG_PREFIX, `drop-down toggle: ${where}`);
  }

  // The button placement is an xsetting the shell writes live; GtkSettings
  // outlives the window, so the watch is dropped when the window goes.
  watchDecorationLayout() {
    const gtkSettings = Gtk.Settings.get_default();
    if (!gtkSettings) {
      return;
    }
    const layoutWatch = gtkSettings.connect(
      "notify::gtk-decoration-layout",
      () => this.place(),
    );
    this._window.connect("destroy", () => layoutWatch.disconnect());
  }
}
