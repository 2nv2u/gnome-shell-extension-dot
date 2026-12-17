/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat's copy of a capture: the 160x90 JPEG the history keeps, a visual reference,
// the model's pixels never reach disk and the copy is never sent back (ChatMessage.json).

import Gtk from "gi://Gtk?version=4.0";
import Gdk from "gi://Gdk?version=4.0";

import { ToolImage } from "../../tool/image.js";

const LOG_PREFIX = "dot-window:";

// Enlarged 2x nearest neighbour, the stored pixels show as blocks and nothing is
// invented between them.
const DISPLAY_SCALE = 2;

export class ChatThumb {
  // Null when it cannot be drawn, the caller shows the capture's text alone. What
  // the caller appends is the box, not the picture: the clip lives there.
  static widget(thumb, halign = Gtk.Align.START) {
    if (!thumb || !thumb.data) {
      return null;
    }
    const pixbuf = ToolImage.decode(thumb.data);
    if (!pixbuf) {
      console.warn(
        LOG_PREFIX,
        "a chat thumbnail could not be decoded, showing the capture's text alone",
      );
      return null;
    }
    // Enlarged here in the pixbuf, nearest neighbour: the texture arrives at
    // drawn size and the picture resamples nothing (ToolImage.enlarge).
    const shown = ToolImage.enlarge(pixbuf, DISPLAY_SCALE) || pixbuf;
    // No alignment on the picture: the box below gives it its own requisition,
    // and that is the size the clip rounds.
    const picture = new Gtk.Picture({
      can_shrink: true,
      keep_aspect_ratio: true,
    });
    picture.set_paintable(Gdk.Texture.new_for_pixbuf(shown));
    // Asked in the widget's own size, not a fixed stylesheet box: the copy
    // is fitted to the thumbnail box, never stretched to it.
    picture.set_size_request(shown.get_width(), shown.get_height());
    // The size in the accessible name: the picture marks that a capture
    // happened here, and the text beside it already says what it was of.
    picture.set_alternative_text(
      `screenshot ${thumb.width || pixbuf.get_width()}x${thumb.height || pixbuf.get_height()}`,
    );
    // The clipping box carries `.chat-thumb`, the radius lives here, never on the picture.
    // A Gtk.Fixed, not a GtkBox: a box hands the pane's width down.
    const box = new Gtk.Fixed({ halign: halign });
    box.set_overflow(Gtk.Overflow.HIDDEN);
    box.add_css_class("chat-thumb");
    box.put(picture, 0, 0);
    // A line here answers "the picture went away", none means the message arrived
    // with no copy; both sizes, because stored and drawn are no longer one number.
    console.debug(
      LOG_PREFIX,
      `drawing the capture's copy: ${pixbuf.get_width()}x${pixbuf.get_height()}` +
        ` ${thumb.mime || "?"} enlarged to ${shown.get_width()}x${shown.get_height()}`,
    );
    return box;
  }
}
