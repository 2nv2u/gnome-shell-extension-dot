/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The table's answers about itself: the wire (one meta entry per source, the direct ticks
// behind), the endpoint's view, the catalog, the popover's rows, the verbs and the shapes.

import { I18n } from "../i18n.js";
import { Assistant } from "./assistant.js";
import { NO_ARGS } from "./schema.js";
import { SurfaceTools } from "./surface/tools.js";
import { SystemTools } from "./system/tools.js";

// The meta entry's vocabulary: `list` answers the source's tools, `run` calls
// the one `tool` names; the names live in the answer, not the definition.
export const LIST_ACTION = "list";
export const RUN_ACTION = "run";
export const RUN_PREFIX = "run_";

export class ToolViews {
  // The table's state, read at answer time, so a rebuild reaches the next one.
  constructor(table) {
    this.table = table;
  }

  // -- the meta entries: one entry per source, no tool names in it, so the
  // prompt's head cannot move, the whole trade.

  // The escape hatch: `tools.meta: false` puts every tool back on the wire,
  // one-entry dispatch is a model's judgement, and a worse backend must be switchable.
  metaMode() {
    return (this.table.config.tools || {}).meta !== false;
  }

  // Tools the user lifts onto the wire as their own definition: `config.tools.direct`
  //, bare names, a list or a map; absence (or not `true`) stays staged.
  directNames() {
    const direct = (this.table.config.tools || {}).direct;
    const names = Array.isArray(direct)
      ? direct
      : Object.entries(direct || {})
          .filter(([, on]) => on === true)
          .map(([name]) => name);
    return new Set(names.map((name) => String(name)));
  }

  // A `direct: true` definition rides the wire unless unticked, the stored `false`
  // is its exception, since absence means the staged many.
  directDefaults() {
    const marked = new Set();
    for (const tools of this.table._catalog.values()) {
      for (const tool of tools || []) {
        if (tool.direct === true) {
          marked.add(String(tool.name));
        }
      }
    }
    const direct = (this.table.config.tools || {}).direct;
    for (const [name, on] of Object.entries(direct || {})) {
      if (on === false) {
        marked.delete(String(name));
      }
    }
    return marked;
  }

