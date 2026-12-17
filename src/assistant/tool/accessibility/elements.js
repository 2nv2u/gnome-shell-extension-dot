/* =============================================================================================================
	Dot
=================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
================================================================================================================= */

// The AT-SPI2 element registry + tree helpers, spoken over the a11y bus. A
// node is an object reference {name, path} as GetChildren answers them; the
// ids the tools hand out are snapshot tokens over those references, a stale
// one asks for a re-fetch (tree/find register them here).

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { AtspiBus } from "./bus.js";

const LOG_PREFIX = "dot-tools-accessibility:";
const BUS_TIMEOUT = 3000;

export class AtspiElements {
  static MAX_NODES = 1500;
  static MAX_DEPTH = 30;
  static DEFAULT_DEPTH = 12;
  static INLINE_TEXT = 200; // text inlined into tree/find rows
  static MAX_TEXT = 5000; // get_text result cap
  static MAX_FIND = 50;
  // Every node is a main-loop round trip, so findFocus is bounded by
  // nodes visited, not depth, it looks through every application first.
  static MAX_FOCUS_NODES = 3000;

  // The desktop root and its owner, the interfaces the reads use, and the
  // screen coordinate space (CoordType.SCREEN).
  static ROOT = "/org/a11y/atspi/accessible/root";
  static REGISTRY = "org.a11y.atspi.Registry";
  static ACCESSIBLE = "org.a11y.atspi.Accessible";
  static COMPONENT = "org.a11y.atspi.Component";
  static TEXT = "org.a11y.atspi.Text";
  static ACTION = "org.a11y.atspi.Action";
  static EDITABLE_TEXT = "org.a11y.atspi.EditableText";
  static SCREEN = 0;

  // The states the tools report and their protocol values — stable AT-SPI2
  // constants, hardcoded so the client owes no library for them.
  static STATE_VALUES = {
    checked: 4,
    enabled: 8,
    expandable: 9,
    expanded: 10,
    focusable: 11,
    focused: 12,
    selected: 23,
    showing: 25,
    visible: 30,
  };

  static _nodes = new Map();
  static _nextId = 0;

  // -- the wire --

