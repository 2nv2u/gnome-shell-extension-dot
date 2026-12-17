/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The turn's tool-call circles: one per call keyed by call id, a `list` call's circle
// waiting for its first follower, a surface's redraw joining the one it opened.

import Gtk from "gi://Gtk?version=4.0";

import { I18n } from "../../i18n.js";
import { ToolFormat } from "../toolFormat.js";
import { ChatThumb } from "../chat/thumb.js";

// The glyph a call draws, circle and marker alike: 14px, the discs line the two families
// up. Exported so the row's press record rides the same pair (notes.js).
export const CALL_GLYPH = 14;

export class TurnCalls {
  // The accordion the row gives back, a callback rather than a call into it.
  #open;

  // The turn's row: the maps and widgets the circles register in.
  constructor(notes, { open }) {
    this.notes = notes;
    this.#open = open;
    // Keyed by source, not call id: a `list` call's circle waits for the first call
    // that follows it (see addCall).
    this.pending = new Map();
    // callId → { call, name, heading, listed, done }
    this.calls = new Map();
  }

  // `listed` marks the source's `list` call, shared circle; `joinKey` names
  // the circle a surface's later call joins; else `list` waits.
  addCall(callId, name, args, source = null, listed = false, joinKey = null) {
    // `joinKey` names a circle outright; else a `list` circle waits
    // for the first follower. No source means no circle to join, `null` is not `undefined` below.
    let waiting;
    if (joinKey !== null) {
      waiting = (this.calls.get(joinKey) || {}).call;
    } else if (source !== null) {
      waiting = this.pending.get(source);
    }
    let call;
    let key = callId;
    if (waiting === undefined) {
      call = this.#openCall(key, name);
    } else {
      call = waiting;
      key = call.key;
      this.#joinCall(call, name, listed);
    }
    // The list circle waits for one call only; a second `list` for the same source
    // joins the circle already waiting.
    if (listed) {
      this.pending.set(source, call);
    } else {
      this.pending.delete(source);
    }

    // The page's block: heading then arguments; finishCall appends the result. A
    // list call writes none, its answer is the source's definitions.
    let heading = null;
    if (!listed) {
      heading = new Gtk.Label({ xalign: 0 });
      heading.add_css_class("chat-note-tool-name");
      heading.set_markup(ToolFormat.tooltip(name));
      call.page.append(heading);
      const argsText = ToolFormat.pretty(args || {});
      if (argsText) {
        call.page.append(ToolFormat.text(argsText));
      }
    }
    // Keep the **prefixed** name: labels and tooltip derive from it, and a rebuilt
    // result carries none.
    this.calls.set(callId, { call, name, heading, listed, done: false });
  }

