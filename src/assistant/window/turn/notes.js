/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// One row per turn between the user's message and the answer: the thinking line,
// one circle per tool call, and the turn's record under them.

import Gtk from "gi://Gtk?version=4.0";

import { I18n } from "../../i18n.js";
import { ToolFormat } from "../toolFormat.js";
import { IconName } from "../iconName.js";
import { TurnCalls, CALL_GLYPH } from "./calls.js";

// The key of the reasoning page in a turn's note row (a tool call's own key is
// its call id).
const THOUGHT = "thought";

// The thought line's front is a disclosure arrow, never swapped out, the spinner carries
// the running turn; exported so the visual's caption disclosure rides the same pair.
export const PAN_CLOSED = "pan-end-symbolic";
export const PAN_OPEN = "pan-down-symbolic";

// The thought line's wording, before and after the turn.
const THINKING_LABEL = "Thinking…";
const THOUGHT_LABEL = "Thought";

// The slot the platform spinner sits in: fixed so showing and hiding it never
// moves the wording beside it.
const SPINNER_SLOT = 16;

// The press disc's glyph, asked of the theme and never guessed (window/iconName.js): a
// pointer where the theme has one, the mouse otherwise.
const PRESS_ICONS = ["pointer-symbolic", "input-mouse-symbolic"];

// The head's gaps: `#flow` packs against these, not box properties, a CSS margin
// here is invisible to `measure` and buys the sideways bar back.
const HEAD_GAP = 8;
const CIRCLE_GAP = 4;

// The row's inset, the bubble card's own so the circles line up under the words: a
// **widget** margin, a CSS one hides from `measure`.
const NOTE_MARGIN = 12;

