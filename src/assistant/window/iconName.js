/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// A glyph this process does not draw is asked for from the session's icon theme
// (a name ladder, the miss named in the journal), never guessed.

import Gdk from "gi://Gdk?version=4.0";
import Gtk from "gi://Gtk?version=4.0";

const LOG_PREFIX = "dot-window:";

// The clock's question, drawn in two places, the ladder is shared so the
// sidebar's pinned row and the header's button cannot mean different things.
export const SCHEDULED_ICONS = [
  "preferences-system-time-symbolic",
  "alarm-symbolic",
  "clock-symbolic",
];

export class IconName {
  // One answer per ladder: a sidebar rebuild asks for the same glyph once per
  // row, and a miss has to warn once rather than per row too.
  static _ladders = new Map();

  // The first name the theme has, or the first, the widget still draws and the
  // journal names the miss (`what` is the widget, said the way the journal reads).
  static pick(names, what) {
    const key = names.join(",");
    const known = IconName._ladders.get(key);
    if (known) {
      return known;
    }
    const display = Gdk.Display.get_default();
    const theme = display ? Gtk.IconTheme.get_for_display(display) : null;
    for (const name of names) {
      if (theme && theme.has_icon(name)) {
        IconName._ladders.set(key, name);
        return name;
      }
    }
    console.warn(
      LOG_PREFIX,
      `none of ${names.join(", ")} is in this session's icon theme` +
        `, ${what} draws an empty button`,
    );
    IconName._ladders.set(key, names[0]);
    return names[0];
  }
}