  // One method call on the a11y bus; the reply's tuple value. deepUnpack
  // opens the reply tuple, and these replies carry no nested variant boxes.
  static #method(name, path, iface, method, params, replyType) {
    const conn = AtspiBus.connect();
    if (!conn) {
      throw new Error("the accessibility bus is not connected");
    }
    const reply = conn.call_sync(
      name,
      path,
      iface,
      method,
      params,
      replyType,
      Gio.DBusCallFlags.NONE,
      BUS_TIMEOUT,
      null,
    );
    return reply.deepUnpack()[0];
  }

  // A property read: the (v) reply's value, the inner variant opened.
  static #property(ref, iface, name) {
    const conn = AtspiBus.connect();
    if (!conn) {
      throw new Error("the accessibility bus is not connected");
    }
    const reply = conn.call_sync(
      ref.name,
      ref.path,
      "org.freedesktop.DBus.Properties",
      "Get",
      new GLib.Variant("(ss)", [iface, name]),
      new GLib.VariantType("(v)"),
      Gio.DBusCallFlags.NONE,
      BUS_TIMEOUT,
      null,
    );
    // `Get` answers `(v)` and only recursiveUnpack() opens the box — the
    // reading `desktop/sessionBus.js` uses for the same call.
    return reply.recursiveUnpack()[0];
  }

  // -- element id registry --

  static nodeId(ref) {
    AtspiElements._nextId += 1;
    const nodeId = `a${AtspiElements._nextId}`;
    AtspiElements._nodes.set(nodeId, ref);
    return nodeId;
  }

  static node(nodeId) {
    const ref = AtspiElements._nodes.get(String(nodeId));
    if (ref === undefined || ref === null) {
      throw new Error(
        `unknown element id '${nodeId}', run accessibility_tree or ` +
          "accessibility_find first (ids do not survive a re-fetch)",
      );
    }
    return ref;
  }

  // -- element reads --

  static roleOf(ref) {
    return String(
      AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.ACCESSIBLE,
        "GetRoleName",
        null,
        new GLib.VariantType("(s)"),
      ) || "",
    );
  }

  static nameOf(ref) {
    return String(AtspiElements.#property(ref, AtspiElements.ACCESSIBLE, "Name") || "");
  }

  static statesOf(ref) {
    const values =
      AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.ACCESSIBLE,
        "GetState",
        null,
        new GLib.VariantType("(au)"),
      ) || [];
    const found = [];
    for (const [name, value] of Object.entries(AtspiElements.STATE_VALUES)) {
      if (values.includes(value)) {
        found.push(name);
      }
    }
    return found;
  }

  static hasState(ref, name) {
    return AtspiElements.statesOf(ref).includes(name);
  }

  // The element's screen rectangle, null when it has no Component interface.
  // The reply is the invocation tuple around the (iiii) out-arg: ((iiii)).
  static rect(ref) {
    try {
      const extents = AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.COMPONENT,
        "GetExtents",
        new GLib.Variant("(u)", [AtspiElements.SCREEN]),
        new GLib.VariantType("((iiii))"),
      );
      if (!extents) {
        return null;
      }
      return {
        x: extents[0],
        y: extents[1],
        width: extents[2],
        height: extents[3],
      };
    } catch (e) {
      return null;
    }
  }

  // The element's text, or null when it has no Text interface / too long.
  static textOf(ref, limit = AtspiElements.INLINE_TEXT) {
    try {
      const count = Number(
        AtspiElements.#method(
          ref.name,
          ref.path,
          AtspiElements.TEXT,
          "GetCharacterCount",
          null,
          new GLib.VariantType("(i)"),
        ) || 0,
      );
      if (count <= 0) {
        return "";
      }
      if (limit !== null && count > limit) {
        return null;
      }
      return String(
        AtspiElements.#method(
          ref.name,
          ref.path,
          AtspiElements.TEXT,
          "GetText",
          new GLib.Variant("(ii)", [0, -1]),
          new GLib.VariantType("(s)"),
        ) || "",
      );
    } catch (e) {
      return null;
    }
  }

  static actionNames(ref) {
    try {
      const count = Number(
        AtspiElements.#method(
          ref.name,
          ref.path,
          AtspiElements.ACTION,
          "GetNActions",
          null,
          new GLib.VariantType("(i)"),
        ) || 0,
      );
      const names = [];
      for (let i = 0; i < count; i++) {
        names.push(
          String(
            AtspiElements.#method(
              ref.name,
              ref.path,
              AtspiElements.ACTION,
              "GetActionName",
              new GLib.Variant("(i)", [i]),
              new GLib.VariantType("(s)"),
            ) || "",
          ),
        );
      }
      return names;
    } catch (e) {
      return [];
    }
  }

  // The whole text of an element, the get_text tool's read.
  static fullText(ref) {
    return String(
      AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.TEXT,
        "GetText",
        new GLib.Variant("(ii)", [0, AtspiElements.MAX_TEXT]),
        new GLib.VariantType("(s)"),
      ) || "",
    );
  }

  // Press an element's action, the activate tool's act; true when it took.
  static doAction(ref, index) {
    return (
      AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.ACTION,
        "DoAction",
        new GLib.Variant("(i)", [index]),
        new GLib.VariantType("(b)"),
      ) === true
    );
  }

  static actionCount(ref) {
    try {
      return Number(
        AtspiElements.#method(
          ref.name,
          ref.path,
          AtspiElements.ACTION,
          "GetNActions",
          null,
          new GLib.VariantType("(i)"),
        ) || 0,
      );
    } catch (e) {
      return 0;
    }
  }

  static actionName(ref, index) {
    try {
      return String(
        AtspiElements.#method(
          ref.name,
          ref.path,
          AtspiElements.ACTION,
          "GetActionName",
          new GLib.Variant("(i)", [index]),
          new GLib.VariantType("(s)"),
        ) || "",
      );
    } catch (e) {
      return "";
    }
  }

  // Fill a text field by element, the set_text tool's act; true when it took.
  static setText(ref, text) {
    return (
      AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.EDITABLE_TEXT,
        "SetTextContents",
        new GLib.Variant("(s)", [String(text || "")]),
        new GLib.VariantType("(b)"),
      ) === true
    );
  }

  static row(ref, withText = true) {
    const row = {
      id: AtspiElements.nodeId(ref),
      role: AtspiElements.roleOf(ref),
      name: AtspiElements.nameOf(ref),
    };
    const states = AtspiElements.statesOf(ref);
    if (states.length) {
      row.states = states;
    }
    const rect = AtspiElements.rect(ref);
    if (rect) {
      row.rect = rect;
    }
    if (withText) {
      const text = AtspiElements.textOf(ref);
      if (text) {
        row.text = text;
      }
    }
    const actions = AtspiElements.actionNames(ref);
    if (actions.length) {
      row.actions = actions;
    }
    return row;
  }

  // -- tree walking --

  static apps() {
    try {
      return AtspiElements.children({
        name: AtspiElements.REGISTRY,
        path: AtspiElements.ROOT,
      });
    } catch (e) {
      return [];
    }
  }

  static children(ref) {
    const pairs =
      AtspiElements.#method(
        ref.name,
        ref.path,
        AtspiElements.ACCESSIBLE,
        "GetChildren",
        null,
        new GLib.VariantType("(a(so))"),
      ) || [];
    return pairs.map(([name, path]) => ({
      name: String(name),
      path: String(path),
    }));
  }

  static parent(ref) {
    try {
      const pair = AtspiElements.#property(ref, AtspiElements.ACCESSIBLE, "Parent");
      return pair && pair[0] ? { name: String(pair[0]), path: String(pair[1]) } : null;
    } catch (e) {
      return null;
    }
  }

  // One tree row with children; null when focusable_only filters it out.
  static build(ref, depth, focusableOnly, counter) {
    counter.count += 1;
    const row = AtspiElements.row(ref);
    const children = [];
    if (depth > 0) {
      for (const child of AtspiElements.children(ref)) {
        if (counter.count >= AtspiElements.MAX_NODES) {
          break;
        }
        const sub = AtspiElements.build(child, depth - 1, focusableOnly, counter);
        if (sub !== null) {
          children.push(sub);
        }
      }
    }
    if (
      focusableOnly &&
      !(row.states || []).includes("focusable") &&
      !children.length
    ) {
      return null;
    }
    if (children.length) {
      row.children = children;
    }
    return row;
  }

  static findFocus() {
    const budget = { visited: 0 };
    for (const app of AtspiElements.apps()) {
      const found = AtspiElements.searchState(
        app,
        "focused",
        AtspiElements.MAX_DEPTH,
        budget,
      );
      if (found !== null) {
        return found;
      }
      if (budget.visited >= AtspiElements.MAX_FOCUS_NODES) {
        console.debug(
          LOG_PREFIX,
          "focus search stopped at",
          AtspiElements.MAX_FOCUS_NODES,
          "nodes",
        );
        return null;
      }
    }
    return null;
  }

  static searchState(ref, name, depth, budget = { visited: 0 }) {
    budget.visited += 1;
    if (budget.visited > AtspiElements.MAX_FOCUS_NODES) {
      return null;
    }
    if (AtspiElements.hasState(ref, name)) {
      return ref;
    }
    if (depth <= 0) {
      return null;
    }
    for (const child of AtspiElements.children(ref)) {
      const found = AtspiElements.searchState(child, name, depth - 1, budget);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }

  // The frame/window an element belongs to (for focused=true roots).
  static topLevel(ref) {
    let current = ref;
    for (;;) {
      const parent = AtspiElements.parent(current);
      if (parent === null) {
        return current;
      }
      let role = "";
      try {
        role = AtspiElements.roleOf(parent);
      } catch (e) {
        role = "";
      }
      if (role === "application" || role === "desktop frame") {
        return current;
      }
      current = parent;
    }
  }

  // Nodes matching role / name / contained text, with their rows.
  static findMatches(roots, role, name, textContains) {
    const matches = [];
    const walk = (ref, depth) => {
      if (matches.length >= AtspiElements.MAX_FIND || depth <= 0) {
        return;
      }
      const rowRole = AtspiElements.roleOf(ref).toLowerCase();
      const rowName = AtspiElements.nameOf(ref).toLowerCase();
      let ok = (!role || rowRole === role) && (!name || rowName.includes(name));
      if (ok && textContains) {
        const text = (
          AtspiElements.textOf(ref, null) || ""
        ).toLowerCase();
        ok = text.includes(textContains) || rowName.includes(textContains);
      }
      if (ok) {
        matches.push(AtspiElements.row(ref));
      }
      for (const child of AtspiElements.children(ref)) {
        if (matches.length >= AtspiElements.MAX_FIND) {
          return;
        }
        walk(child, depth - 1);
      }
    };
    for (const root of roots) {
      walk(root, AtspiElements.MAX_DEPTH);
    }
    return matches;
  }
}