export class TurnNotes {
  constructor(active, icons = () => ({})) {
    this.opened = null; // which page is showing (THOUGHT or a callId)
    this.toggling = false;
    // The user's icon map, read on every glyph ask rather than captured: a re-pushed
    // config does not rebuild the stream.
    this.icons = icons;
    this.thought = []; // the reasoning page's widgets, in the turn's order
    this.reasoned = 0; // how many of them are reasoning text
    this.buttons = new Map(); // key → the toggles that open that page
    this.pages = new Map(); // key → the widgets revealed underneath
    // The turn's call circles, their own file: the row holds one, the four
    // verbs stay its names, the accordion rides back.
    this.calls = new TurnCalls(this, {
      open: (key) => this.#open(key),
    });
    // The circles, in order, and the split last written (`packed`): the discs never
    // leave the row, and an unchanged split re-packs to nothing.
    this.discs = [];
    this.lines = [];
    this.packed = "";

    // The arrow never swaps out, the spinner carries the turn, and turns when
    // the reasoning underneath opens.
    this.arrow = new Gtk.Image();
    this.arrow.set_from_icon_name(PAN_CLOSED);
    this.arrow.set_pixel_size(14);
    this.spinner = new Gtk.Spinner({
      halign: Gtk.Align.CENTER,
      valign: Gtk.Align.CENTER,
    });
    const spinnerSlot = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      width_request: SPINNER_SLOT,
      height_request: SPINNER_SLOT,
      valign: Gtk.Align.CENTER,
    });
    spinnerSlot.append(this.spinner);
    this.label = new Gtk.Label({ label: I18n._(THOUGHT_LABEL), xalign: 0 });
    // "Thinking…" is longer than "Thought": reserve the wider one so the
    // circles behind the line never move.
    this.label.set_width_chars(THINKING_LABEL.length);
    const front = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
    });
    front.append(this.arrow);
    front.append(spinnerSlot);
    front.append(this.label);
    // Centered against the head, which is as tall as the circle lines: a filled
    // label would sit at the top of that and float above the first line of discs.
    this.title = new Gtk.ToggleButton({
      halign: Gtk.Align.START,
      valign: Gtk.Align.CENTER,
    });
    this.title.add_css_class("flat");
    this.title.add_css_class("chat-notes-title");
    this.title.set_child(front);
    this.title.connect("toggled", () => this.#open(THOUGHT));

    this.head = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: HEAD_GAP,
      halign: Gtk.Align.START,
    });
    this.head.add_css_class("chat-notes-head");
    this.head.append(this.title);
    // A live row starts as "Thinking…"; a rebuilt one starts quiet, its thought line
    // showing only once there is reasoning to open.
    this.setActive(active);

    // The circles wrap onto extra lines rather than carry a bar; no widget in the
    // stack wraps a row, so `#flow` packs one box per line itself.
    this.circles = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: CIRCLE_GAP,
    });
    this.circles.add_css_class("chat-notes-calls");
    this.head.append(this.circles);

    // One box for the turn in the order it happened; shown only while a page is open.
    this.body = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 4,
      visible: false,
    });
    this.body.add_css_class("chat-notes-body");

    this.row = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 4,
      margin_top: NOTE_MARGIN,
      margin_start: NOTE_MARGIN,
      margin_end: NOTE_MARGIN,
    });
    this.row.append(this.head);
    this.row.append(this.body);

    // The thought line takes room off the first line only while drawn, so its visibility
    // re-packs; connected after the row exists, or #flow would measure no row yet.
    this.title.connect("notify::visible", () => this.#flow());
  }

  // The spinner and wording follow the turn; the line shows only when the model has
  // reasoned or a turn is still running.
  setActive(active) {
    this.spinner.set_spinning(active);
    this.spinner.set_visible(active);
    this.label.set_label(active ? I18n._(THINKING_LABEL) : I18n._(THOUGHT_LABEL));
    this.title.set_visible(active || this.reasoned > 0);
  }

  // GTK 4.24 pauses a spinner's paintable when the window hides and never resumes
  // it on the way back; a fresh spinner maps playing, so rebuild the live one.
  resumeSpinners() {
    if (this.spinner.get_spinning()) {
      const slot = this.spinner.get_parent();
      slot.remove(this.spinner);
      this.spinner = new Gtk.Spinner({
        halign: Gtk.Align.CENTER,
        valign: Gtk.Align.CENTER,
        spinning: true,
      });
      slot.append(this.spinner);
    }
    this.calls.resumeSpinners();
  }

  // A round's reasoning is appended to the turn's record: the next round amends
  // it, it never replaces what the previous one wrote.
  addReasoning(label) {
    label.add_css_class("chat-note-text");
    label.set_visible(this.opened === THOUGHT);
    this.thought.push(label);
    this.reasoned += 1;
    this.body.append(label);
    this.pages.set(THOUGHT, this.thought);
    this.buttons.set(THOUGHT, [this.title]);
    this.title.set_visible(true);
  }

  // The turn's call circles are their own file, the four verbs stay the row's
  // names: every caller keeps one row, the circles live in calls.js.
  addCall(callId, name, args, source = null, listed = false, joinKey = null) {
    return this.calls.addCall(callId, name, args, source, listed, joinKey);
  }

  nameOf(callId) {
    return this.calls.nameOf(callId);
  }

  // Calls still spinning at the turn's end have nothing coming: settle them the way
  // a rebuilt row does, or the loader spins in a finished turn.
  settleUnfinished(result) {
    return this.calls.settleUnfinished(result);
  }

  finishCall(callId, name, success, result, thumb = null) {
    return this.calls.finishCall(callId, name, success, result, thumb);
  }

  // A press is the turn's entry, not a call: a disc, no spinner or
  // result, the act already happened. One per row; the wire carries it as the user message.
  addPress(press, text) {
    const name = String((press && press.name) || I18n._("an action"));
    const label = String((press && press.label) || "");
    const words = label
      ? I18n._('Pressed "{name}" in "{label}"', "{name}", name, "{label}", label)
      : I18n._('Pressed "{name}"', "{name}", name);
    const key = "press";
    const glyph = IconName.pick(PRESS_ICONS, "a press");

    const button = new Gtk.ToggleButton();
    button.add_css_class("chat-dot");
    const icon = new Gtk.Image();
    icon.set_from_icon_name(glyph);
    icon.set_pixel_size(CALL_GLYPH);
    button.set_child(icon);
    button.set_tooltip_text(words);
    button.connect("toggled", () => this.#open(key));

    // The marker writes the same words beside the glyph, the way a call's does.
    const marker = new Gtk.ToggleButton({ halign: Gtk.Align.START });
    marker.add_css_class("flat");
    marker.add_css_class("chat-note-marker");
    const markInner = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
    });
    const mark = new Gtk.Image();
    mark.set_from_icon_name(glyph);
    mark.set_pixel_size(CALL_GLYPH);
    markInner.append(mark);
    const markName = new Gtk.Label({ xalign: 0 });
    markName.add_css_class("chat-note-marker-name");
    markName.set_text(words);
    markInner.append(markName);
    marker.set_child(markInner);
    marker.connect("toggled", () => this.#open(key));

    const page = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 4,
      visible: false,
    });
    page.add_css_class("chat-note-tool");
    const heading = new Gtk.Label({ xalign: 0 });
    heading.add_css_class("chat-note-tool-name");
    heading.set_text(words);
    page.append(heading);
    // The press's own words under it, the context the surface resolved at the
    // press, what the model was told with.
    const body = String(text || "");
    if (body) {
      page.append(ToolFormat.text(body));
    }

    this._registerCircle(key, button, marker, page);
  }

  // A circle joins the row: its disc to the flow, its marker and page to the reasoning's
  // record, the marker shown only while that record is open.
  _registerCircle(key, button, marker, page) {
    this.buttons.set(key, [button, marker]);
    this.pages.set(key, [page]);
    this.discs.push(button);
    this.#flow();
    marker.set_visible(this.opened === THOUGHT);
    this.thought.push(marker);
    this.body.append(marker);
    this.body.append(page);
    this.pages.set(THOUGHT, this.thought);
  }

  // The pane's width moved since the last pack; the stream owns the beat, asking
  // once the layout the change causes has happened (stream/stream.js).
  reflow() {
    this.#flow();
  }

  // The circles split across lines by measured width, never the stylesheet's: the
  // first line shares the row with the thought line.
  #flow() {
    // Never allocated: pack against the stream's width less the row's own margins,
    // so the upfront pack and the reflow's agree.
    let width = this.row.get_width();
    if (width <= 1) {
      const parent = this.row.get_parent();
      width =
        parent !== null
          ? parent.get_width() -
            this.row.get_margin_start() -
            this.row.get_margin_end()
          : 0;
    }
    // The thought line only takes room off the first line while it is drawn: a
    // turn with no reasoning to open has the row's whole width for its circles.
    const title = this.title.get_visible()
      ? this.title.measure(Gtk.Orientation.HORIZONTAL, -1)[1] + HEAD_GAP
      : 0;
    const widths = this.discs.map(
      (disc) => disc.measure(Gtk.Orientation.HORIZONTAL, -1)[1],
    );
    const lines = TurnNotes.pack(
      widths,
      width > 1 ? width - title : Infinity,
      width > 1 ? width : Infinity,
    );
    const signature = lines.map((line) => line.length).join(",");
    if (signature === this.packed) {
      return;
    }
    this.packed = signature;
    while (this.lines.length < lines.length) {
      const line = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: CIRCLE_GAP,
      });
      this.lines.push(line);
      this.circles.append(line);
    }
    while (this.lines.length > lines.length) {
      this.circles.remove(this.lines.pop());
    }
    // The discs never leave the row, state rides the widget, and `Gtk.Box` has no
    // `remove_all`, so each line is emptied child by child.
    this.lines.forEach((line, index) => {
      let child = line.get_first_child();
      while (child !== null) {
        const next = child.get_next_sibling();
        line.remove(child);
        child = next;
      }
      for (const disc of lines[index]) {
        line.append(this.discs[disc]);
      }
    });
  }

  // The packing rule, standalone so it probes as one: a width joins its line while
  // it fits, and an empty line takes a circle whatever its width.
  static pack(widths, firstRoom, room) {
    const lines = [];
    let used = 0;
    for (let index = 0; index < widths.length; index++) {
      // Which line is being filled decides the room, not which circle: the first
      // line shares the row with the thought line even after it has taken one.
      const limit = lines.length <= 1 ? firstRoom : room;
      if (used === 0 || used + CIRCLE_GAP + widths[index] > limit) {
        lines.push([]);
        used = 0;
      } else {
        used += CIRCLE_GAP;
      }
      lines[lines.length - 1].push(index);
      used += widths[index];
    }
    return lines;
  }

  // A turn that reasoned or called something leaves its record behind; one that
  // did neither leaves an empty row, which goes away.
  prune() {
    if (this.pages.size === 0 && this.row.get_parent() !== null) {
      this.row.get_parent().remove(this.row);
    }
  }

  // Accordion: one page open at a time; a call has two toggles, the circle and
  // its marker in the reasoning.
  #open(key) {
    if (this.toggling) {
      return;
    }
    this.toggling = true;
    if (!this.pages.has(key)) {
      // Nothing to reveal yet, the turn has not reasoned, so undo the click.
      for (const toggle of this.buttons.get(key) || []) {
        toggle.set_active(false);
      }
      this.toggling = false;
      return;
    }
    const show = this.opened !== key;
    for (const [name, toggles] of this.buttons) {
      for (const toggle of toggles) {
        toggle.set_active(show && name === key);
      }
    }
    for (const [name, widgets] of this.pages) {
      for (const widget of widgets) {
        widget.set_visible(show && name === key);
      }
    }
    this.opened = show ? key : null;
    this.body.set_visible(this.opened !== null);
    // The arrow is the disclosure: down while the reasoning is open, sideways
    // the rest of the time.
    this.arrow.set_from_icon_name(
      this.opened === THOUGHT ? PAN_OPEN : PAN_CLOSED,
    );
    this.toggling = false;
  }
}
