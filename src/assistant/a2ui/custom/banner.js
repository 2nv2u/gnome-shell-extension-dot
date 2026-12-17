/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
=============================================================================================================== */

// StatusBanner, Dot's addition: libadwaita's own banner; its button is not drawn, a visual is read.

import Adw from "gi://Adw?version=1";

import { A2Values } from "../values.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2Banner {
  // (surface, component) → widget, or null when the banner carries no words.
  static build(surface, component) {
    const title = A2Values.text(surface.value(component, "title", ""));
    if (!title) {
      console.warn(
        LOG_PREFIX,
        `a StatusBanner "${component.id}" carries no title, not drawn`,
      );
      return null;
    }
    // The title is the banner's own plain label, never markup, a model's `<`
    // is text here without any escaping of its own.
    return new Adw.Banner({ title });
  }
}
