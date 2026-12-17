/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
=============================================================================================================== */

// EmptyState, Dot's addition: libadwaita's own status page, the icon asked from the theme.

import Adw from "gi://Adw?version=1";

import { A2Values } from "../values.js";
import { IconName } from "../../window/iconName.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2EmptyState {
  // (surface, component) → widget, or null when the state carries no title.
  static build(surface, component) {
    const title = A2Values.text(surface.value(component, "title", ""));
    if (!title) {
      console.warn(
        LOG_PREFIX,
        `an EmptyState "${component.id}" carries no title, not drawn`,
      );
      return null;
    }
    const page = new Adw.StatusPage({ title });
    const description = A2Values.text(
      surface.value(component, "description", ""),
    );
    if (description) {
      page.description = description;
    }
    const name = A2Values.text(surface.value(component, "icon", ""));
    if (name) {
      page.icon_name = IconName.pick(
        [name, `${name}-symbolic`, "image-missing-symbolic"],
        `an a2ui EmptyState "${name}"`,
      );
    }
    // A page stands for itself in the band, not over it: compact, never expanded.
    page.vexpand = false;
    return page;
  }
}
