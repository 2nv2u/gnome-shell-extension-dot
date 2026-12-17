/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The verdict control, one look over two surfaces: the status popover's tool rows for
// this chat's answers, the Tools page's rows for the all-chats policy.

import Gtk from "gi://Gtk?version=4.0";

// The three answers, the vocabulary the gate's dialog and both maps speak:
// asking is the absence of a decision, never a fourth state.
const VERDICTS = ["ask", "allow", "deny"];

// The words for a caller that names none, the scope is the surface's to say.
const LABELS = ["Ask", "Allow", "Deny"];

export class VerdictButtons {
  // Builds the set: `current` selected, `onPick` on a press that moved it, `pinned` shows
  // a verdict decided elsewhere without changing it; `labels`/`tips` name the scope.
  static build({
    current = "ask",
    onPick = null,
    pinned = false,
    labels = null,
    tips = null,
  }) {
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      valign: Gtk.Align.CENTER,
    });
    box.add_css_class("linked");
    box.add_css_class("verdict");
    // A press on the selected answer is no decision, it snaps back: `settling` keeps the
    // snap from reading as a second press, and `selected` moves with the press.
    let settling = false;
    let selected = current;
    VERDICTS.forEach((verdict, i) => {
      const button = new Gtk.ToggleButton({ label: (labels || LABELS)[i] });
      button.set_active(verdict === selected);
      button.set_sensitive(!pinned);
      if (verdict === "allow") {
        button.add_css_class("suggested-action");
      } else if (verdict === "deny") {
        button.add_css_class("destructive-action");
      }
      if (tips) {
        button.set_tooltip_text(tips[i]);
      }
      button.connect("toggled", () => {
        if (settling) {
          return;
        }
        if (!button.get_active()) {
          if (verdict === selected) {
            settling = true;
            button.set_active(true);
            settling = false;
          }
          return;
        }
        settling = true;
        for (const sibling of box) {
          if (sibling !== button) {
            sibling.set_active(false);
          }
        }
        settling = false;
        selected = verdict;
        if (onPick) {
          onPick(verdict);
        }
      });
      box.append(button);
    });
    return box;
  }
}
