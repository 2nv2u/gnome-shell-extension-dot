/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The gate's three steps: the scope vocabulary and the sliding pager, each arrow naming
// the scope it moves to; PermissionGate builds its dialog from the pager's pages and nav.

import Gtk from "gi://Gtk?version=4.0";

import { I18n } from "../i18n.js";
import { QuestionForm } from "./question.js";

// The three steps, least committal first: the scope belongs **on the button**, or it
// gets pressed by accident; the arrow carries the page's word, a msgid, measured in the English.
export const SCOPES = [
  {
    title: "This call",
    note: "The next call asks again.",
    allow: "allow_once",
    deny: "deny_once",
    allowLabel: "Allow once",
    denyLabel: "Deny once",
  },
  {
    title: "This chat",
    note: "Only this conversation, a new chat asks again.",
    allow: "allow_chat",
    deny: "deny_chat",
    allowLabel: "Allow for this chat",
    denyLabel: "Deny for this chat",
  },
  {
    title: "Every chat",
    note: "Every conversation, until it is reset in the preferences.",
    allow: "allow_all",
    deny: "deny_all",
    allowLabel: "Allow for all chats",
    denyLabel: "Deny for all chats",
  },
];

// The arrow's word is reserved at its widest on every step, a label appearing
// and vanishing moves the row under a finger reaching for the next scope.
const ARROW_WORD = Math.max(...SCOPES.map((scope) => scope.title.length));

// The stepper: each arrow names the scope it moves to, a bare "›" makes the user
// read the page to learn what they agree to, and clamps.
export class ScopePager {
  // `onStep` runs after the step moved, with the new scope, that is the dialog's
  // chance to put the step's words on its two buttons.
  constructor(onStep) {
    this._index = 0;
    this._onStep = onStep || null;

    this._pages = SCOPES.map((scope) => {
      const page = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 2,
      });
      const title = new Gtk.Label({
        label: I18n._(scope.title),
        wrap: true,
        xalign: 0,
        max_width_chars: QuestionForm.PROMPT_WRAP_CHARS,
      });
      // The heading class the question form gives its question: the line the two
      // answer buttons below belong to, the note under it the consequence.
      title.add_css_class("heading");
      page.append(title);
      const note = new Gtk.Label({
        label: I18n._(scope.note),
        wrap: true,
        xalign: 0,
        max_width_chars: QuestionForm.PROMPT_WRAP_CHARS,
      });
      note.add_css_class("dim-label");
      page.append(note);
      return page;
    });

    this._stack = new Gtk.Stack({
      transition_type: Gtk.StackTransitionType.SLIDE_LEFT_RIGHT,
      vhomogeneous: true,
      hhomogeneous: true,
    });
    for (const page of this._pages) {
      // `Gtk.Stack` has no `add()`, `add_child` is the only way to add a page.
      this._stack.add_child(page);
    }

    this._previous = ScopePager._arrow(
      "go-previous-symbolic",
      I18n._("A narrower scope"),
      false,
    );
    this._next = ScopePager._arrow(
      "go-next-symbolic",
      I18n._("A wider scope"),
      true,
    );

    // The arrows seat at the row's ends, the narrower scope left, the wider
    // right, the reserved word keeps their widths one.
    this._nav = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
    });
    this._nav.add_css_class("permission-nav");
    this._previous.button.set_hexpand(true);
    this._previous.button.set_halign(Gtk.Align.START);
    this._next.button.set_hexpand(true);
    this._next.button.set_halign(Gtk.Align.END);
    this._nav.append(this._previous.button);
    this._nav.append(this._next.button);
    this._previous.button.connect("clicked", () => this.step(-1));
    this._next.button.connect("clicked", () => this.step(1));
    this._update();
  }

  // One arrow: the glyph and the scope's word, measured to the widest word, one size on
  // every step, blank rather than absent at the ends; the glyph rides the side it travels toward.
  static _arrow(iconName, tip, trailing) {
    const label = new Gtk.Label({
      label: "",
      width_chars: ARROW_WORD,
      max_width_chars: ARROW_WORD,
    });
    const glyph = new Gtk.Image({ icon_name: iconName });
    const row = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
    });
    if (trailing) {
      row.append(label);
      row.append(glyph);
    } else {
      row.append(glyph);
      row.append(label);
    }
    const button = new Gtk.Button({ tooltip_text: tip });
    button.add_css_class("permission-step");
    // `set_child` here is GtkButton's own, not `AdwMessageDialog.set_child`,
    // that trap is pinned by the probe.
    button.set_child(row);
    return { button, label };
  }

  // The pages and the arrows are handed out apart: the dialog seats the answers
  // between them.
  get pages() {
    return this._stack;
  }

  get nav() {
    return this._nav;
  }

  // The step the user is on right now, the half of an answer the response id
  // alone does not carry.
  get index() {
    return this._index;
  }

  // The current scope, for whoever relabels the answers.
  get scope() {
    return SCOPES[this._index];
  }

  step(delta) {
    const at = Math.min(Math.max(this._index + delta, 0), SCOPES.length - 1);
    if (at === this._index) {
      return;
    }
    this._index = at;
    this._stack.set_visible_child(this._pages[at]);
    this._update();
    if (this._onStep) {
      this._onStep(this.scope);
    }
  }

  _update() {
    // Each arrow names the scope it moves to in the page's own words; at the ends
    // the word goes blank, the label keeps its measure.
    const back = SCOPES[this._index - 1] || null;
    const on = SCOPES[this._index + 1] || null;
    this._previous.button.sensitive = !!back;
    this._next.button.sensitive = !!on;
    this._previous.label.label = back ? I18n._(back.title) : "";
    this._next.label.label = on ? I18n._(on.title) : "";
  }
}
