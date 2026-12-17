/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// BarChart, Dot's addition (custom/catalog.js): one themed row per entry, so a chart fits
// any width and a long label wraps instead of truncating; the numbers ride the wire's `data`.

import Gtk from "gi://Gtk?version=4.0";

import { Markdown } from "../../markdown.js";
import { A2Values } from "../values.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2Chart {
  // (surface, component) → widget, or null when the chart carries no numbers.
  // A visual is read, never driven, and the ask popup draws it the same way.
  static build(surface, component) {
    const items = A2Chart.items(surface, component);
    if (!items.length) {
      console.warn(
        LOG_PREFIX,
        `a BarChart "${component.id}" carries no numbers, not drawn`,
      );
      return null;
    }
    const scale = A2Chart.scale(
      items,
      surface.value(component, "max", undefined),
    );
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
    });
    for (const item of items) {
      box.append(A2Chart.#row(item, scale));
    }
    return box;
  }

  // The chart's numbers as {label, value} pairs: a bare number is unnamed, a bad row is skipped.
  static items(surface, component) {
    const raw = surface.value(component, "data", []);
    const rows = [];
    for (const entry of Array.isArray(raw) ? raw : []) {
      if (typeof entry === "number" && Number.isFinite(entry)) {
        rows.push({ label: "", value: entry });
      } else if (entry && typeof entry === "object") {
        const value = Number(entry.value);
        if (Number.isFinite(value)) {
          rows.push({ label: A2Values.text(entry.label), value });
        }
      }
    }
    return rows;
  }

  // The scale a fill reads against: a positive `max` if sent, else the data's span, zero included.
  static scale(items, max) {
    const values = items.map((item) => item.value);
    const asked = Number(max);
    const ceiling =
      Number.isFinite(asked) && asked > 0 ? asked : Math.max(0, ...values);
    const floor = Math.min(0, ...values);
    return { floor, ceiling: ceiling > floor ? ceiling : floor + 1 };
  }

  // One entry: wrapped words (a record keeps its words), a themed bar, the value beside it.
  static #row(item, scale) {
    const row = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 8,
    });
    if (item.label) {
      const label = new Gtk.Label({
        label: item.label,
        wrap: true,
        xalign: 0,
        yalign: 0.5,
      });
      label.max_width_chars = 20;
      row.append(label);
    }
    const fraction = Math.min(
      1,
      Math.max(0, (item.value - scale.floor) / (scale.ceiling - scale.floor)),
    );
    row.append(
      new Gtk.ProgressBar({
        fraction,
        hexpand: true,
        valign: Gtk.Align.CENTER,
      }),
    );
    row.append(
      new Gtk.Label({
        use_markup: true,
        valign: Gtk.Align.CENTER,
        label: `<span size="small">${Markdown.inlineEsc(
          A2Values.text(item.value),
        )}</span>`,
      }),
    );
    return row;
  }
}
