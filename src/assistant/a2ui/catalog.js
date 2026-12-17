/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The one vocabulary source: verdicts on both packages' words kept here, so validation and
// the renderer cannot disagree.

import { BasicCatalog } from "./basic/catalog.js";
import { DotCatalog } from "./custom/catalog.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2Catalog {
  // Ours, not the basic catalog's, its entries imitate GNOME surfaces; what we show the model
  // is a promise about this desktop; the wire carries one id whatever the packages say.
  static CATALOG_ID = "com.2nv2u.dot/surface/v1";

  // Both spellings of the envelope are read, the protocol's own versions,
  // kept in the package that owns them.
  static VERSIONS = BasicCatalog.VERSIONS;

  // Dot's verdicts on the basic catalog: the stream draws BASIC_VIEW, an ask draws BASIC_INPUT.
  static BASIC_VIEW = [
    "Text",
    "Icon",
    "Image",
    "Row",
    "Column",
    "List",
    "Card",
    "Tabs",
    "Divider",
  ];

  static BASIC_INPUT = [
    "TextField",
    "CheckBox",
    "ChoicePicker",
    "Slider",
    "Button",
  ];

  // What the chat stream may draw: the basic catalog's display entries plus
  // Dot's visuals, a visual is a record, drawn read-only (§2's carve-out).
  static VIEW = [...this.BASIC_VIEW, ...DotCatalog.VISUAL];

  // What only an ask draws: Dot's numeric entry first, then the basic
  // catalog's controls. A Button press is the whole answer, never a second OK.
  static INPUT = [...DotCatalog.CONTROL, ...this.BASIC_INPUT];

  // Refused, with the sentence the model gets back. Each one is a GNOME surface
  // this process must not imitate, or a door to outside it.
  static REFUSED = {
    Modal:
      "this app has one dialog shape for one kind of interruption, ask the " +
      "user with user_ask instead of drawing a dialog inside the window",
    Video: "this app has no video player",
    AudioPlayer: "sound is the engine daemon's; ask for it with the speak tool",
    DateTimeInput:
      "GTK's calendar is a bulky month grid and date-only, so a date and time " +
      "is a text field with the format in its label, and a date-only pick is " +
      "DatePicker",
    theme: "colours are the desktop theme's, never a payload's",
  };

  // What each component has to carry, from both packages' own `required`
  // lists, the basic catalog's and Dot's additions'.
  static REQUIRED = { ...BasicCatalog.REQUIRED, ...DotCatalog.REQUIRED };

  // The value functions this renderer evaluates, the protocol's own list
  //.
  static FUNCTIONS = BasicCatalog.FUNCTIONS;

  // Refused, not thrown: `openUrl` acts outside the window (a gated tool's job)
  // and `@index` needs a repeated widget this app never draws.
  static UNEVALUATED = {
    openUrl:
      "nothing in this app opens a URL from a widget, the browser is a " +
      "tool the user approves",
    "@index":
      "no component is repeated over the data model, so there is no " +
      "index to read",
  };

  // Whether surfaces draw `name` at all.
  static known(name) {
    return A2Catalog.VIEW.includes(name) || A2Catalog.INPUT.includes(name);
  }

  // Whether `name` is a control. A control in the chat stream is a refusal, not
  // a widget: the stream is the read half.
  static isControl(name) {
    return A2Catalog.INPUT.includes(name);
  }

  // Every control but FilePicker, which stands only while the host offers a workspace.
  static inputNames({ workspace = false } = {}) {
    return A2Catalog.INPUT.filter(
      (name) => name !== "FilePicker" || workspace === true,
    );
  }

  // One-press controls (a single-choice option, a Button) are the whole answer;
  // a field or slider still needs an act.
  static answersOnPress(component) {
    const name = (component || {}).component;
    if (name === "Button") {
      return true;
    }
    return name === "ChoicePicker" && component.variant !== "multipleSelection";
  }

  // Why `name` cannot be drawn, or null; `inputs` picks the half, `workspace` gates FilePicker.
  static reason(name, { inputs = false, workspace = false } = {}) {
    if (A2Catalog.REFUSED[name]) {
      return A2Catalog.REFUSED[name];
    }
    if (name === "FilePicker" && workspace !== true) {
      return (
        "FilePicker asks the user to pick a file into a workspace, and no " +
        "workspace is offered here"
      );
    }
    if (A2Catalog.VIEW.includes(name)) {
      return null;
    }
    if (A2Catalog.INPUT.includes(name)) {
      return inputs
        ? null
        : "a chat bubble is read, not driven, ask with user_ask, which draws " +
            "the same control in its own window";
    }
    return `unknown component, surfaces draw ${A2Catalog.VIEW.concat(
      inputs ? A2Catalog.inputNames({ workspace }) : [],
    ).join(", ")}`;
  }

  // Every reason the list cannot be drawn; a failure is a failed call, never a broken window.
  // `existed` (the pre-update ids) gates the orphan check; `workspace` gates FilePicker.
  static problems(components, { inputs = false, existed = null, workspace = false } = {}) {
    const rows = components instanceof Map ? components : new Map(components);
    const problems = [];
    for (const [id, row] of rows) {
      const name = (row || {}).component;
      if (typeof name !== "string" || !name) {
        // A v0.8 payload wraps the type, `{"component": {"Text": {…}}}`, and an
        // object is nothing to dispatch on.
        problems.push(`component "${id}": names no component`);
        continue;
      }
      const why = A2Catalog.reason(name, { inputs, workspace });
      if (why) {
        problems.push(`${name} "${id}": ${why}`);
        continue;
      }
      for (const property of A2Catalog.REQUIRED[name] || []) {
        if (row[property] === undefined || row[property] === null) {
          problems.push(`${name} "${id}": carries no ${property}`);
        }
      }
      // An `action` rides Button or ChoicePicker; on anything else it is a problem, not a no-op.
      if (row.action !== undefined && row.action !== null) {
        if (name !== "Button" && name !== "ChoicePicker") {
          problems.push(
            `${name} "${id}": carries an action, but ${name} carries no press, ` +
              "the action rides Button or ChoicePicker",
          );
        } else {
          problems.push(...A2Catalog._actionProblems(id, name, row.action));
        }
      }
      A2Catalog._childProblems(id, row, rows, problems);
    }
    if (existed) {
      A2Catalog._orphanProblems(rows, existed, problems);
    }
    if (!rows.has("root")) {
      problems.push('no component is id "root", the renderer starts there');
    }
    return problems;
  }

  // A press fires one way only, `event` (a turn with its context) or Dot's `local` (tool +
  // model path, no turn); both is two masters, tool-less local is dead.
  static _actionProblems(id, name, action) {
    const problems = [];
    if (typeof action !== "object" || action === null) {
      problems.push(`${name} "${id}": its action is not an object`);
      return problems;
    }
    const hasEvent = action.event !== undefined && action.event !== null;
    const local = action.local;
    const hasLocal = local !== undefined && local !== null;
    if (hasEvent && hasLocal) {
      problems.push(
        `${name} "${id}": action carries both an event and a local, a press is ` +
          "one or the other, not both",
      );
    }
    if (hasLocal) {
      if (typeof local !== "object") {
        problems.push(`${name} "${id}": its local action is not an object`);
      } else {
        if (!String(local.tool || "").trim()) {
          problems.push(
            `${name} "${id}": local action names no tool, the tool the press runs`,
          );
        }
        if (
          local.args !== undefined &&
          local.args !== null &&
          typeof local.args !== "object"
        ) {
          problems.push(`${name} "${id}": local action args must be an object`);
        }
        if (
          local.into !== undefined &&
          local.into !== null &&
          typeof local.into !== "string"
        ) {
          problems.push(
            `${name} "${id}": local action into must be a data-model path`,
          );
        }
      }
    }
    return problems;
  }

  // `child`/`children`/`tabs[].child` are ids, and a dangling one is a hole in
  // the tree rather than an empty widget.
  static _childProblems(id, row, rows, problems) {
    const refs = [];
    // Nested components are lifted before validation, so a child that is not an id is refused.
    const notAnId = (where) =>
      problems.push(
        `${row.component} "${id}": carries ${where} that is neither an id nor a ` +
          "component, `children` names components by id, or carries them whole " +
          "to be lifted to the flat list",
      );
    if (typeof row.child === "string") {
      refs.push(row.child);
    } else if (row.child !== undefined && row.child !== null) {
      notAnId("a child");
    }
    if (Array.isArray(row.children)) {
      for (const one of row.children) {
        if (typeof one === "string") {
          refs.push(one);
        } else {
          notAnId("a child");
        }
      }
    } else if (row.children !== undefined && row.children !== null) {
      // The protocol also carries `children` as a template; this app repeats no
      // widget, so it answers with a sentence rather than an empty container.
      problems.push(
        `${row.component} "${id}": repeats a template over the data model, ` +
          "which this app does not draw, send the ids of the components",
      );
    }
    for (const tab of row.tabs || []) {
      if (tab && typeof tab.child === "string") {
        refs.push(tab.child);
      } else if (tab && tab.child !== undefined && tab.child !== null) {
        notAnId("a tab's child");
      }
    }
    for (const ref of refs) {
      if (!rows.has(ref)) {
        problems.push(
          `${row.component} "${id}": refers to "${ref}", which is not defined`,
        );
      }
    }
  }

  // The ids a parent names, `child`, `children` and `tabs[].child`, the same
  // refs `_childProblems` walks, so reachability is read one way only.
  static _referenced(rows) {
    const refs = new Set();
    for (const row of rows.values()) {
      const one = row || {};
      if (typeof one.child === "string") {
        refs.add(one.child);
      }
      for (const child of one.children || []) {
        if (typeof child === "string") {
          refs.add(child);
        }
      }
      for (const tab of one.tabs || []) {
        if (tab && typeof tab.child === "string") {
          refs.add(tab.child);
        }
      }
    }
    return refs;
  }

  // A component no parent names never draws (the renderer starts at root), so it is refused;
  // `existed` (the pre-update ids) makes a drop by reparenting a removal, not an orphan.
  static _orphanProblems(rows, existed, problems) {
    const refs = A2Catalog._referenced(rows);
    for (const [id, row] of rows) {
      if (id !== "root" && !existed.has(id) && !refs.has(id)) {
        problems.push(
          `${(row || {}).component} "${id}": nothing refers to it, the renderer ` +
            "starts at root and walks children, so it would never draw; name it " +
            "from a parent's child, children or tabs",
        );
      }
    }
  }

  // Generated from this file so prompt and renderer cannot disagree; it rides a refusal, not
  // every round. An interactive surface draws both halves, so a refusal on one describes both.
  static describe({ inputs = false, workspace = false } = {}) {
    const names = inputs
      ? A2Catalog.VIEW.concat(A2Catalog.inputNames({ workspace }))
      : A2Catalog.VIEW;
    const lines = names.map(
      (name) => `  ${name}(${(A2Catalog.REQUIRED[name] || []).join(", ")})`,
    );
    if (inputs) {
      // The one thing the component list cannot say: what pressing a Button does
      // here, and that it stands in for the form's own OK.
      lines.push(
        '  a Button press answers the ask as {"action": "<event name>", ' +
          '"context": {…}, "answers": {…}} and replaces the OK, Cancel and ' +
          "Escape still decline",
      );
      if (workspace !== true) {
        lines.push(`  no FilePicker: ${A2Catalog.reason("FilePicker")}`);
      }
    }
    for (const [name, why] of Object.entries(A2Catalog.REFUSED)) {
      lines.push(`  no ${name}: ${why}`);
    }
    for (const [name, why] of Object.entries(A2Catalog.UNEVALUATED)) {
      lines.push(`  no ${name}(): ${why}`);
    }
    lines.push(`  functions: ${A2Catalog.FUNCTIONS.join(", ")}`);
    console.debug(LOG_PREFIX, `described ${names.length} components`);
    return lines.join("\n");
  }
}
