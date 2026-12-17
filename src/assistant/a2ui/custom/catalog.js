/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Dot's additions to the vocabulary, in their own package so the protocol's own words
// stay tellable apart; NumberField's widget stays in `view.js`.

export class DotCatalog {
  // Dot's controls: each stands for what the basic catalog lacks or refuses — a number,
  // a date, a color, a file — and records a field, so its widget stays with the builder.
  static CONTROL = ["NumberField", "DatePicker", "ColorPicker", "FilePicker"];

  // The stream's visuals, read-only records, drawn in the chat and the popup
  // alike (§2's carve-out is what makes a frozen surface legal at all).
  static VISUAL = [
    "BarChart",
    "Stat",
    "Sparkline",
    "StatusBanner",
    "EmptyState",
  ];

  // Everything Dot adds, held against upstream's basic
  // catalog: an entry outside it must be named here.
  static COMPONENTS = [...this.CONTROL, ...this.VISUAL];

  // What each carries.
  static REQUIRED = {
    NumberField: ["label", "value"],
    DatePicker: ["label", "value"],
    ColorPicker: ["label", "value"],
    FilePicker: ["label", "value"],
    BarChart: ["data"],
    Stat: ["value"],
    Sparkline: ["values"],
    StatusBanner: ["title"],
    EmptyState: ["title"],
  };
}
