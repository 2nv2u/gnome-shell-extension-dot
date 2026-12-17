/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The composer: the growing text field with its corner of controls; `fieldHeights.js` measures
// the room it takes at the bottom of the pane.

import Gdk from "gi://Gdk?version=4.0";
import Gtk from "gi://Gtk?version=4.0";

import { ASSISTANT_NAME, LLMModel } from "../../../interface.js";
import { I18n } from "../../i18n.js";
import { ComposerJournal } from "./journal.js";
import { FIELD_MIN_CEILING, FieldHeights } from "./fieldHeights.js";
import { IconName } from "../iconName.js";
import { ModelPicker } from "./modelPicker.js";

// The corner circle's three faces, `_updateField` picks one; the mic has no act behind it.
// The tips are msgids read at the point of use: the table is built at import, before `I18n.setup()`.
const FACES = {
  send: { icon: "media-playback-start-symbolic", tip: "Send" },
  stop: { icon: "media-playback-stop-symbolic", tip: "Stop the answer" },
  mic: { tip: "Voice input, not wired up yet" },
};

// The mic's names, in the order `_micIcon` asks the session's icon theme.
const MIC_ICONS = ["microphone-symbolic", "audio-input-microphone-symbolic"];

export class Composer {
  // { onSubmit, onStop, modelId, setModel, models, speech, onFloor, onBarHeight, onAttach,
  //   onClearAttach, onClearJournal, onAskNow, onInterval } — the window's callbacks into it.
  constructor({
    onSubmit,
    onStop,
    modelId,
    setModel,
    models,
    speech,
    onClearJournal,
    onAskNow,
    onInterval,
    onFloor,
    onBarHeight,
    onAttach,
    onClearAttach,
  }) {
    this._modelId = modelId;
    this._setModel = setModel;
    this._models = models;
    this._speech = speech;
    this._onStop = onStop;
    this._onAttach = onAttach || (() => {});
    this._onClearAttach = onClearAttach || (() => {});
    // The turn's state, which the corner's circle acts on while it runs (below).
    this._streaming = false;
    // The two verdicts that can take the field out of the pane. Both start permissive:
    // `_showFace` is asked once the config and the chat are known, no face is a hole.
    this._modelAvailable = true;
    this._readonly = false;
    // The mic's name, asked from the session's icon theme once (see `_micIcon`).
    this._mic = null;

    // A text view in a scrolled window: an entry has one line, and the text's room is
    // the stylesheet's, on the scrolled window, never the view.
    this._input = new Gtk.TextView({ wrap_mode: Gtk.WrapMode.WORD });

    this._fieldScroll = new Gtk.ScrolledWindow({
      hexpand: true,
      vexpand: false,
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      // AUTOMATIC, and the policy is what makes the ceiling real: the `max_content_height`
      // clamp sits in the else of `policy == NEVER`.
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      // What makes the field grow: the scrolled window takes the text view's natural height.
      propagate_natural_height: true,
      // The ceiling; `setWindowHeight` hands over the window height it comes from. The
      // floor follows the draft in `_fitField`, the floor is what reaches the size hints.
      max_content_height: FIELD_MIN_CEILING,
    });
    // The frame and the text's room are the stylesheet's, on two nodes: the box
    // around them draws the border, this one carries the padding. See styles/composer.css.
    this._fieldScroll.add_css_class("input-text");
    this._fieldScroll.set_child(this._input);
    // Two moments say the draft's height moved, each seeing a direction the other
    // cannot: the adjustment reports growth, the buffer's `changed` says shrink.
    this._input.vadjustment.connect("notify::upper", () => this._heights._fitField());
    this._input.buffer.connect("changed", () => this._heights._fitSoon());

    // The placeholder floats on the field. `can_target: false` makes it a label and not
    // a lid: a widget that cannot be a click's target passes the click through.
    this._placeholder = new Gtk.Label({
      label: I18n._("Ask {name}…", "{name}", ASSISTANT_NAME),
      can_target: false,
      halign: Gtk.Align.START,
      valign: Gtk.Align.START,
      css_classes: ["dim-label", "input-placeholder"],
    });

    // The circle floats inside the field's corner: it belongs to the text it acts on,
    // and round because a square button in a rounded field reads as a second field.
    this._sendButton = new Gtk.Button({ icon_name: FACES.send.icon });
    this._sendButton.add_css_class("send");
    this._sendButton.add_css_class("circular");
    this._sendButton.add_css_class("suggested-action");
    this._sendButton.set_tooltip_text(I18n._(FACES.send.tip));
    // One button, two acts, decided by the turn: what is typed goes in, and while an
    // answer streams the same button stops it, the act Escape asks for too.
    this._sendButton.connect("clicked", () => {
      if (this._streaming) {
        this._onStop();
      } else {
        onSubmit();
      }
    });

    // The model this chat answers with, left of the circle: just the arrow (the name
    // sits in the placeholder), and a popover of the enabled models.
    this._modelPicker = new ModelPicker("model");

    // The corner is one block holding both: the picker left of the circle. One widget,
    // because the field's text is padded around whatever is there (styles/composer.css).
    this._corner = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      halign: Gtk.Align.END,
      valign: Gtk.Align.END,
    });
    this._corner.append(this._modelPicker.widget);
    this._corner.append(this._sendButton);

    // The plus before the words: it stages a file for the next send, and stands only while the
    // workspace family is on; the glyph is asked of the theme (iconName.js).
    this._attachButton = new Gtk.Button({
      icon_name: IconName.pick(
        ["list-add-symbolic"],
        "the composer's attach button",
      ),
      halign: Gtk.Align.START,
      valign: Gtk.Align.START,
    });
    this._attachButton.add_css_class("attach");
    this._attachButton.set_tooltip_text(
      I18n._("Attach a file to the workspace"),
    );
    this._attachButton.connect("clicked", () => this._onAttach());
    // Right-click undoes a staged pick instead of spending a corner widget: the
    // desktop's own option gesture on a control.
    const clearRightClick = new Gtk.GestureClick();
    clearRightClick.set_button(Gdk.BUTTON_SECONDARY);
    clearRightClick.connect("pressed", () => this._onClearAttach());
    this._attachButton.add_controller(clearRightClick);
    // Hidden until the workspace family is on (`setWorkspaceTools`), the config
    // decides; a fresh composer never flashes a control that cannot work.
    this._attachButton.set_visible(false);

    // The field's frame: the box holding the text *and* the corner over it, the border,
    // fill and corners live here, the text's padding on the scrolled window inside.
    this._field = new Gtk.Overlay({ hexpand: true });
    this._field.add_css_class("input");
    this._field.set_child(this._fieldScroll);
    this._field.add_overlay(this._placeholder);
    this._field.add_overlay(this._corner);
    // The plus rides the field's own top-left, before the placeholder's words; it is
    // not measured, the corner's block already floors the field.
    this._field.add_overlay(this._attachButton);
    this._field.set_measure_overlay(this._attachButton, false);
    // The corner is measured, it floors an empty field at the room the controls need;
    // the placeholder is not, or untyped words would floor it.
    this._field.set_measure_overlay(this._placeholder, false);
    this._field.set_measure_overlay(this._corner, true);

    // Enter sends, Shift+Enter a new line, what the entry's `activate` cannot say.
    // CAPTURE phase: the view's own key handler inserts the newline before bubble phase.
    const keys = new Gtk.EventControllerKey();
    keys.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
    keys.connect("key-pressed", (_controller, keyval, _keycode, state) => {
      if (keyval !== Gdk.KEY_Return && keyval !== Gdk.KEY_KP_Enter) {
        return false;
      }
      if (state & Gdk.ModifierType.SHIFT_MASK) {
        return false;
      }
      // Nothing typed: Enter must not slip past the insensitive send button, and the
      // key is swallowed, since a newline left to the view would grow the field.
      if (this.text().trim() === "") {
        return true;
      }
      onSubmit();
      return true;
    });
    this._input.add_controller(keys);
    this._input.buffer.connect("changed", () => this._updateField());
    this._updateField();

    // The bar is the field and nothing else, the picker and circle are the field's own
    // corner, so no button stretches with a six-line draft.
    this._box = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
    });
    this._box.add_css_class("chat-input-bar");
    this._box.append(this._field);

    // The same slot when there is nothing to ask. No icon: no glyph means "no model",
    // and a name the theme lacks draws a blank square.
    this._notice = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      visible: false,
    });
    this._notice.add_css_class("chat-notice");
    this._notice.append(
      new Gtk.Label({
        label: I18n._("No model configured"),
        wrap: true,
        justify: Gtk.Justification.CENTER,
        max_width_chars: 44,
        halign: Gtk.Align.CENTER,
        css_classes: ["title-4"],
      }),
    );
    this._notice.append(
      new Gtk.Label({
        label:
          I18n._(
            "Nothing to answer with. Add a model on the extension's LLM " +
              "preferences page, or in config.json when the app runs by itself.",
          ),
        wrap: true,
        justify: Gtk.Justification.CENTER,
        max_width_chars: 44,
        halign: Gtk.Align.CENTER,
        css_classes: ["dim-label"],
      }),
    );

    // The journal of a scheduled question is the slot's read-only face: the
    // clock's widgets are ComposerJournal's own file, the composer seats it.
    this._journal = new ComposerJournal({
      onClearJournal,
      onAskNow,
      onInterval,
    });

    // The picker's list is built last, both pickers' rows are filled here, and the
    // field's own class (`with-picker`) rides the row count.
    this._buildModelMenu();

    // The pane places the slot and measures its height for the bottom rules (splitLayout.js);
    // plain box, a subclass's allocation vfunc is bound and never runs.
    this._slot = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    this._slot.add_css_class("chat-composer");
    this._slot.append(this._box);
    this._slot.append(this._notice);
    this._slot.append(this._journal.widget);
    // The two heights read the field and the slot and report the moved numbers
    // out; the triggers above arm their one deferred pass.
    this._heights = new FieldHeights({
      input: this._input,
      fieldScroll: this._fieldScroll,
      slot: this._slot,
      onFloor,
      onBarHeight,
    });
  }

  get widget() {
    return this._slot;
  }

  text() {
    const buffer = this._input.buffer;
    return buffer.get_text(
      buffer.get_start_iter(),
      buffer.get_end_iter(),
      true,
    );
  }

  setText(text) {
    const buffer = this._input.buffer;
    buffer.set_text(text, -1);
    // A transcription lands here and the user types after it, so the cursor goes
    // to the end of what was set rather than wherever set_text left it.
    buffer.place_cursor(buffer.get_end_iter());
  }

  grabFocus() {
    // With no model the field is not drawn, and a focus widget nobody can see swallows
    // keystrokes, map, is-active and transcriptions all come through here.
    if (!this._box.get_visible()) {
      return;
    }
    this._input.grab_focus();
  }

  setPlaceholder(text) {
    this._placeholder.set_label(text);
    this._updateField();
  }

  // One verdict for the placeholder and the circle's face (`_face`): turn state first,
  // then mic, else send, the trim is `ChatManager.send`'s own test.
  _updateField() {
    const empty = this.text().trim() === "";
    this._placeholder.set_visible(empty);
    const face = this._face(empty);
    this._sendButton.set_icon_name(
      face === "mic" ? this._micIcon() : FACES[face].icon,
    );
    this._sendButton.set_tooltip_text(I18n._(FACES[face].tip));
    this._sendButton.set_sensitive(
      face !== "mic" && (!empty || this._streaming),
    );
  }

  // Which face the corner shows. Display-free on purpose: the probe drives the ladder
  // over field text, turn state and the audio row with no widget built.
  _face(empty = this.text().trim() === "") {
    if (this._streaming) {
      return "stop";
    }
    if (empty && this._sttAvailable()) {
      return "mic";
    }
    return "send";
  }

  // Whether a mic can be offered: `mock` is "no engine" in the preference and the daemon's
  // fallback; an empty `stt` row means "not reported yet", not "no engine".
  _sttAvailable() {
    const speech = this._speech();
    if ((speech.sttConfigured || "mock") === "mock") {
      return false;
    }
    if (speech.engine && !speech.engine.up) {
      return false;
    }
    const stt = speech.stt;
    return !stt || stt.impl !== "mock";
  }

  // The mic glyph, decided once and kept: the first name the theme has, or the first,
  // the miss warns, so "the corner is empty" has a journal line to answer it.
  _micIcon() {
    if (!this._mic) {
      this._mic = IconName.pick(MIC_ICONS, "the composer's mic");
    }
    return this._mic;
  }

  // The audio stack moved (daemon up/down, engines re-pushed) and the mic face is decided
  // off it, nothing else about the field follows the engines.
  refreshAudio() {
    this._updateField();
  }

  // The window's height, the ceiling's other half, from the allocation vfunc — the
  // heights' own file decides the ceiling and the deferred pass.
  setWindowHeight(height) {
    this._heights.setWindowHeight(height);
  }

  // Which face the bottom slot shows: no model, or read-only. The field is *replaced*, not
  // greyed, a control that cannot work is removed.
  _showFace() {
    const field = !this._readonly && this._modelAvailable;
    this._box.set_visible(field);
    this._journal.widget.set_visible(!field && this._readonly);
    this._notice.set_visible(!field && !this._readonly);
    // A notice's height is not the field's, so the pane's bottom needs the new
    // number once the visibility change has settled.
    this._heights._fitSoon();
  }

  // Whether a model can answer: without one the field only produces the mock reply. The
  // read-only half wins when both are missing, the chat is the nearer reason.
  setModelAvailable(available) {
    this._modelAvailable = Boolean(available);
    this._showFace();
  }

  // The chat in front is the journal of a scheduled question: the field leaves
  // the pane while it is open, and its absence is what says *read-only here*.
  setReadonly(readonly) {
    this._readonly = Boolean(readonly);
    this._showFace();
  }

  // The attach plus follows the workspace family, the header folder button's reading: off removes
  // it; the field's left room follows (`with-attach`, styles/composer.css).
  setWorkspaceTools(on) {
    const show = Boolean(on);
    this._attachButton.set_visible(show);
    if (show) {
      this._field.add_css_class("with-attach");
    } else {
      this._field.remove_css_class("with-attach");
    }
    this._heights._fitSoon();
  }

  // A staged file: the plus wears the accent, its tooltip names the file; an empty name clears it.
  setAttached(name) {
    const text = String(name || "").trim();
    if (text) {
      this._attachButton.add_css_class("attached");
      this._attachButton.set_tooltip_text(
        I18n._(
          "{file} will be copied to the workspace when you send; " +
            "right-click to clear",
          "{file}",
          text,
        ),
      );
    } else {
      this._attachButton.remove_css_class("attached");
      this._attachButton.set_tooltip_text(
        I18n._("Attach a file to the workspace"),
      );
    }
  }

  // Whether the model list has a row: the list is the whole LLM configuration, so empty means
  // the mock client answers (llm.js). Display-free, like `_sttAvailable`.
  _hasModel() {
    return LLMModel.enabled(this._models()).length > 0;
  }

  // The pickers list the enabled rows, rebuilt on re-apply; one row hides both buttons,
  // `with-picker` marks one circle or two in the field's corner.
  _buildModelMenu() {
    const models = LLMModel.enabled(this._models());
    const onPick = (model) => this._setModel(model.id);
    this._modelPicker.fill(models, onPick);
    this._journal.fillModels(models, onPick);
    if (models.length > 1) {
      this._field.add_css_class("with-picker");
    } else {
      this._field.remove_css_class("with-picker");
    }
  }

  // The model's name goes into the placeholder after the assistant's name (plain text, nothing
  // dimmed); the tooltip repeats it so the picker says what it would change.
  updateModelName() {
    this._buildModelMenu();
    const model = LLMModel.label(this._models(), this._modelId());
    const ask = I18n._("Ask {name}", "{name}", ASSISTANT_NAME);
    // The separator is the list bullet (U+2022), as markdown.js draws; with no row the
    // placeholder drops it, a dangling bullet reads as a hole.
    this.setPlaceholder(
      model
        ? I18n._("Ask {name} • {model}", "{name}", ASSISTANT_NAME, "{model}", model)
        : ask,
    );
    this._modelPicker.setModel(model);
    this._journal.setModel(model);
    // The stronger half of the verdict: no enabled row, nothing to send. The *list* decides,
    // not `model`, a missing current id is a pick to fix, not a missing model.
    this.setModelAvailable(this._hasModel());
  }

  // The turn's state, one of the three inputs the face is read off, icon and act both follow
  // from `_updateField`, so they cannot disagree about what the circle is for.
  setStreaming(active) {
    this._streaming = active;
    this._updateField();
    this._journal.setRunning(active);
  }

  // The journal's two verdicts, the window's calls into the face's own verbs.
  setJournalEmpty(empty) {
    this._journal.setEmpty(empty);
  }

  setJournalInterval(minutes) {
    this._journal.setInterval(minutes);
  }

  // Empty chat floats the composer mid-pane, the first message settles it at the bottom. No
  // margin written: a box centers a child *including* its margin.
  setLanding(empty) {
    // The slot's alignment decides where the face sits: `FILL` the whole pane, `END` natural
    // height at the bottom. All three faces carry it, visible or not.
    this._slot.set_valign(empty ? Gtk.Align.FILL : Gtk.Align.END);
    for (const child of [this._box, this._notice, this._journal.widget]) {
      child.set_vexpand(empty);
      child.set_valign(empty ? Gtk.Align.CENTER : Gtk.Align.FILL);
    }
    // No toggle_css_class in GTK4, add/remove are the real API.
    if (empty) {
      this._box.add_css_class("landing");
      // On the landing page there is no conversation to fade out behind the
      // bar, and the band would wash the mark's face out from under the field.
      this._slot.remove_css_class("over-stream");
    } else {
      this._box.remove_css_class("landing");
      this._slot.add_css_class("over-stream");
    }
    // The landing face's side padding re-wraps a draft, so the bar's height differs across
    // this verdict, re-measure for the conversation coming back.
    this._heights._fitSoon();
  }
}
