/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
=============================================================================================================== */

// Sparkline, Dot's addition: a trend as one row of themed bars, no labels, read as a shape.

import Gtk from "gi://Gtk?version=4.0";

import { A2Values } from "../values.js";

const LOG_PREFIX = "dot-a2ui:";

// The bars' rungs in pixels: the shortest still stands, the tallest still reads as
// a trend. The rungs are the look, the user's call in a live session.
const MIN_HEIGHT = 3;
const MAX_HEIGHT = 30;

export class A2Sparkline {
  // (surface, component) → widget, or null when the sparkline carries no numbers.
  // A visual is read, never driven, and the ask popup draws it the same way.
  static build(surface, component) {
    const points = A2Sparkline.points(surface, component);
    if (!points.length) {
      console.warn(
        LOG_PREFIX,
        `a Sparkline "${component.id}" carries no numbers, not drawn`,
      );
      return null;
    }
    const floor = Math.min(...points);
    const span = Math.max(...points) - floor || 1;
    const row = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 1,
      valign: Gtk.Align.END,
    });
    for (const value of points) {
      const bar = new Gtk.Box({ hexpand: true, valign: Gtk.Align.END });
      bar.add_css_class("a2-spark-bar");
      const rise = Math.round(
        ((value - floor) / span) * (MAX_HEIGHT - MIN_HEIGHT),
      );
      bar.set_size_request(-1, MIN_HEIGHT + rise);
      row.append(bar);
    }
    // The baseline the bars stand on: a themed separator, not a drawn rule.
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 2,
    });
    box.append(row);
    box.append(new Gtk.Separator({ orientation: Gtk.Orientation.HORIZONTAL }));
    return box;
  }

  // The trend's numbers: finite entries only, one bad point never drops the sparkline.
  static points(surface, component) {
    const raw = surface.value(component, "values", []);
    return (Array.isArray(raw) ? raw : []).filter(
      (entry) => typeof entry === "number" && Number.isFinite(entry),
    );
  }
}
