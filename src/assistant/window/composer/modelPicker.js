/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The model picker: a menu button with an arrow that flips on active, over a popover of the
// enabled rows; the composer's corner and the journal's slot each hold one, one row hides it.

import Gtk from "gi://Gtk?version=4.0";

import { I18n } from "../../i18n.js";

export class ModelPicker {
  constructor(cssClass) {
    this._arrow = new Gtk.Image({ icon_name: "pan-down-symbolic" });
    this._button = new Gtk.MenuButton({ visible: false });
    this._button.add_css_class(cssClass);
    this._button.set_child(this._arrow);
    this._popover = new Gtk.Popover();
    this._list = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 2,
    });
    this._popover.set_child(this._list);
    this._button.set_popover(this._popover);
    // MenuButton's icon-name property needs GTK 4.10, above what we target,
    // an image child flips pan-down/pan-up on active, like the status button.
    this._button.connect("notify::active", () => {
      this._arrow.set_from_icon_name(
        this._button.get_active() ? "pan-up-symbolic" : "pan-down-symbolic",
      );
    });
  }

  get widget() {
    return this._button;
  }

  // The enabled rows, rebuilt on re-apply so a prefs change shows without a
  // restart; a pick calls back and closes the popover.
  fill(models, onPick) {
    for (let item = this._list.get_first_child(); item; ) {
      const next = item.get_next_sibling();
      this._list.remove(item);
      item = next;
    }
    for (const model of models) {
      const item = new Gtk.Button({ label: model.name });
      item.add_css_class("flat");
      item.connect("clicked", () => {
        onPick(model);
        this._popover.popdown();
      });
      this._list.append(item);
    }
    this._button.set_visible(models.length > 1);
  }

  // The tooltip names what the pick would change; with no row it says so.
  setModel(model) {
    this._button.set_tooltip_text(
      model
        ? I18n._("Which model answers: {model}", "{model}", model)
        : I18n._("No model configured"),
    );
  }
}
