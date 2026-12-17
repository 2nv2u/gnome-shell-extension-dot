/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Where the header bar draws the window controls, read from the widgets when
// they are there, computed from libadwaita's rule when not.

import Gtk from "gi://Gtk?version=4.0";

export class WindowControls {
  // The controls a header bar is drawing, preferring the set holding **close**,
  // the window's corner, so a both-sided layout still has one answer; null if none.
  static drawnControls(bar) {
    if (!bar) {
      return null;
    }
    const found = [];
    const stack = [bar];
    while (stack.length) {
      const w = stack.pop();
      for (let c = w.get_first_child(); c; c = c.get_next_sibling()) {
        if (!(c instanceof Gtk.WindowControls)) {
          stack.push(c);
        } else if (!c.empty) {
          found.push(c);
        }
      }
    }
    return (
      found.find((c) => WindowControls.hasCloseButton(c)) || found[0] || null
    );
  }

  // The title buttons are direct children of the controls, and the close one
  // carries the `close` class (gtkwindowcontrols.c:405).
  static hasCloseButton(controls) {
    for (let b = controls.get_first_child(); b; b = b.get_next_sibling()) {
      if (b.get_css_classes().includes("close")) {
        return true;
      }
    }
    return false;
  }

  // Which header draws the close button, from libadwaita's own rule: only the
  // start side moves, and it moves with show-sidebar.
  static controlsInSidebar(split) {
    return WindowControls.closeOnStart() && split.show_sidebar;
  }

  // Which end close is on, from the same gtk-decoration-layout string, the
  // answer when no widget is there to read; no override means right, "end".
  static closeOnStart() {
    const settings = Gtk.Settings.get_default();
    // Read it as a JS property, current GJS has no get_property()
    // override, and the introspected one wants a GValue.
    const layout = settings ? settings.gtkDecorationLayout : null;
    if (!layout) {
      return false;
    }
    const parts = layout.split(":");
    const left = parts[0] || "";
    const right = parts[1] || "";
    // The close button decides, not "any button": the toggle belongs
    // with close, the one in the window's corner.
    if (left.includes("close") || right.includes("close")) {
      return left.includes("close");
    }
    // A layout with no close button at all: whichever end carries the rest.
    const others = ["minimize", "maximize"];
    return (
      others.some((b) => left.includes(b)) &&
      !others.some((b) => right.includes(b))
    );
  }
}
