/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The protocol's own vocabulary, in its own package so Dot's additions stay tellable apart;
// no verdict lives here, `catalog.js` gives every entry one.

export class BasicCatalog {
  // Both spellings of the envelope are read, upstream calls v0.9.1 current and
  // v1.0 a release candidate, and the deltas are mechanical (`@path` vs `path`).
  static VERSIONS = ["1.0", "v0.9", "v0.9.1"];

  // The catalog's components. Every one gets exactly one verdict in Dot's
  // catalog, and the probe holds this list against upstream's own guide.
  static COMPONENTS = [
    "Text",
    "Image",
    "Icon",
    "Video",
    "AudioPlayer",
    "Row",
    "Column",
    "List",
    "Card",
    "Tabs",
    "Divider",
    "Modal",
    "Button",
    "TextField",
    "CheckBox",
    "ChoicePicker",
    "Slider",
    "DateTimeInput",
  ];

  // What each carries, from the catalog's own `required` lists.
  static REQUIRED = {
    Text: ["text"],
    Icon: ["name"],
    Image: ["url"],
    Row: ["children"],
    Column: ["children"],
    List: ["children"],
    Card: ["child"],
    Tabs: ["tabs"],
    Divider: [],
    Button: ["action"],
    TextField: ["label", "value"],
    CheckBox: ["label", "value"],
    Slider: ["value", "max"],
    ChoicePicker: ["options", "value"],
  };

  // The catalog's value functions, the ones this renderer evaluates. `openUrl`
  // and `@index` are refusals in `catalog.js:UNEVALUATED`, not gaps here.
  static FUNCTIONS = [
    "formatString",
    "formatNumber",
    "formatCurrency",
    "formatDate",
    "pluralize",
    "required",
    "regex",
    "length",
    "numeric",
    "email",
    "and",
    "or",
    "not",
  ];
}
