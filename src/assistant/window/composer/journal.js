/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The scheduled question's journal, the pane's read-only face: the title row with the cadence
// floating left and the corner right; the clock's log and gates are chat/scheduledJournals.js's.

import Gtk from "gi://Gtk?version=4.0";

import { ASSISTANT_NAME } from "../../../interface.js";
import { I18n } from "../../i18n.js";
import { IconName } from "../iconName.js";
import { ModelPicker } from "./modelPicker.js";

// The dropdown's cadences, in minutes: the prefs page's ladder moved to where the clock
// runs.
const CADENCES = [5, 10, 15, 30, 60, 120, 360, 720, 1440];

export class ComposerJournal {
  // { onClearJournal, onAskNow, onInterval } — the window's three acts; the writes go
  // back through the window.
  constructor({ onClearJournal, onAskNow, onInterval }) {
    this._onClearJournal = onClearJournal;
    this._onAskNow = onAskNow;
    this._onInterval = onInterval;

    // The face's box, the slot the field gives up: only the clock asks here, and
    // the way to answer is to split.
    this._box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      visible: false,
    });
    this._box.add_css_class("chat-notice");
    // The journal's face: its own padding, the notice's min-height is the
    // two-line no-model notice's (styles/composer.css).
    this._box.add_css_class("journal");

    // The journal's own corner: the picker beside the discs, the field's
    // corner's shape, in the slot that replaces the field.
    this._picker = new ModelPicker("model");

    // The journal's destructive act: clear the whole chat, behind the window's
    // confirm, the play button's circle, destructive.
    this._clear = new Gtk.Button({
      icon_name: "edit-clear-all-symbolic",
    });
    this._clear.add_css_class("circular");
    this._clear.add_css_class("destructive-action");
    this._clear.set_tooltip_text(
      I18n._("Clear this journal, the clock's next ask starts it again"),
    );
    this._clear.connect("clicked", () => this._onClearJournal());

    // "Ask now": the clock's ask on demand, posts the row's own question and keeps the log
    //; greyed only while a turn runs, fine on an empty journal.
    this._ask = new Gtk.Button({
      icon_name: IconName.pick(
        ["chat-message-new-symbolic"],
        "the journal's ask-now button",
      ),
    });
    this._ask.add_css_class("circular");
    this._ask.set_tooltip_text(I18n._("Ask now"));
    this._ask.connect("clicked", () => this._onAskNow());

    this._corner = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      halign: Gtk.Align.END,
      valign: Gtk.Align.CENTER,
    });
    this._corner.append(this._picker.widget);
    this._corner.append(this._ask);
    this._corner.append(this._clear);

    // The cadence picker: "Every" is a fixed label in front of the interval's control, not in the
    // dropdown; writes back through the window.
    this._cadenceLabel = new Gtk.Label({ label: "" });
    this._cadenceArrow = new Gtk.Image({ icon_name: "pan-down-symbolic" });
    const cadenceBox = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 4,
    });
    cadenceBox.append(this._cadenceLabel);
    cadenceBox.append(this._cadenceArrow);
    this._cadenceButton = new Gtk.MenuButton();
    this._cadenceButton.add_css_class("cadence");
    this._cadenceButton.set_child(cadenceBox);
    this._cadenceButton.set_valign(Gtk.Align.CENTER);
    this._cadenceEvery = new Gtk.Label({
      label: I18n._("Every"),
      css_classes: ["dim-label"],
    });
    this._cadenceGroup = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
      visible: false,
    });
    this._cadenceGroup.append(this._cadenceEvery);
    this._cadenceGroup.append(this._cadenceButton);
    this._cadenceGroup.set_halign(Gtk.Align.START);
    this._cadenceGroup.set_valign(Gtk.Align.CENTER);
    this._cadencePopover = new Gtk.Popover();
    this._cadenceList = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 2,
    });
    this._cadencePopover.set_child(this._cadenceList);
    this._cadenceButton.set_popover(this._cadencePopover);
    // MenuButton's icon-name property needs GTK 4.10, above what we target,
    // an image child flips pan-down/pan-up on active, like the model picker's.
    this._cadenceButton.connect("notify::active", () => {
      this._cadenceArrow.set_from_icon_name(
        this._cadenceButton.get_active()
          ? "pan-up-symbolic"
          : "pan-down-symbolic",
      );
    });
    for (const minutes of CADENCES) {
      const item = new Gtk.Button({
        label: this._cadenceText(minutes)[1],
      });
      item.add_css_class("flat");
      item.connect("clicked", () => {
        this._onInterval(minutes);
        this._cadencePopover.popdown();
      });
      this._cadenceList.append(item);
    }

    // The title row: the title centered across the slot, the cadence floating left and the
    // corner right, the field's own overlay shape.
    this._title = new Gtk.Label({
      label: I18n._("{name} asks this one", "{name}", ASSISTANT_NAME),
      wrap: true,
      justify: Gtk.Justification.CENTER,
      max_width_chars: 44,
      hexpand: true,
      halign: Gtk.Align.CENTER,
      valign: Gtk.Align.CENTER,
      css_classes: ["title-4"],
    });
    this._row = new Gtk.Overlay();
    this._row.set_child(this._title);
    this._row.add_overlay(this._cadenceGroup);
    this._row.add_overlay(this._corner);
    // Both floats are measured, they floor the row at their own height, the
    // way the field's corner floors an empty field.
    this._row.set_measure_overlay(this._cadenceGroup, true);
    this._row.set_measure_overlay(this._corner, true);
    this._box.append(this._row);
    this._box.append(
      new Gtk.Label({
        label: I18n._(
          "Nothing is typed into this conversation: the question is written " +
            "on the Prompts page of the extension's settings. Split it to carry " +
            "an answer somewhere you can type.",
        ),
        wrap: true,
        justify: Gtk.Justification.CENTER,
        max_width_chars: 44,
        halign: Gtk.Align.CENTER,
        css_classes: ["dim-label"],
      }),
    );
  }

  // The slot's read-only face; the composer seats it beside the field and the
  // no-model notice, and shows it while the chat in front is a journal.
  get widget() {
    return this._box;
  }

  // The picker's rows: the same enabled models the field's corner lists, a pick
  // changes the chat in front (ModelPicker.fill).
  fillModels(models, onPick) {
    this._picker.fill(models, onPick);
  }

  // The slot leads with Dot and carries the model after the bullet, the same id, so both
  // read off one row; the picker's tooltip names what the pick would change.
  setModel(model) {
    this._title.set_label(
      model
        ? I18n._("{name} asks this one • {model}", "{name}", ASSISTANT_NAME, "{model}", model)
        : I18n._("{name} asks this one", "{name}", ASSISTANT_NAME),
    );
    this._picker.setModel(model);
  }

  // The two discs follow the turn: a running round is not stacked on itself, so neither is
  // pressable mid-answer (the manager refuses a scheduled round on a busy journal too).
  setRunning(active) {
    this._clear.set_sensitive(!active);
    this._ask.set_sensitive(!active);
  }

  // Clear needs something to clear: an empty journal drops the disc until the clock's first ask
  //. Ask-now is not coupled: the row's question lives in the config.
  setEmpty(empty) {
    this._clear.set_visible(!empty);
  }

  // The cadence in front: a row the window cannot read takes the picker away, a control that
  // cannot work is removed.
  setInterval(minutes) {
    const value = Math.round(Number(minutes));
    if (!Number.isFinite(value) || value < 1) {
      this._cadenceGroup.set_visible(false);
      return;
    }
    this._cadenceGroup.set_visible(true);
    const [compact, prose] = this._cadenceText(value);
    this._cadenceLabel.set_label(compact);
    this._cadenceButton.set_tooltip_text(
      I18n._("Asks every {prose}", "{prose}", prose),
    );
  }

  // One cadence read two ways: compact on the button, prose in the rows; counts ride as
  // {count} pairs, the plural picked here, toolRows.js's rule.
  _cadenceText(minutes) {
    if (minutes % 1440 === 0) {
      const days = minutes / 1440;
      return days === 1
        ? [I18n._("day"), I18n._("{count} day", "{count}", String(days))]
        : [
            I18n._("{count} d", "{count}", String(days)),
            I18n._("{count} days", "{count}", String(days)),
          ];
    }
    if (minutes % 60 === 0) {
      const hours = minutes / 60;
      return hours === 1
        ? [I18n._("hour"), I18n._("{count} hour", "{count}", String(hours))]
        : [
            I18n._("{count} h", "{count}", String(hours)),
            I18n._("{count} hours", "{count}", String(hours)),
          ];
    }
    return [
      I18n._("{count} min", "{count}", String(minutes)),
      I18n._("{count} minutes", "{count}", String(minutes)),
    ];
  }
}
