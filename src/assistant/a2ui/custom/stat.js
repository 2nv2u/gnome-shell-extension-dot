/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Stat, Dot's addition (custom/catalog.js): one number and its caption at two sizes, both
// escaped; one component, not a pair of Texts, the model draws it as one thing.

import Gtk from "gi://Gtk?version=4.0";

import { Markdown } from "../../markdown.js";
import { A2Values } from "../values.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2Stat {
  // (surface, component) → widget, or null when the stat carries no value.
  static build(surface, component) {
    const text = A2Values.text(surface.value(component, "value", ""));
    if (!text) {
      console.warn(
        LOG_PREFIX,
        `a Stat "${component.id}" carries no value, not drawn`,
      );
      return null;
    }
    const label = A2Values.text(surface.value(component, "label", ""));
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 2,
    });
    box.append(
      new Gtk.Label({
        use_markup: true,
        xalign: 0,
        label: `<span weight="bold" size="xx-large">${Markdown.inlineEsc(
          text,
        )}</span>`,
      }),
    );
    if (label) {
      box.append(
        new Gtk.Label({
          use_markup: true,
          xalign: 0,
          label: `<span size="small">${Markdown.inlineEsc(label)}</span>`,
        }),
      );
    }
    return box;
  }
}
