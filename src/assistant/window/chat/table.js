/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// A markdown table drawn as widgets, not markup text: alignment only holds in a font
// the answer is not set in; one-line cells are GTK's measurement rule, not style.

import Gtk from "gi://Gtk?version=4.0";

import { Markdown } from "../../markdown.js";

// A column's room is its content plus this; the theme's own spacing is inside the
// cells, and a table with no gap between its columns reads as one long line.
const COLUMN_SPACING = 16;
const ROW_SPACING = 6;

export class ChatTable {
  // `rows` is one block of `Markdown.blocks`: the header's cells first, then the
  // body rows, each cell still holding its markdown.
  constructor(rows) {
    const columns = rows.reduce((wide, row) => Math.max(wide, row.length), 0);
    this.rows = rows.length;
    this.columns = columns;

    // Every row occupies every column, or the grid skews on a short one.
    this.cells = rows.map((row, index) =>
      Array.from({ length: columns }, () => {
        const label = new Gtk.Label({
          label: "",
          // One line, never wrapped, a scrolled cell reports the height of a table
          // wrapped to single letters.
          selectable: true,
          xalign: 0,
          valign: Gtk.Align.START,
          use_markup: true,
        });
        label.add_css_class("chat-table-cell");
        if (index === 0) {
          label.add_css_class("chat-table-head");
        }
        return label;
      }),
    );

    this.grid = new Gtk.Grid({
      column_spacing: COLUMN_SPACING,
      row_spacing: ROW_SPACING,
    });
    this.grid.add_css_class("chat-table");
    this.cells.forEach((cells, row) => {
      // The rule under the header is a grid row of its own, so every body row sits
      // one further down than its index.
      const at = row === 0 ? 0 : row + 1;
      cells.forEach((label, column) =>
        this.grid.attach(label, column, at, 1, 1),
      );
    });
    if (this.rows > 1) {
      this.rule = new Gtk.Separator({
        orientation: Gtk.Orientation.HORIZONTAL,
      });
      this.rule.add_css_class("chat-table-rule");
      this.grid.attach(this.rule, 0, 1, columns, 1);
    }

    this.widget = new Gtk.ScrolledWindow({
      // The fit mechanism: a wide table scrolls sideways, never folds. It stays an
      // indicator, a drawn AUTOMATIC bar would clip the last row.
      hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      // Never cut vertically, the stream scrolls; NEVER also makes the grid's height
      // the window's own, so it must be width-independent.
      vscrollbar_policy: Gtk.PolicyType.NEVER,
      // The child's width is what it wants, not what it must: the minimum stays 0, so
      // a wide table cannot push the bubble past the pane (gtk_scrolled_window_measure).
      propagate_natural_width: true,
      // The table hugs its columns. A bubble wider than the table, a long
      // paragraph above it, must not stretch the grid across the gap.
      halign: Gtk.Align.START,
    });
    this.widget.add_css_class("chat-table-scroll");
    this.widget.set_child(this.grid);

    this.fill(rows);
  }

  // Streaming re-words the existing cells rather than rebuilding the grid, a rebuild
  // throws away the reader's scroll (only a new row or column rebuilds; `_shape`).
  fill(rows) {
    rows.forEach((row, index) => {
      const cells = this.cells[index];
      if (!cells) {
        return;
      }
      row.forEach((cell, column) => {
        if (cells[column]) {
          cells[column].set_markup(Markdown.inlineEsc(cell || ""));
        }
      });
    });
  }
}
