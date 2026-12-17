/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// What a name this table does not have answers: the closest names from every source,
// the miss paying for the next round inside itself; ToolTable holds one.

import { ToolCall } from "./call.js";
import { LIST_ACTION, RUN_ACTION, ToolViews } from "./views.js";

// How many names a failed call may suggest, and the penalty for a name from
// another source. Three: enough to pick from, short enough to read once.
const MAX_SUGGESTIONS = 3;
const CROSS_SOURCE = 2;

export class ToolMiss {
  // The table's services, read at miss time.
  constructor(table) {
    this.table = table;
  }

  // -- a name this table does not have: a miss pays for the next round inside
  // itself, closest names, every source searched.

  // The words in a name, lower-cased and split on every separator the families
  // use: `window_move_to_workspace` is [window, move, to, workspace].
  static #words(name) {
    return String(name)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 1);
  }

  // Levenshtein, the plain quadratic walk: names are a couple of dozen
  // characters, a few hundred cells per candidate, nothing to optimise.
  static #distance(a, b) {
    let row = [];
    for (let i = 0; i <= b.length; i++) {
      row.push(i);
    }
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) {
        next.push(
          Math.min(
            next[j - 1] + 1,
            row[j] + 1,
            row[j - 1] + (a[j - 1] === b[j - 1] ? 0 : 1),
          ),
        );
      }
      row = next;
    }
    return row[b.length];
  }

  // How close a written name is to one this table has (`{score, distance}` or
  // null), in the order the mistakes come, tiers.
  static #closeness(want, have) {
    const a = ToolMiss.#words(want);
    const b = ToolMiss.#words(have);
    if (!a.length || !b.length) {
      return null;
    }
    const x = a.join("");
    const y = b.join("");
    const distance = ToolMiss.#distance(x, y);
    if (x === y) {
      return { score: 0, distance: 0 };
    }
    const shared = a.filter((word) => b.includes(word));
    if (shared.length === Math.min(a.length, b.length)) {
      return { score: 1, distance };
    }
    if (x.includes(y) || y.includes(x)) {
      return { score: 2, distance };
    }
    if (a[0] === b[0]) {
      return { score: 3, distance };
    }
    const room = y.length >= 8 ? 3 : y.length >= 5 ? 2 : 1;
    return distance <= room ? { score: 4, distance } : null;
  }

  // Every candidate, the addressed source first (`service` null = whole name): a
  // match elsewhere pays `CROSS_SOURCE`, an exact name sorts to the front.
  #near(service, bare) {
    const rows = [];
    for (const [name, tools] of this.table._services) {
      for (const tool of tools || []) {
        const close = ToolMiss.#closeness(bare, tool.name);
        if (close === null) {
          continue;
        }
        rows.push({
          service: name,
          tool: tool,
          exact: tool.name === bare,
          same: name === service,
          score: close.score + (name === service ? 0 : CROSS_SOURCE),
          distance: close.distance,
        });
      }
    }
    rows.sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        a.score - b.score ||
        Number(b.same) - Number(a.same) ||
        a.distance - b.distance ||
        a.tool.name.length - b.tool.name.length ||
        a.tool.name.localeCompare(b.tool.name),
    );
    return rows.slice(0, MAX_SUGGESTIONS);
  }

  // The candidates in the `list` answer's shape, name, purpose, arguments, the
  // shape the caller composes its next call from; `flat` folds source into name.
  #candidateRows(rows, service, flat) {
    const lines = [];
    let cross = false;
    for (const row of rows) {
      const other = service !== null && row.service !== service;
      cross = cross || other;
      const label =
        flat || other ? `${row.service}::${row.tool.name}` : row.tool.name;
      lines.push(`  ${label}, ${row.tool.description || ""}`);
      const shape = ToolViews.shapeOf(row.tool);
      if (shape) {
        lines.push(`    takes ${shape}`);
      }
    }
    if (!flat && cross) {
      lines.push(
        `  (a name with a source in front of it is that source's entry: ` +
          `action=${RUN_ACTION} with tool set to the name after "::")`,
      );
    }
    return lines;
  }

  // The line a miss opens with: an exact name in another source is the right
  // name at the wrong door, say which, or the model corrects what was right.
  #missLine(first, bare, near) {
    if (near.length && near[0].exact) {
      return `${first}: that name is one of ${near[0].service}`;
    }
    return `${first}: did you mean`;
  }

  // The answer to a meta call whose `tool` slot holds a name this source does not
  // have.
  unknownTool(service, bare) {
    const near = this.#near(service, bare);
    if (!near.length) {
      return `Error: ${service} has no tool "${bare}": ${LIST_ACTION} answers what it has`;
    }
    return [
      this.#missLine(`Error: ${service} has no tool "${bare}"`, bare, near),
      ...this.#candidateRows(near, service, false),
    ].join("\n");
  }

  // The same mistake in the other slot: the tool's name where the verb belongs.
  // Same candidates; the tail says which slot it belongs in.
  unknownAction(service, action) {
    const near = this.#near(service, action);
    if (!near.length) {
      return (
        `Error: ${service} has no action "${action}": ${LIST_ACTION} answers ` +
        `its tools, ${RUN_ACTION} with tool set to one of those names calls one`
      );
    }
    const rows = this.#candidateRows(near, service, false);
    rows.push(
      `  (that name is not an action: ${RUN_ACTION} with tool set to it)`,
    );
    return [
      this.#missLine(
        `Error: ${service} has no action "${action}"`,
        action,
        near,
      ),
      ...rows,
    ].join("\n");
  }

  // A call naming a whole tool this table lacks (flat table, a direct name, an
  // MCP `tools/call`): same candidates, every row qualified, no `list` to fall back.
  unknownName(name) {
    const parts = ToolCall.split(name);
    const near = this.#near(parts.service || null, parts.bare);
    if (!near.length) {
      return `Error: unknown tool: ${name}`;
    }
    return [
      this.#missLine(`Error: unknown tool: ${name}`, parts.bare, near),
      ...this.#candidateRows(near, parts.service || null, true),
    ].join("\n");
  }
}