  // Whether this tool rides the wire as its own definition, the user's tick in
  // meta mode, every tool flat; what the status popover marks.
  #directVisible(name) {
    return !this.metaMode() || this.#directOn(name);
  }

  // The one verdict, a tick the user made, or the definition's own default.
  #directOn(name) {
    return this.table._direct.has(name) || this.table._directDefault.has(name);
  }

  // The source's one definition, **no tool names, no descriptions**: the same
  // bytes everywhere keep the prompt's prefix valid.
  #metaEntry(service) {
    const title = ToolViews.SERVICE_TITLES[service] || service;
    return {
      type: "function",
      function: {
        name: service,
        description:
          `${title}, action=${LIST_ACTION} answers every tool this offers and ` +
          `what each one takes, action=${RUN_ACTION} with tool set to one of ` +
          `those names calls it, args carries that tool's own arguments`,
        parameters: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: [LIST_ACTION, RUN_ACTION],
              description: "list to see what is here, run to call one of them",
            },
            tool: {
              type: "string",
              description: "the tool to run, named exactly as list names it",
            },
            args: {
              type: "object",
              description:
                "that tool's own arguments, a JSON object, exactly as it takes " +
                "them; never an encoded string",
            },
          },
          required: ["action"],
        },
      },
    };
  }

  // The source's tools and shapes as one text answer, complete, not short: with
  // the names out of the definition this is the only place they exist, one round.
  listTools(service) {
    const tools = this.table._services.get(service) || [];
    if (!tools.length) {
      return `Error: ${service} offers no tools right now`;
    }
    const lines = [
      `${service}: ${tools.length} tools, call action=${RUN_ACTION} with tool ` +
        "set to one of these names and args set to that tool's arguments",
    ];
    for (const tool of tools) {
      lines.push(`${tool.name}, ${tool.description || ""}`);
      const shape = ToolViews.shapeOf(tool);
      if (shape) {
        lines.push(`  takes ${shape}`);
      }
    }
    return lines.join("\n");
  }

  // A tool's parameters as one line: `name: type`, enum values, array item type,
  // required names in a tail, a fraction of the Schema, enough to call.
  static shapeOf(tool) {
    const schema = tool.parameters || {};
    const props = schema.properties || {};
    const required = schema.required || [];
    const parts = [];
    for (const [key, one] of Object.entries(props)) {
      let type = one.type || "any";
      if (type === "array" && one.items && one.items.type) {
        type = `${type} of ${one.items.type}`;
      }
      const values =
        one.enum && one.enum.length ? ` (${one.enum.join("|")})` : "";
      parts.push(`${key}: ${type}${values}`);
    }
    if (!parts.length) {
      return "";
    }
    const need = required.length ? `, required: ${required.join(", ")}` : "";
    return `${parts.join(", ")}${need}`;
  }

  // The OpenAI-shaped table for the model: one entry per source with the direct
  // tools appended behind, or one per tool when the config asks for the old shape.
  definitions() {
    if (!this.metaMode()) {
      return this.#flatDefinitions();
    }
    const out = [];
    const direct = [];
    for (const [service, tools] of this.table._services) {
      let staged = 0;
      for (const tool of tools) {
        if (this.#directOn(tool.name)) {
          direct.push(this.#definitionOf(service, tool));
        } else {
          staged += 1;
        }
      }
      // The source keeps its entry only while something is behind it, a lifted
      // tool is already on the wire; dispatch is untouched either way.
      if (staged) {
        out.push(this.#metaEntry(service));
      }
    }
    // Appended, never interleaved: the source entries are the prompt's head and
    // cannot move, so promotion costs the tail alone.
    return out.concat(direct);
  }

  // One tool as its own definition: the flat table's row, and what a tool the
  // user offered directly adds beside the source entries.
  #definitionOf(service, tool) {
    return {
      type: "function",
      function: {
        name: `${service}::${tool.name}`,
        description: tool.description || "",
        parameters: tool.parameters || NO_ARGS,
      },
    };
  }

  // Every tool as its own definition, what the model saw before the sources were
  // staged, and what `tools.meta: false` puts back.
  #flatDefinitions() {
    const out = [];
    for (const [service, tools] of this.table._services) {
      for (const tool of tools) {
        out.push(this.#definitionOf(service, tool));
      }
    }
    return out;
  }

  // The same table for the /mcp endpoint: flat, every name carrying its service,
  // a dot separator, since MCP names are confined to `A-Za-z0-9._-` (SEP-986).
  endpointTools() {
    const out = [];
    for (const [service, tools] of this.table._services) {
      for (const tool of tools) {
        out.push({
          name: `${service}.${tool.name}`,
          description: tool.description || "",
          parameters: tool.parameters || NO_ARGS,
        });
      }
    }
    return out;
  }

  // Every tool this app implements, whatever the policy says, the page's rows,
  // `bytes` being what one definition costs every round.
  catalog() {
    const out = [];
    for (const [service, tools] of this.table._catalog) {
      for (const tool of tools) {
        out.push({
          service: service,
          name: tool.name,
          description: tool.description || "",
          bytes: JSON.stringify(this.#definitionOf(service, tool)).length,
          // A fact about the definition: whether the row asks to be on the wire
          // by default; the tick is that plus the user's exception.
          direct: tool.direct === true,
        });
      }
    }
    return out;
  }

  // Rows for the status popover: every family on, the catalog's tools whatever this chat
  // decided — a denied tool stays listed so its verdict can be taken back — plus the pool's.
  serverStatus() {
    const rows = [];
    for (const service of this.table._local) {
      if (this.table._off.has(service)) {
        continue;
      }
      const tools = (this.table._catalog.get(service) || []).filter(
        (tool) => !this.table._blocked.has(`${service}::${tool.name}`),
      );
      if (!tools.length) {
        continue;
      }
      rows.push({
        // The row is named as the preferences name the family, not the wire key; the labels
        // are display text, translated here, the meta entry's own description stays the wire's.
        name: I18n._(ToolViews.SERVICE_NAMES[service] || service),
        // The wire key beside the label: the popover's glyph lookup reads it
        // (toolFormat.js keys the icons by the wire name, never the label).
        service: service,
        type: "in-process",
        target: I18n._(ToolViews.SERVICE_TITLES[service] || service),
        description: I18n._(ToolViews.SERVICE_DESCRIPTIONS[service] || ""),
        online: true,
        enabled: true,
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description || "",
          direct: this.#directVisible(tool.name),
        })),
      });
    }
    // The pool's rows get the same bare-name verdict, as a fresh object, the
    // pool owns what its session reports.
    for (const server of this.table._mcp ? this.table._mcp.status() : []) {
      rows.push({
        ...server,
        tools: (server.tools || []).map((tool) => ({
          ...tool,
          direct: this.#directVisible(tool.name),
        })),
      });
    }
    return rows;
  }

  // What each service this process implements is called in the popover.
  static SERVICE_TITLES = {
    assistant: Assistant.TITLE,
    surface: SurfaceTools.TITLE,
    gnome: "GNOME desktop tools",
    system: SystemTools.TITLE,
    workspace: "Workspace file tools",
  };

  // The name each in-process family is called, the preferences' own family labels
  // (src/prefs/tools.js BUILTIN_SOURCES), so both pages name a family the same way.
  static SERVICE_NAMES = {
    assistant: "Assistant",
    surface: "Surfaces",
    gnome: "GNOME Shell",
    system: "System",
    workspace: "Workspace",
  };

  // What each family is, for the popover's hover — the Tools page's own family
  // descriptions (src/prefs/tools.js BUILTIN_SOURCES), mirrored so both read the same.
  static SERVICE_DESCRIPTIONS = {
    assistant: "Dot's own window, its chats, and asking the user",
    surface:
      "The surfaces above the conversation, the model draws them " +
      "with surface_set",
    gnome:
      "Built into Dot, windows, workspaces, screenshots, the " +
      "clipboard, the accessibility tree, applications and power",
    system:
      "The machine itself: state, storage, devices, services, " +
      "the journal, updates and processes",
    workspace: "Files Dot reads and writes in this chat's own workspace folder",
  };
}
