/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// One A2UI surface, the flat component list, data model and tab title, both
// envelope spellings read here.

import { A2Catalog } from "./catalog.js";
import { A2Values } from "./values.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2Surface {
  // An array, one message, or the JSONL stream the protocol's examples use. Null
  // when the text is not A2UI, so the caller falls back to words.
  static fromText(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) {
      return null;
    }
    const messages = A2Surface._messages(trimmed);
    return messages === null ? null : A2Surface.fromMessages(messages);
  }

  // The messages a text payload carries, however they are framed, the array a
  // caller applies message by message, or null when the text is not A2UI.
  static messagesIn(text) {
    return A2Surface._messages(String(text || "").trim());
  }

  static _messages(trimmed) {
    const whole = A2Surface._json(trimmed);
    if (whole !== null) {
      return Array.isArray(whole) ? whole : [whole];
    }
    // JSONL: one message per line, which is how a streamed surface arrives.
    const lines = trimmed
      .split("\n")
      .map((line) => A2Surface._json(line.trim()))
      .filter((one) => one !== null);
    return lines.length ? lines : null;
  }

  static _json(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  static fromMessages(messages) {
    const surface = new A2Surface();
    for (const message of messages || []) {
      surface.apply(message);
    }
    return surface;
  }

  constructor() {
    this.id = null;
    // Dot's tab label, read from the metadata the protocol reserves for
    // non-visual data (§5), "" when the payload carries none.
    this.title = "";
    this.catalogId = null;
    // id → its row, in wire order. The tree is only ever *read* through
    // `child`/`children`, exactly as the protocol defines it.
    this.components = new Map();
    this.model = {};
    this.deleted = false;
    // Whether a `createSurface` stood: create draws or replaces, an update-only payload merges.
    this.created = false;
  }

  // One envelope. Unknown keys are ignored rather than fatal: a message this app
  // does not draw (`callRendererFunction`) says nothing about the ones it does.
  apply(message) {
    if (!message || typeof message !== "object") {
      return this;
    }
    const version = String(message.version || "");
    if (version && !A2Catalog.VERSIONS.includes(version)) {
      console.warn(
        LOG_PREFIX,
        `a surface says version ${version}; this app reads ` +
          A2Catalog.VERSIONS.join(", "),
      );
    }
    if (message.createSurface) {
      this._create(message.createSurface);
    }
    if (message.updateComponents) {
      this._addressed(message.updateComponents);
      this._components(message.updateComponents);
    }
    if (message.updateDataModel) {
      this._addressed(message.updateDataModel);
      this._data(message.updateDataModel);
    }
    if (message.deleteSurface) {
      // A delete-only payload names the app it removes, so the chat can drop
      // that tab.
      this.id =
        (message.deleteSurface && message.deleteSurface.surfaceId) || this.id;
      this.deleted = true;
      this.components.clear();
      this.model = {};
    }
    return this;
  }

  _create(row) {
    this.created = true;
    this.id = row.surfaceId || this.id;
    this.catalogId = row.catalogId || null;
    // The tab label: `createSurface.metadata.title`, a Dot reading of a field upstream reserves.
    const metadata =
      row.metadata && typeof row.metadata === "object" ? row.metadata : null;
    const title =
      metadata && typeof metadata.title === "string"
        ? metadata.title.trim()
        : "";
    if (title) {
      this.title = title.slice(0, 60);
    }
    // The id is a string upstream, never fetched, the only verdict is asking for
    // a vocabulary these surfaces lack; components are checked by name either way.
    if (this.catalogId && this.catalogId !== A2Catalog.CATALOG_ID) {
      console.warn(
        LOG_PREFIX,
        `a surface asks for catalog ${this.catalogId}; surfaces draw ` +
          A2Catalog.CATALOG_ID,
      );
    }
    if (Array.isArray(row.components)) {
      this._components({ components: row.components });
    }
    if (row.dataModel && typeof row.dataModel === "object") {
      this.model = { ...row.dataModel };
    }
  }

  // An update names the app it addresses: with no createSurface the first
  // surfaceId stands, so surface_set updates land on the app they name; two names keep the first.
  _addressed(row) {
    const id =
      row && typeof row.surfaceId === "string" ? row.surfaceId.trim() : "";
    if (!id) {
      return;
    }
    if (!this.id) {
      this.id = id;
    } else if (this.id !== id) {
      console.warn(
        LOG_PREFIX,
        `an update names ${id}, the surface is ${this.id}, the first stands`,
      );
    }
  }

  // Adds or replaces entries in place; nested components are lifted, the wire stays flat.
  _components(row) {
    for (const component of A2Surface._lifted(row.components || [])) {
      const id = component && component.id;
      if (!id) {
        console.warn(LOG_PREFIX, "a component carries no id, dropped");
        continue;
      }
      this.components.set(id, component);
    }
  }

  // Lifts every nested child to the flat list, keeping its id or taking `parentId-cN`.
  static _lifted(rows) {
    const out = [];
    const taken = new Set();
    const walk = (row, parent, at) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        return row;
      }
      let id = typeof row.id === "string" ? row.id.trim() : "";
      if (!id && parent) {
        id = A2Surface._freeId(`${parent}-c${at}`, taken);
      }
      if (id) {
        taken.add(id);
      }
      const lifted = { ...row };
      if (id) {
        lifted.id = id;
      }
      out.push(lifted);
      if (Array.isArray(lifted.children)) {
        lifted.children = lifted.children.map((child, index) =>
          walk(child, id, index),
        );
      }
      const child = lifted.child;
      if (child && typeof child === "object" && !Array.isArray(child)) {
        lifted.child = walk(child, id, 0);
      }
      return id;
    };
    for (const [index, row] of (rows || []).entries()) {
      walk(row, "", index);
    }
    return out;
  }

  // An id that is not taken yet, a generated one steps aside for what stands.
  static _freeId(base, taken) {
    let id = base;
    let n = 2;
    while (taken.has(id)) {
      id = `${base}-${n}`;
      n += 1;
    }
    return id;
  }

  _data(row) {
    // v0.9.x deletes a key by **omitting** `value`; v1.0 says `"value": null`.
    const value = "value" in row ? row.value : null;
    A2Values.set(this.model, row.path === undefined ? "/" : row.path, value);
  }

  // The tree starts at `root`, per the protocol. A surface without one is a
  // failed call, and `A2Catalog.problems` is what says so.
  root() {
    return this.components.get("root") || null;
  }

  child(component) {
    const id = component && component.child;
    return typeof id === "string" ? this.components.get(id) || null : null;
  }

  children(component) {
    // `children` is the list, `child` the one reference; both name ids.
    const ids = Array.isArray(component && component.children)
      ? component.children
      : typeof (component || {}).child === "string"
        ? [component.child]
        : [];
    return ids
      .filter((id) => typeof id === "string")
      .map((id) => this.components.get(id) || null)
      .filter((one) => one !== null);
  }

  // A property, resolved against the data model as it stands right now.
  value(component, property, fallback = null) {
    return A2Values.resolve((component || {})[property], this.model, fallback);
  }

  // The pointer a control writes its answer to, or null when the property is a
  // literal, a literal is fixed text, not something the user answers into.
  pointer(component, property) {
    return A2Surface.pointerTo(component, property);
  }

  static pointerTo(component, property) {
    return A2Values.ref((component || {})[property]);
  }

  // The user's answer lands in the data model, where the action's `context` and
  // the popup's OK button both read it.
  write(component, property, value) {
    const pointer = A2Surface.pointerTo(component, property);
    if (pointer === null) {
      return false;
    }
    A2Values.set(this.model, pointer, value);
    return true;
  }

  // A control's live verdicts: whether its checks pass and whether it has an
  // answer at all (a "no" checkbox and a 0 are answers).
  checks(component) {
    return A2Values.passed(component, this.model);
  }

  // The `action`'s `context` resolved at press time, the value the user just
  // typed, not the one that was on the wire when the surface was drawn.
  context(component) {
    const action = (component || {}).action;
    const event = action && action.event ? action.event : action;
    if (!event || typeof event !== "object" || !event.name) {
      return null;
    }
    const context = {};
    for (const [key, value] of Object.entries(event.context || {})) {
      context[key] = A2Values.resolve(value, this.model, null);
    }
    return { name: String(event.name), context };
  }

  // The act a press reads when the control carries no `event` of its own: a one-press
  // picker committing with its label and the value it wrote.
  pressAction(component) {
    const own = this.context(component);
    if (own) {
      return own;
    }
    return {
      name:
        this.value(component, "label", "") ||
        (component || {}).id ||
        "a choice",
      context: { value: this.value(component, "value", null) },
    };
  }

  // A control's local act, the press runs a tool, its result lands in the data model, no
  // turn; null when malformed, so the press reads as event or nothing.
  localAction(component) {
    const action = (component || {}).action;
    const local = action && action.local;
    if (!local || typeof local !== "object") {
      return null;
    }
    const tool = String(local.tool || "").trim();
    if (!tool) {
      return null;
    }
    const args = local.args && typeof local.args === "object" ? local.args : {};
    const into =
      typeof local.into === "string" && local.into ? local.into : "/";
    return { tool, args, into };
  }

  problems({ inputs = false, existed = null, workspace = false } = {}) {
    return A2Catalog.problems(this.components, { inputs, existed, workspace });
  }

  // The controls the surface carries, in wire order, the one filter both the
  // interactive verdict and the ask form read.
  controls() {
    return [...this.components.values()].filter((one) =>
      A2Catalog.isControl((one || {}).component),
    );
  }

  // Interactive means it carries a control: the band draws inputs live, a press answers
  // as an action; the one verdict call, band and record share.
  interactive() {
    return this.controls().length > 0;
  }

  // The stored form for the chat's surface record and a visual's transcript entry, the flat
  // list in wire order and the model (§2's carve-out).
  toStored() {
    const stored = {
      id: this.id,
      catalogId: this.catalogId,
      components: Array.from(this.components.values()),
      model: this.model,
    };
    if (this.title) {
      stored.title = this.title;
    }
    return stored;
  }

  static fromStored(stored) {
    const surface = new A2Surface();
    if (!stored || typeof stored !== "object") {
      return surface;
    }
    surface.id = stored.id || null;
    surface.title = String(stored.title || "");
    surface.catalogId = stored.catalogId || null;
    for (const component of stored.components || []) {
      const id = component && component.id;
      if (id) {
        surface.components.set(id, component);
      }
    }
    surface.model = { ...(stored.model || {}) };
    return surface;
  }
}
