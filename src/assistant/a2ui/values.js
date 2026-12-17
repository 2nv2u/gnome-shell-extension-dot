/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// A surface's values: the JSON Pointer and both binding spellings of A2UI's data
// half, plus the functions.

import GLib from "gi://GLib";

const LOG_PREFIX = "dot-a2ui:";

export class A2Values {
  // The binding, as written on the wire: v1.0 says `@path`, v0.9.x says `path`.
  // One reader for both, so the rest of the app never asks which arrived.
  static ref(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    const pointer = value["@path"] !== undefined ? value["@path"] : value.path;
    return typeof pointer === "string" ? A2Values.normalize(pointer) : null;
  }

  // A function call in place of a value, `{"@call": …}` in v1.0, `call` in
  // v0.9.x; one reader for both, the same rule as the `@path` binding.
  static call(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    const name = value["@call"] !== undefined ? value["@call"] : value.call;
    return typeof name === "string" ? { ...value, call: name } : null;
  }

  // `/a/b` and `a/b` mean the same place; "" and "/" are the root.
  static normalize(pointer) {
    return String(pointer || "").replace(/^\/+|\/+$/g, "");
  }

  static split(pointer) {
    const clean = A2Values.normalize(pointer);
    return clean ? clean.split("/") : [];
  }

  // What sits at a pointer, or undefined. A missing step is missing: the
  // renderer draws nothing rather than inventing a word for it.
  static get(model, pointer) {
    let node = model;
    for (const step of A2Values.split(pointer)) {
      if (node === null || node === undefined) {
        return undefined;
      }
      node = Array.isArray(node) ? node[Number(step)] : node[step];
    }
    return node;
  }

