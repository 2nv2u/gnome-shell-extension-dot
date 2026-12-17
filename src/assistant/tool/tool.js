/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat's tool table, services assembled and gated by one policy, a source offered
// as one meta entry; the table's answers about itself live in views.js and miss.js.

import { SurfaceTools } from "./surface/tools.js";
import { Assistant } from "./assistant.js";
import { ToolCall } from "./call.js";
import { PermissionGate } from "./permissions.js";
import { AccessibilityTools } from "./accessibility/tools.js";
import { ClipboardTools } from "./clipboard.js";
import { DesktopTools } from "./desktop/tools.js";
import { SystemTools } from "./system/tools.js";
import { MediaTools } from "./media.js";
import { ShellTools } from "./shell.js";
import { WorkspaceTools } from "./workspace/tools.js";
import { ToolMiss } from "./miss.js";
import { LIST_ACTION, RUN_ACTION, RUN_PREFIX, ToolViews } from "./views.js";

// One chat's view of every tool, behind that chat's PermissionGate.
export class ToolTable {
  constructor({ window, mcp, config = {}, workspace = null, blocked = [] }) {
    this._window = window;
    // The pool of external MCP servers (mcp/pool.js), shared by every chat,
    // one connection per server, not one per table.
    this._mcp = mcp;
    this.config = config || {};
    // The chat's workspace folder (ChatStore.workspaceDir), the only place the
    // `workspace` family can reach; null with no chat, so those tools error.
    this._workspace = workspace;
    // Rows this chat never offers, a scheduled journal's absence, not a `deny`
    //; not config, so a push must not restore them.
    this._blocked = new Set(blocked || []);
    // The owning ChatSession, set after the table exists, the region tool
    // reaches it through a getter, at call time.
    this.media = null;
    // The gate's cancel check, armed by the owning ChatSession, a modal belongs
    // to its own turn, so a global "turn running" check would dismiss it.
    this.gate = new PermissionGate(window, this.config);
    // A confirmation's decision rebuilds the table: a denied tool leaves what
    // the model is offered, not just the next call refused.
    this.gate.onChange = () => this.refresh();
    this._services = new Map();
    this._byName = new Map();
    this._off = new Set();
    // Which sources are offered as one meta entry, the entry never names the
    // source's tools, so its bytes are the same on every rebuild.
    this._meta = new Set();
    // Which tools ride the wire as definitions of their own: the user's ticks
    // (`tools.direct`, keyed by bare name) and the definitions that ask.
    this._direct = new Set();
    this._directDefault = new Set();
    // The answers about the table live in their own files: the wire, the
    // catalog and the popover's rows, what a miss says; this dispatches.
    this.views = new ToolViews(this);
    this.miss = new ToolMiss(this);
    this.refresh();
  }

  setPolicy(permissions) {
    this.config.permissions = permissions || {};
    this.gate.setPolicy(this.config.permissions);
    this.refresh();
  }

  // The workspace folder, re-armed when a stored chat is restored, the table is
  // built with a fresh id, the manifest the real one.
  setWorkspace(directory) {
    this._workspace = directory || null;
    this.refresh();
  }

  // The whole tool config as it stands (permissions, the tool families, the
  // shell capability), a preferences switch has to reach existing chats too.
  setConfig(config) {
    this.config = { ...this.config, ...(config || {}) };
    this.gate.setPolicy(this.config.permissions || {});
    // The question clock is a preference too: a settings change reaches a chat
    // that is already open, rather than only the next one.
    this.gate.setPopupTimeout(this.config.popup_timeout);
    this.refresh();
  }

  // Whether this table is a scheduled journal's: the rows its chat may never
  // reach are what say so (`blocked`, above).
  get scheduled() {
    return this._blocked.size > 0;
  }

  // Whether a family is offered to this chat's table: the switch on and the ceiling
  // clear; a service reads this at call time, so a config re-push reaches an open chat.
  familyOn(service) {
    return !this._off.has(service);
  }