  // The glyph for a name, read through the row's icon map: their row for
  // this tool, else this file's table, else their row for its source.
  #icon(name) {
    return ToolFormat.icon(name, this.notes.icons());
  }

  // A call's circle, its marker line and the page both open; a `list` call's circle
  // carries the source's name and icon until a call lands on it.
  #openCall(key, name) {
    const spinner = new Gtk.Spinner({ spinning: true });
    const icon = new Gtk.Image();
    icon.set_from_icon_name(this.#icon(name));
    icon.set_pixel_size(CALL_GLYPH);
    icon.set_visible(false);
    const inner = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      halign: Gtk.Align.CENTER,
      valign: Gtk.Align.CENTER,
    });
    inner.append(spinner);
    inner.append(icon);

    const button = new Gtk.ToggleButton();
    button.add_css_class("chat-dot");
    button.set_child(inner);
    button.set_tooltip_markup(ToolFormat.tooltip(name));
    button.connect("toggled", () => this.#open(key));

    // The marker is clickable and opens the same page as the circle.
    const marker = new Gtk.ToggleButton({ halign: Gtk.Align.START });
    marker.add_css_class("flat");
    marker.add_css_class("chat-note-marker");
    const markInner = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
    });
    const mark = new Gtk.Image();
    mark.set_from_icon_name(this.#icon(name));
    mark.set_pixel_size(CALL_GLYPH);
    markInner.append(mark);
    const markName = new Gtk.Label({ xalign: 0 });
    markName.add_css_class("chat-note-marker-name");
    // The same read as the tooltip: the service greyed in front of the tool's
    // own name, so the reasoning line says who offered the call, not just what.
    markName.set_markup(ToolFormat.tooltip(name));
    markInner.append(markName);
    marker.set_child(markInner);
    // No tooltip: the marker already writes the name beside its icon.
    marker.connect("toggled", () => this.#open(key));

    const page = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 4,
      visible: false,
    });
    page.add_css_class("chat-note-tool");

    const call = {
      key,
      name,
      spinner,
      icon,
      mark,
      markName,
      button,
      page,
      // Still only a lookup (opened by a `list` call, not yet taken over): what
      // finishCall's "nothing was used" line tests.
      lookup: true,
      // The line saying that, while it is drawn. Display-only: nothing like it
      // goes into the chat's history, and the call that lands takes it away.
      unused: null,
    };
    this.notes._registerCircle(key, button, marker, page);
    return call;
  }

  // The landing call takes the circle's identity over and retires the "none was
  // used" line; `listed` keeps a second lookup a lookup.
  #joinCall(call, name, listed = false) {
    call.name = name;
    call.spinner.set_spinning(true);
    call.spinner.set_visible(true);
    call.icon.set_visible(false);
    const icon = this.#icon(name);
    call.mark.set_from_icon_name(icon);
    const label = ToolFormat.tooltip(name);
    call.markName.set_markup(label);
    call.button.set_tooltip_markup(label);
    for (const toggle of this.notes.buttons.get(call.key) || []) {
      toggle.remove_css_class("ok");
      toggle.remove_css_class("fail");
    }
    if (listed) {
      return;
    }
    call.lookup = false;
    this.#dropUnused(call);
  }

  // Takes back the "nothing was used" line: it is drawn before the landing call
  // arrives, so removing it is a rule the join keeps, not a draw-time guard.
  #dropUnused(call) {
    if (call.unused !== null) {
      call.page.remove(call.unused);
      call.unused = null;
    }
  }

  nameOf(callId) {
    const entry = this.calls.get(callId);
    return entry ? entry.name : "";
  }

  // A hidden window pauses these spinners too; the window coming up rebuilds the
  // ones still running.
  resumeSpinners() {
    for (const entry of this.calls.values()) {
      if (entry.done || !entry.call.spinner.get_spinning()) {
        continue;
      }
      const call = entry.call;
      const inner = call.spinner.get_parent();
      inner.remove(call.spinner);
      call.spinner = new Gtk.Spinner({ spinning: true });
      inner.insert_child_before(call.spinner, call.icon);
    }
  }

  // Calls still spinning at the turn's end have nothing coming: settle them the way
  // a rebuilt row does, or the loader spins in a finished turn.
  settleUnfinished(result) {
    for (const [callId, entry] of this.calls) {
      if (!entry.done) {
        this.finishCall(callId, entry.name, false, result);
      }
    }
  }

  finishCall(callId, name, success, result, thumb = null) {
    const entry = this.calls.get(callId);
    // A call is finished once: a late event landing on a settled call would append
    // the result twice.
    if (entry === undefined || entry.done) {
      return;
    }
    entry.done = true;
    const call = entry.call;
    const full = name || entry.name;
    entry.name = full;
    call.name = full;
    call.spinner.set_spinning(false);
    call.spinner.set_visible(false);
    call.icon.set_visible(true);
    // The name may arrive only with the result; a `list` call takes none, and a
    // rebuilt chat re-writes here what `#joinCall` did in the live turn.
    if (!entry.listed) {
      const icon = this.#icon(full);
      call.icon.set_from_icon_name(icon);
      call.mark.set_from_icon_name(icon);
      const label = ToolFormat.tooltip(full);
      call.markName.set_markup(label);
      call.button.set_tooltip_markup(label);
      if (entry.heading !== null) {
        entry.heading.set_markup(label);
      }
    }

    // Both toggles carry the ok/fail tint; only the head circle gets the
    // tooltip (the marker writes the name itself).
    for (const toggle of this.notes.buttons.get(call.key) || []) {
      toggle.add_css_class(success ? "ok" : "fail");
    }
    // A list call's answer stays out of the page, the circle says the turn looked;
    // a failed one is the exception, or a red circle opens onto nothing.
    const resultText = ToolFormat.pretty(result).slice(0, 2000);
    if (resultText && !(entry.listed && success)) {
      call.page.append(ToolFormat.text(resultText));
    }
    // A list call nothing followed says so in the page, the widget's line, never
    // the history's, and the call that lands takes it back out.
    if (entry.listed && success && call.lookup && call.unused === null) {
      const unused = new Gtk.Label({ xalign: 0, useMarkup: true });
      unused.add_css_class("chat-note-tool-name");
      unused.set_markup(
        ToolFormat.note(
          entry.name,
          I18n._("its tools were looked up, and none was used"),
        ),
      );
      call.page.append(unused);
      call.unused = unused;
    }
    // The capture the model saw, under what it said: the chat's copy, not the full one.
    const picture = ChatThumb.widget(thumb);
    if (picture) {
      call.page.append(picture);
    }
  }
}