  // Writes at a pointer, creating the objects the path needs; `null` deletes the
  // key (v1.0's shape), and writing at the root replaces the model's contents.
  static set(model, pointer, value) {
    const steps = A2Values.split(pointer);
    if (!steps.length) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const key of Object.keys(model)) {
          delete model[key];
        }
        Object.assign(model, value);
      }
      return model;
    }
    let node = model;
    for (const step of steps.slice(0, -1)) {
      if (!node[step] || typeof node[step] !== "object") {
        node[step] = {};
      }
      node = node[step];
    }
    const last = steps[steps.length - 1];
    if (value === null) {
      delete node[last];
    } else {
      node[last] = value;
    }
    return model;
  }

  // A literal as sent, a binding as the model holds it, a call as its function
  // answers, unresolved falls back, so one broken path never takes a widget down.
  static resolve(value, model, fallback = null) {
    const pointer = A2Values.ref(value);
    if (pointer !== null) {
      const found = A2Values.get(model, pointer);
      return found === undefined ? fallback : found;
    }
    const call = A2Values.call(value);
    if (call) {
      return A2Values.evaluate(call, model, fallback);
    }
    return value === undefined ? fallback : value;
  }

  // Every argument resolved before the function sees it, arguments are
  // properties too, so they can be bindings or nested calls.
  static evaluate(call, model, fallback = null) {
    const name = call["@call"] !== undefined ? call["@call"] : call.call;
    const args = {};
    for (const [key, arg] of Object.entries(call.args || {})) {
      args[key] = A2Values.resolve(arg, model, null);
    }
    const fn = A2Values.FUNCTIONS[name];
    if (!fn) {
      console.warn(LOG_PREFIX, `no function ${name} is drawn here`);
      return fallback;
    }
    let answer;
    try {
      answer = fn(args, model);
    } catch (e) {
      // A payload the renderer cannot compute is a blank, never a thrown build:
      // the model's text is untrusted input like any other.
      console.warn(LOG_PREFIX, `function ${name} failed: ${e.message}`);
      return fallback;
    }
    if (answer === undefined) {
      console.warn(LOG_PREFIX, `function ${name} answered nothing`);
      return fallback;
    }
    return answer;
  }

  static text(value) {
    if (value === undefined || value === null) {
      return "";
    }
    if (Array.isArray(value)) {
      return value.join(", ");
    }
    if (typeof value === "boolean") {
      return value ? "yes" : "no";
    }
    return String(value);
  }

  // A `ChoicePicker`'s value: a string list, or a bare string for one choice, one
  // reader, so a pre-tick and a live selection cannot disagree.
  static list(value) {
    if (Array.isArray(value)) {
      return value.map(String).filter((one) => one);
    }
    if (value === undefined || value === null) {
      return [];
    }
    const one = String(value).trim();
    return one ? [one] : [];
  }

  // Every check must pass (`@checks`/`checks`, both spellings); a check naming no
  // `value` asks the component's own bound value.
  static passed(component, model) {
    const row = component || {};
    const checks = row["@checks"] !== undefined ? row["@checks"] : row.checks;
    if (!Array.isArray(checks) || !checks.length) {
      return true;
    }
    const pointer = A2Values.ref((component || {}).value);
    const own =
      pointer === null ? (component || {}).value : A2Values.get(model, pointer);
    for (const check of checks) {
      const call = A2Values.call(
        check && check.condition ? check.condition : check,
      );
      if (!call) {
        continue;
      }
      const args = { value: own, ...(call.args || {}) };
      if (!A2Values.evaluate({ ...call, args }, model, false)) {
        return false;
      }
    }
    return true;
  }

  // A date read without a date library: `Date.parse` takes the ISO 8601 forms a
  // model writes, GLib formats the instant.
  static #iso(stamp) {
    const ms = Date.parse(String(stamp || ""));
    if (!Number.isFinite(ms)) {
      return null;
    }
    return GLib.DateTime.new_from_unix_local(Math.floor(ms / 1000));
  }

  static CHECKS = ["required", "regex", "length", "numeric", "email"];

  // This app's reading of the catalog's functions: the argument **names** are ours
  // and the prompt block states them, upstream's differ across versions.
  static FUNCTIONS = {
    // Braces take this call's arguments, `${}` a path in the data model; a
    // `${call(...)}` is left as written.
    formatString: ({ template, value, ...args }, model = {}) => {
      const line = A2Values.text(template !== undefined ? template : value);
      const filled = line.replace(/\{(\w+)\}/g, (_match, key) =>
        A2Values.text(args[key]),
      );
      return filled.replace(/\$\{([^{}]*)\}/g, (one, expr) => {
        const asked = String(expr).trim();
        if (!asked || asked.includes("(")) {
          return one;
        }
        return A2Values.text(
          args[asked] !== undefined ? args[asked] : A2Values.get(model, asked),
        );
      });
    },
    formatNumber: ({ value, decimals = 0 }) => {
      const number = Number(value);
      return Number.isFinite(number)
        ? number.toFixed(Math.max(0, Number(decimals)))
        : "";
    },
    formatCurrency: ({ value, currency = "", decimals = 2 }) => {
      const number = Number(value);
      if (!Number.isFinite(number)) {
        return "";
      }
      const spaces = /\s/.test(currency) ? " " : "";
      return `${currency}${spaces}${number.toFixed(Math.max(0, Number(decimals)))}`;
    },
    // ISO 8601 in, a human line out. `format` is honoured only as strftime, the
    // protocol's ICU patterns would need a translator this app has no reason to carry.
    formatDate: ({ value, format = "" }) => {
      const stamp = String(value || "");
      const when = A2Values.#iso(stamp);
      if (!when) {
        return stamp;
      }
      if (String(format).includes("%")) {
        return when.format(String(format)) || "";
      }
      return when.format("%x %H:%M") || "";
    },
    // No plural-rules table, so one or other, and `count` is read too, the name
    // this app's own catalog states (`pluralize(count, one, other)`).
    pluralize: ({ count, value, one = "", other = "" }) =>
      Number(count !== undefined ? count : value) === 1
        ? String(one)
        : String(other),
    required: ({ value }) => {
      if (Array.isArray(value)) {
        return value.length > 0;
      }
      return (
        value !== undefined && value !== null && String(value).trim() !== ""
      );
    },
    regex: ({ value, pattern }) => {
      try {
        return new RegExp(String(pattern || "")).test(A2Values.text(value));
      } catch (e) {
        console.warn(LOG_PREFIX, `a check's regex is broken: ${e.message}`);
        return false;
      }
    },
    length: ({ value, min, max }) => {
      const size = Array.isArray(value)
        ? value.length
        : A2Values.text(value).length;
      if (min !== undefined && min !== null && size < Number(min)) {
        return false;
      }
      if (max !== undefined && max !== null && size > Number(max)) {
        return false;
      }
      return true;
    },
    // A number, and its range if the check names one, the protocol's `numeric`
    // is a range check, not a "is this a number" check.
    numeric: ({ value, min, max }) => {
      const number = Number(value);
      if (value === "" || !Number.isFinite(number)) {
        return false;
      }
      if (min !== undefined && min !== null && number < Number(min)) {
        return false;
      }
      if (max !== undefined && max !== null && number > Number(max)) {
        return false;
      }
      return true;
    },
    email: ({ value }) =>
      /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(A2Values.text(value)),
    and: (args) => A2Values.#every(args, (one) => A2Values.#bool(one)),
    or: (args) => A2Values.#every(args, (one) => A2Values.#bool(one), true),
    not: ({ value }) => !A2Values.#bool(value),
  };

  // A function's arguments arrive either as a named map or, as `and`/`or` are
  // written in the protocol's own examples, as one `values` list.
  static #every(args, test, any = false) {
    const list = Array.isArray(args && args.values)
      ? args.values
      : Object.values(args || {});
    return any ? list.some(test) : list.every(test);
  }

  // The protocol's coercion (v1.0 "DynamicBoolean and CheckRule Coercion"): a
  // ValidationResult answers `valid`, the words `true`/`false` answer, else false.
  static #bool(value) {
    if (typeof value === "boolean") {
      return value;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return typeof value.valid === "boolean" ? value.valid : false;
    }
    if (typeof value === "string") {
      const one = value.trim().toLowerCase();
      return one === "true";
    }
    if (typeof value === "number") {
      return Number.isFinite(value) && value !== 0;
    }
    return false;
  }
}
