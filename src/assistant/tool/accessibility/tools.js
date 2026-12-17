/* =============================================================================================================
	Dot
=================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
================================================================================================================= */

// The six accessibility tools: their definitions, their one asking, and
// the handlers over the element layer — every read or act on another
// app's UI goes through the gate, one wording for the concern.

import { AtspiBus } from "./bus.js";
import { AtspiElements } from "./elements.js";

// All six read or drive another application's UI, so all six ask, one
// wording: the concern is one, what Dot may do in a user's app.
const ASK = {
  ask: [
    "Use the accessibility interface?",
    "Dot wants to read or drive another app's UI.",
  ],
};

const NO_ATSPI =
  "Error: accessibility is unavailable, the accessibility bus " +
  "(org.a11y.Bus) does not answer in this session";
const EMPTY =
  "(no application exposes an accessibility tree, assistive technology " +
  "may be disabled)";

export class AccessibilityTools {
  // Guard shared by every tool; false means the tools answer NO_ATSPI.
  static async ready() {
    return AtspiBus.available();
  }

  static limit(value, defaultValue, maximum) {
    const parsed = parseInt(value, 10);
    if (Number.isNaN(parsed)) {
      return defaultValue;
    }
    return Math.max(1, Math.min(parsed, maximum));
  }

  // [{name, description, parameters, ask, handler}], the shape the
  // tool table consumes. App-local over the a11y bus, no shell extension.
  definitions() {
    return [
      {
        name: "accessibility_tree",
        description:
          "Read an application's UI as the accessibility tree: id, role, " +
          "name, states, screen rect and text per element. window: an " +
          "element id to root at (from this tool or get_focus); focused: " +
          "root at the focused element's window; focusable: only " +
          "interactive elements. Prefer this over screenshots + pixel " +
          "clicks for driving apps.",
        parameters: {
          type: "object",
          properties: {
            window: {
              type: "string",
              description: "Element id of a frame/window to root at",
            },
            focused: {
              type: "boolean",
              description: "Root at the focused element's window",
            },
            depth: { type: "integer", description: "Default 12" },
            focusable: {
              type: "boolean",
              description: "Only focusable elements and their branches",
            },
          },
        },
        ...ASK,
        handler: (args) => AccessibilityTools.tree(args),
      },
      {
        name: "accessibility_find",
        description:
          "Find UI elements by role (e.g. 'push button', 'text', 'frame'), " +
          "name, or contained text, across all applications, or inside one " +
          "window id. Returns the matching elements with their ids.",
        parameters: {
          type: "object",
          properties: {
            role: { type: "string" },
            name: { type: "string", description: "Name substring" },
            text_contains: { type: "string" },
            window: {
              type: "string",
              description: "Element id of a frame/window to search in",
            },
          },
        },
        ...ASK,
        handler: (args) => AccessibilityTools.find(args),
      },
      {
        name: "accessibility_activate",
        description:
          "Activate an element by id, presses a button, toggles a " +
          "checkbox, follows a link. More reliable than clicking " +
          "coordinates.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "string" },
            action: {
              type: "string",
              description: "Action name when the element has several",
            },
          },
          required: ["id"],
        },
        ...ASK,
        handler: (args) => AccessibilityTools.activate(args),
      },
      {
        name: "accessibility_get_text",
        description:
          "Read the full text of an element by id (labels, entries, documents).",
        parameters: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Element id from a previous call",
            },
          },
          required: ["id"],
        },
        ...ASK,
        handler: (args) => AccessibilityTools.getText(args),
      },
      {
        name: "accessibility_set_text",
        description:
          "Replace the text of an editable element by id, the reliable " +
          "way to fill forms and text fields.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "string" },
            text: { type: "string" },
          },
          required: ["id", "text"],
        },
        ...ASK,
        handler: (args) => AccessibilityTools.setText(args),
      },
      {
        name: "accessibility_get_focus",
        description:
          "Which UI element currently has keyboard focus (role, name, screen rect).",
        parameters: { type: "object", properties: {} },
        ...ASK,
        handler: () => AccessibilityTools.getFocus(),
      },
    ];
  }

  static async tree(args) {
    if (!(await AccessibilityTools.ready())) {
      return NO_ATSPI;
    }
    const elements = AtspiElements;
    // A window id that is not one we issued is a usage error, said as it is:
    // the bus is answering, the id is just not ours. The walk below is where a
    // real bus failure would surface.
    let windowRef = null;
    if (args.window !== undefined && args.window !== null) {
      try {
        windowRef = elements.node(args.window);
      } catch (e) {
        return `Error: ${e.message}`;
      }
    }
    try {
      const depth = AccessibilityTools.limit(
        args.depth,
        elements.DEFAULT_DEPTH,
        elements.MAX_DEPTH,
      );
      let roots;
      if (windowRef !== null) {
        roots = [windowRef];
      } else if (Boolean(args.focused)) {
        const focus = elements.findFocus();
        if (focus === null) {
          // Either nothing has focus or the search ran out of its budget (see
          // MAX_FOCUS_NODES), either way the window id is the way in.
          return (
            "(no focused element, root at a window id from " +
            "accessibility_find, or drop 'focused')"
          );
        }
        roots = [elements.topLevel(focus)];
      } else {
        roots = elements.apps();
      }
      if (!roots.length) {
        return EMPTY;
      }
      const counter = { count: 0 };
      const focusableOnly = Boolean(args.focusable);
      const trees = [];
      for (const root of roots) {
        const row = elements.build(root, depth, focusableOnly, counter);
        if (row !== null) {
          trees.push(row);
        }
      }
      if (!trees.length) {
        return "(nothing matched, try focusable=false or a larger depth)";
      }
      const out = { elements: trees };
      if (counter.count >= elements.MAX_NODES) {
        out.truncated =
          `tree truncated at ${elements.MAX_NODES} elements, narrow with ` +
          "window, focused or depth";
      }
      return JSON.stringify(out, null, 2);
    } catch (e) {
      return `Error: the accessibility bus stopped answering: ${e.message}`;
    }
  }

  static async find(args) {
    if (!(await AccessibilityTools.ready())) {
      return NO_ATSPI;
    }
    const elements = AtspiElements;
    const role = String(args.role || "")
      .trim()
      .toLowerCase();
    const name = String(args.name || "")
      .trim()
      .toLowerCase();
    const textContains = String(args.text_contains || "")
      .trim()
      .toLowerCase();
    if (!role && !name && !textContains) {
      return "Error: give at least one of role, name, text_contains";
    }
    // The window id resolves first: an id that is not ours is a usage error,
    // said as it is, not as a bus failure.
    let roots;
    if (args.window !== undefined && args.window !== null) {
      try {
        roots = [elements.node(args.window)];
      } catch (e) {
        return `Error: ${e.message}`;
      }
    }
    try {
      if (roots === undefined) {
        roots = elements.apps();
      }
      const matches = elements.findMatches(roots, role, name, textContains);
      if (!matches.length) {
        return "(no element matches)";
      }
      return JSON.stringify(matches, null, 2);
    } catch (e) {
      return `Error: the accessibility bus stopped answering: ${e.message}`;
    }
  }

  // Click/press an element by id, more reliable than coordinates.
  static async activate(args) {
    if (!(await AccessibilityTools.ready())) {
      return NO_ATSPI;
    }
    let ref;
    try {
      ref = AtspiElements.node(args.id);
      const count = AtspiElements.actionCount(ref);
      if (!count) {
        return "Error: this element has no actions, try a child element";
      }
      let index = 0;
      if (args.action) {
        const wanted = String(args.action).toLowerCase();
        for (let i = 0; i < count; i++) {
          if (AtspiElements.actionName(ref, i).toLowerCase() === wanted) {
            index = i;
            break;
          }
        }
      }
      const name = AtspiElements.actionName(ref, index) || "action";
      if (!AtspiElements.doAction(ref, index)) {
        return `Error: '${name}' failed on this element`;
      }
      return `activated '${AtspiElements.nameOf(ref) || name}' via '${name}'`;
    } catch (e) {
      return `Error: ${e.message}`;
    }
  }

  static async getText(args) {
    if (!(await AccessibilityTools.ready())) {
      return NO_ATSPI;
    }
    try {
      const ref = AtspiElements.node(args.id);
      const text = AtspiElements.fullText(ref);
      return text || "(empty)";
    } catch (e) {
      return `Error: ${e.message}`;
    }
  }

  // Fill a text field by element, the reliable form-fill path.
  static async setText(args) {
    if (!(await AccessibilityTools.ready())) {
      return NO_ATSPI;
    }
    try {
      const ref = AtspiElements.node(args.id);
      return AtspiElements.setText(ref, args.text)
        ? "ok"
        : "Error: the application refused the text";
    } catch (e) {
      return `Error: ${e.message}`;
    }
  }

  // The element that currently has keyboard focus.
  static async getFocus() {
    if (!(await AccessibilityTools.ready())) {
      return NO_ATSPI;
    }
    try {
      const focus = AtspiElements.findFocus();
      if (focus === null) {
        return "(no focused element)";
      }
      return JSON.stringify(AtspiElements.row(focus), null, 2);
    } catch (e) {
      return `Error: ${e.message}`;
    }
  }
}