  // Rebuilds the table: this process's services plus the pool's connected servers,
  // each replaced wholesale, a denied tool leaves what the model is offered.
  refresh() {
    this._services = new Map();
    this._byName = new Map();
    this._catalog = new Map();
    this._local = new Set();
    this._off = new Set();
    // The families this process implements, each on its switch: `assistant`,
    // `gnome`, `system` and `surface` default on; `workspace` **off**, the family
    // that writes files.
    const families = this.config.tools || {};
    this.#addLocal(
      "assistant",
      new Assistant(this._window, this).definitions(),
      families.assistant !== false,
    );
    this.#addLocal("gnome", this.#gnomeTools(), families.gnome !== false);
    this.#addLocal(
      "system",
      new SystemTools().definitions(),
      families.system !== false,
    );
    this.#addLocal(
      "surface",
      new SurfaceTools(this._window, this).definitions(),
      // The panel's own family, switchable off like any other; on by default,
      // the call is gated, and the worst it does is draw a panel.
      families.surface !== false,
    );
    this.#addLocal(
      "workspace",
      new WorkspaceTools(this._workspace).definitions(),
      // The family switch, and this chat's own ceiling: a scheduled journal has
      // no folder to write into (§3).
      families.workspace === true && !this._blocked.has("workspace"),
    );
    for (const [service, tools] of this.#serverServices()) {
      this.#addService(service, tools);
    }
    // Which sources are behind a meta entry right now, from the live table: one
    // whose tools are all denied offers nothing, meta entry included.
    this._meta = new Set(this.views.metaMode() ? this._services.keys() : []);
    // Membership only: `#runMeta` still answers a lifted tool, so lifting costs
    // nothing; the one map holds both defaults, a tick lifts, `false` restores.
    this._direct = this.views.directNames();
    this._directDefault = this.views.directDefaults();
  }

  // The gnome family: the shell half only when the extension exported its shell
  // service; the app-local halves always.
  #gnomeTools() {
    const tools = [];
    if (this.config.shell) {
      tools.push(...new ShellTools().definitions());
    }
    tools.push(...new DesktopTools(this._window, this).definitions());
    tools.push(...new ClipboardTools().definitions());
    // The chat's own captures, read back: app-local, the pixels are already
    // here or in the chat's folder, so it works with the shell service off.
    tools.push(...new MediaTools(() => this.media).definitions());
    // The accessibility tree, read and driven over the a11y bus's D-Bus
    // interfaces directly — libatspi is not loaded, so the in-process walk
    // cannot segfault (tool/accessibility/).
    tools.push(...new AccessibilityTools().definitions());
    return tools;
  }

  // A service this process implements (shown `in-process` in the popover);
  // `offered` off is catalogued but not registered, its rows stay editable.
  #addLocal(service, tools, offered = true) {
    this._local.add(service);
    this.#addService(service, tools, offered);
  }

  #addService(service, tools, offered = true) {
    // The unfiltered rows for the preferences page: a denied tool or off family
    // is out of the model's table but stays listed, switchable.
    this._catalog.set(service, tools || []);
    if (!offered) {
      this._off.add(service);
      return;
    }
    const allowed = (tools || []).filter(
      (tool) =>
        this.gate.mode(tool) !== "deny" &&
        !this._blocked.has(`${service}::${tool.name}`),
    );
    if (!allowed.length) {
      return;
    }
    this._services.set(service, allowed);
    for (const tool of allowed) {
      this._byName.set(`${service}::${tool.name}`, {
        service: service,
        tool: tool,
      });
    }
  }

  // External MCP servers: the pool owns the connections, this lists and forwards;
  // rows ride its cache (`refresh()` is synchronous), a late one re-refreshes via CHANGED.
  #serverServices() {
    const grouped = new Map();
    for (const tool of this._mcp ? this._mcp.tools() : []) {
      const service = tool.server || "mcp";
      if (!grouped.has(service)) {
        grouped.set(service, []);
      }
      grouped.get(service).push({
        name: tool.name,
        description: tool.description || "",
        parameters: tool.parameters || {},
        handler: (args) => this.#serverCall(service, tool.name, args),
      });
    }
    return grouped;
  }

  async #serverCall(service, name, args) {
    const answer = await this._mcp.call(service, name, args);
    // The pool answers in this app's own shape, so an external server's capture
    // follows the same path as the shell's.
    return {
      result: answer.result ?? "",
      images: answer.images || [],
      success: answer.success !== false,
    };
  }

  // The tool a meta call addresses, or null: both forms accepted whatever the
  // enum said, `run_<tool>` and `run` with the name in `tool`.
  #target(service, args) {
    const action = String(args.action || "");
    if (action === RUN_ACTION) {
      return String(args.tool || "") || null;
    }
    if (!action.startsWith(RUN_PREFIX)) {
      return null;
    }
    return String(action.slice(RUN_PREFIX.length)) || null;
  }

  // Denied resolves from the catalog so the gate refuses with a reason; **blocked**
  // must not, past the gate to a scheduled round.
  #metaTarget(service, bare) {
    if (
      this._blocked.has(`${service}::${bare}`) ||
      this._blocked.has(service)
    ) {
      return null;
    }
    const offered = this._byName.get(`${service}::${bare}`);
    if (offered) {
      return offered;
    }
    const catalogued = (this._catalog.get(service) || []).find(
      (tool) => tool.name === bare,
    );
    return catalogued ? { service: service, tool: catalogued } : null;
  }

  // How a call reads in the record: the tool it dispatches to, `list` the source
  // alone; `source`/`list` feed the note row's circle (window/turn/notes.js).
  resolve(name, args) {
    if (!this._meta.has(name)) {
      return { name: name, arguments: args, source: null, list: false };
    }
    const action = String((args && args.action) || "");
    if (action === LIST_ACTION) {
      return { name: name, arguments: {}, source: name, list: true };
    }
    const bare = this.#target(name, args || {});
    if (bare === null) {
      return { name: name, arguments: args, source: name, list: false };
    }
    return {
      name: `${name}::${bare}`,
      arguments: this.#innerArgs(args),
      source: name,
      list: false,
    };
  }

  // The meta call's inner arguments, however written: an object, or the wire's
  // double-encoded JSON string. Unparseable is `{}` here, `#runMeta` answers the break.
  #innerArgs(args) {
    const verdict = ToolCall.parsed(args ? args.args : undefined);
    return verdict.ok ? verdict.value : {};
  }

  // How many tools the source offers now, read live, the marker is written at
  // call time and the model compares it to the count it read a round ago.
  #toolCount(service) {
    return (this._services.get(service) || []).length;
  }

  // The line a replaced tool list leaves behind: the table owns the wording, the
  // chat the history, what was there and how to get it back.
  static droppedText(service, count) {
    return (
      `[${service}: ${count} tool definitions dropped, ` +
      `action=${LIST_ACTION} answers them again]`
    );
  }

  // The meta door's broken `args`: an encoded string that does not parse; the call
  // never ran, naming the string mistake and the object shape breaks the retry loop.
  static brokenArgs() {
    return (
      "Error: your args are not valid JSON, the call was not run and the tool " +
      "never saw them. You wrote them as one encoded string; write the object " +
      "itself, not a string of it: " +
      '{"action": "run", "tool": "<name>", "args": { … }}'
    );
  }

  // The direct door's broken arguments: the wire's own blob, malformed. The
  // model writes JSON into it, there is no object door on the wire.
  static brokenArguments() {
    return (
      "Error: your arguments are not valid JSON, the call was not run. Write " +
      "them as one valid JSON object, `{ … }`, exactly as the tool's definition " +
      "takes them."
    );
  }

  // Runs a meta call: `list` answers the source, `run` (or a bare `run_<tool>`)
  // goes through the gate exactly as a direct call would.
  async #runMeta(service, args, origin) {
    const action = String(args.action || "");
    if (action === LIST_ACTION) {
      return {
        result: this.views.listTools(service),
        success: true,
        evict: service,
        evictText: ToolTable.droppedText(service, this.#toolCount(service)),
      };
    }
    const bare = this.#target(service, args);
    if (bare === null) {
      // `run` with nothing named is a missing name, not an unknown action,
      // "no action run" would send the model back to what it wrote correctly.
      if (action === RUN_ACTION) {
        // Name the source's tools here, or the model spends a round on `list`;
        // the names are one line, so they ride the history without an eviction.
        const names = (this._services.get(service) || [])
          .map((tool) => tool.name)
          .join(", ");
        return {
          result: names
            ? `Error: ${service} needs tool set to one of its tool names: ${names}`
            : `Error: ${service} needs tool set to one of its tool names, ` +
              `${LIST_ACTION} answers them`,
          success: false,
        };
      }
      return { result: this.miss.unknownAction(service, action), success: false };
    }
    const found = this.#metaTarget(service, bare);
    if (found === null) {
      return { result: this.miss.unknownTool(service, bare), success: false };
    }
    // The inner arguments read however the model wrote them; a string that does not
    // parse is answered as broken JSON, not run on `{}` — the model would retry the same shape.
    const verdict = ToolCall.parsed(args ? args.args : undefined);
    if (!verdict.ok && typeof (args || {}).args === "string") {
      return { result: ToolTable.brokenArgs(), success: false };
    }
    const inner = verdict.ok ? verdict.value : {};
    const answer = await this.gate.run(found.tool, inner, origin);
    if (answer && found.tool.capture && answer.images && answer.images.length) {
      answer.capture = true;
    }
    // A failed call answers with the shape it wanted, the definition carries no
    // arguments; a **refusal** is not: the tool never ran.
    if (
      answer &&
      answer.success === false &&
      !answer.refused &&
      typeof answer.result === "string"
    ) {
      const shape = ToolViews.shapeOf(found.tool);
      if (shape) {
        answer.result = `${answer.result}\n${service}::${bare} takes ${shape}`;
      }
    }
    answer.evict = service;
    answer.evictText = ToolTable.droppedText(service, this.#toolCount(service));
    return answer;
  }

  // Runs one tool by its prefixed name; an unambiguous bare name still resolves.
  // A miss answers `Error: …`, a reopened chat has only this text to tint from.
  async call(name, args, origin) {
    if (this._meta.has(name)) {
      return this.#runMeta(name, args || {}, origin);
    }
    // The wire's own arguments blob broke: `{_raw}` would reach the handler and the tool
    // would answer for arguments it was never given, say the JSON broke (`ToolCall.args`).
    if (args && typeof args._raw === "string") {
      return { result: ToolTable.brokenArguments(), success: false };
    }
    const found = this.#find(name);
    if (found === null) {
      return { result: this.miss.unknownName(name), success: false };
    }
    const answer = await this.gate.run(found.tool, args, origin);
    // The capture flag keeps a crop from replacing the screen it came from, the
    // chat keeps the newest capture for the region tool.
    if (found.tool.capture && answer && answer.images && answer.images.length) {
      answer.capture = true;
    }
    return answer;
  }

  #find(name) {
    if (this._byName.has(name)) {
      return this._byName.get(name);
    }
    // The endpoint calls by its own form (`gnome.screenshot`); split off the
    // service and look up the chat's prefixed key.
    const parts = ToolCall.split(name);
    if (parts.service) {
      const wire = this._byName.get(`${parts.service}::${parts.bare}`);
      if (wire) {
        return wire;
      }
    }
    for (const entry of this._byName.values()) {
      if (entry.tool.name === name) {
        return entry;
      }
    }
    return null;
  }

  // The four readers of the table stay its own names, delegates into the views:
  // every caller keeps one table, the answers live in views.js.
  definitions() {
    return this.views.definitions();
  }

  endpointTools() {
    return this.views.endpointTools();
  }

  catalog() {
    return this.views.catalog();
  }

  serverStatus() {
    return this.views.serverStatus();
  }
}
