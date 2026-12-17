/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The settings seam between shell and app: settings read into the `initialize` config and
// pushed, and the app's reports write back quietly (a settings change restarts it mid-turn).

import {
  LLMModel,
  AMBIENT_INTERVAL_MIN,
  AMBIENT_INTERVAL_MAX,
} from "../interface.js";
import { Secrets } from "./secrets.js";
import * as Utils from "./utils.js";

const LOG_PREFIX = "dot-extension:";

// When the shell checks the app it reached is the one it hosts, before the app's
// own 3 s fallback, so the log pair says which half failed.
const HOSTED_CHECK_DELAY = 1500;

export class SettingsBridge {
  // The assistant: its settings, its strip's live mode, its bus proxy and the
  // quiet write its extension offers.
  constructor(assistant) {
    this.assistant = assistant;
    // The legacy keys' move runs here and the first push waits for it: a key
    // must never ride the wire empty while its plaintext copy is still there.
    this._migrating = this._migrateModelKeys();
  }

  // The one-time move of plaintext keys out of `llm-models` into the keyring:
  // the raw rows, a key cleared only once its store answered, the rewrite quiet
  // (a settings change restarts the extension). A row whose
  // key could not be stored keeps its plaintext, the fill reads it as it came.
  async _migrateModelKeys() {
    let rows;
    try {
      rows = JSON.parse(this.assistant.settings.get_string("llm-models"));
    } catch (e) {
      console.warn(LOG_PREFIX, "llm-models is not valid JSON, no keys to move");
      return;
    }
    if (!Array.isArray(rows)) {
      return;
    }
    let moved = 0;
    for (const row of rows) {
      if (!row || typeof row !== "object" || !row.apiKey) {
        continue;
      }
      if (await Secrets.set(row.id, row.apiKey)) {
        row.apiKey = "";
        moved += 1;
      }
    }
    if (!moved) {
      return;
    }
    this.assistant.extension.setStringQuietly(
      "llm-models",
      JSON.stringify(rows),
    );
    console.log(
      LOG_PREFIX,
      `${moved} model API key(s) moved to the keyring, llm-models holds none`,
    );
  }

  // One value behind its own guard, a schema lacking a key throws, and the failure
  // costs that value alone; the app merges, so absence means "keep what you have".
  _configValue(config, name, read) {
    try {
      config[name] = read();
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `the '${name}' preference could not be read,`,
        e.message,
        ", not sending it",
      );
    }
  }

  // `tool-direct` travels as the user's exception-only map, non-boolean entries
  // are dropped, reading as the default.
  _directTools() {
    const map = this._jsonMap("tool-direct");
    const direct = {};
    for (const [name, on] of Object.entries(map)) {
      if (on === true || on === false) {
        direct[name] = on;
      }
    }
    return direct;
  }

  // The `initialize` config, split out so a build that gives up part-way still
  // ends in a push (`_pushConfig`).
  _initializeConfig(config) {
    // The system prompt, verbatim from the schema; the assistant's name is a
    // constant, not a preference.
    this._configValue(config, "system_prompt", () =>
      this.assistant.settings.get_string("system-prompt"),
    );
    // Drop-down mode is the LIVE state, not the preference, and always sent, the
    // app merges, so an absent key leaves it stuck in the turned-off mode.
    config["dropdown"] = this.assistant.strip._dropdown;
    // …and the preference beside it, only the app can tell which decision is
    // newer; without the key the switch did nothing.
    this._configValue(config, "dropdown_preference", () =>
      this.assistant.settings.get_boolean("dropdown-mode"),
    );
    // The see-through look, a plain boolean like `dropdown`, the app merges, so
    // an absent key keeps the look the switch just turned off.
    this._configValue(config, "transparent", () =>
      this.assistant.settings.get_boolean("window-transparent"),
    );
    // The idle timeout in minutes (0 never), the app owns the clock; the answer
    // comes back as `chat_state`.
    this._configValue(config, "idle_timeout", () =>
      this.assistant.settings.get_int("idle-timeout"),
    );
    // The tool families; `shell` is not a preference, it says whether this process
    // exported the service, how a standalone run degrades.
    this._configValue(config, "tools", () => ({
      gnome: this.assistant.settings.get_boolean("tools-gnome"),
      // The machine's own family, beside the desktop's: on by default, gated
      // reads and acts, none of it writes the machine.
      system: this.assistant.settings.get_boolean("tools-system"),
      assistant: this.assistant.settings.get_boolean("tools-assistant"),
      // The panel's own family, beside the assistant's: on by default, like the
      // call it offers, gated, and the worst it does is draw a panel.
      surface: this.assistant.settings.get_boolean("tools-surface"),
      // The one family that writes files: off in both directions.
      workspace: this.assistant.settings.get_boolean("tools-workspace"),
      // …and which tools the model gets as definitions of its own, exception-only,
      // like `permissions`.
      direct: this._directTools(),
    }));
    // Beside the family map, and only when that map was readable: the two are one
    // decision, and an app told `tools` without `shell` is contradicted next round.
    if (config["tools"]) {
      config["shell"] = config["tools"].gnome;
    }
    // The workspace link, one section, the name meaning nothing without the
    // switch; the app owns the link.
    this._configValue(config, "workspace", () => ({
      link: this.assistant.settings.get_boolean("workspace-link"),
      name: this.assistant.settings.get_string("workspace-link-name"),
    }));
    // `tool-permissions`, allow/deny only, no entry means ask, so what is sent is
    // what is left.
    this._configValue(config, "permissions", () => {
      let policy = {};
      try {
        policy = JSON.parse(this.assistant.settings.get_string("tool-permissions")) || {};
      } catch (e) {
        console.warn(LOG_PREFIX, "tool-permissions is not JSON:", e.message);
      }
      const permissions = {};
      for (const tool of Object.keys(policy)) {
        if (policy[tool] === "allow" || policy[tool] === "deny") {
          permissions[tool] = policy[tool];
        }
      }
      return permissions;
    });
    // The turn's circles, one section: the source glyphs, each keyed by the bare
    // name, a source's entry what its tools fall back to.
    this._configValue(config, "icons", () => ({
      sources: this._jsonMap("source-icons"),
    }));
    // MCP: what Dot *serves*. The families it *has* are the `tools`
    // section above; external servers live as JSON in `mcp-servers`.
    this._configValue(config, "mcp", () => ({
      local_server: this.assistant.settings.get_boolean("mcp-local-server"),
      port: this.assistant.settings.get_int("mcp-port"),
      key: this.assistant.settings.get_string("mcp-key"),
      servers: this._mcpServers(),
    }));
    // Engines and models, the list is that family's whole config, and the app
    // waits for it before its first chat.
    this._configValue(config, "llm", () => ({
      models: LLMModel.parse(this.assistant.settings.get_string("llm-models")),
    }));
    this._configValue(config, "tts", () => ({
      engine: this.assistant.settings.get_string("engine-tts"),
      voice: this.assistant.settings.get_string("tts-voice"),
    }));
    this._configValue(config, "stt", () => ({
      engine: this.assistant.settings.get_string("engine-stt"),
    }));
    // How long a question waits before being taken away, one value for both kinds,
    // because a form standing with nobody in front holds the whole turn.
    this._configValue(config, "popup_timeout", () =>
      this.assistant.settings.get_int("popup-timeout"),
    );
    // The scheduled questions, rows travel as raw JSON, the app owns their shape;
    // off in both directions.
    this._configValue(config, "ambient", () => ({
      enabled: this.assistant.settings.get_boolean("ambient-enabled"),
      tasks: this.assistant.settings.get_string("ambient-tasks"),
      quiet: this._jsonMap("ambient-quiet"),
      // How many rounds of the journal it keeps, a plain number beside the
      // rows, because it is one decision about the log, not a field of a question.
      keep: this.assistant.settings.get_int("ambient-keep"),
    }));
  }

  // Each model row's key read from the store for the push: the row's own field
  // is empty at rest (the keyring holds it), a legacy plaintext key rides as it
  // came when the migration's store failed, so the wire works either way.
  async _fillModelKeys(config) {
    const llm = config["llm"];
    if (!llm || !Array.isArray(llm.models)) {
      return;
    }
    llm.models = await Secrets.fill(llm.models);
  }

  // The push, which runs even when the build gave up part-way: what makes the app
  // hosted is the call arriving at all. The model keys ride
  // from the keyring, never from dconf, so the migration lands and the rows are
  // filled before the call goes out; a key that cannot be read costs its row
  // alone, the push still arrives.
  async _pushConfig(config) {
    try {
      await this._migrating;
      await this._fillModelKeys(config);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        "the model keys could not be read, the push goes without them:",
        e.message,
      );
    }
    // What the app was told about itself, MESSAGE, not debug: the shell's writer
    // throws INFO away, and this is the only line saying the push happened.
    const tools = config["tools"] || {};
    // What did not arrive says `not sent`, not the key's would-be value, a line
    // reading "off" blames the switch for a schema that carries no such key.
    const said = (value, on, off) =>
      value === undefined ? "not sent" : value ? on : off;
    console.log(
      LOG_PREFIX,
      "initialize: drop-down",
      said(config["dropdown"], "on", "off"),
      ", background",
      said(config["transparent"], "see-through", "solid"),
      ", gnome tools",
      said(tools.gnome, "on", "off"),
      ", system tools",
      said(tools.system, "on", "off"),
      ", idle timeout",
      config["idle_timeout"] === undefined
        ? "not sent"
        : `${config["idle_timeout"]} min`,
      ", models",
      ((config["llm"] || {}).models || []).length,
    );
    const pushed = this.assistant.dbus.proxy.initializeRemote(JSON.stringify(config));
    // A refusal is the whole report: the app on the bus predates this build, and the
    // bus refuses against the old signature before any of its code runs.
    if (pushed && pushed.catch) {
      pushed.catch((e) =>
        console.warn(LOG_PREFIX, "the app refused initialize:", e.message),
      );
    }
    // Timed, not chained on the reply: a refused and an unanswered push are both
    // checked, and PropertiesChanged can land after the reply.
    Utils.Timer.run(HOSTED_CHECK_DELAY, () => this._verifyHosted());
  }

  // The one line that answers "the assistant came up as a plain window" from the
  // shell's side, with no debug flags and no restart.
  _verifyHosted() {
    // Read the proxy before `running`, that getter dereferences it, and a teardown
    // can cancel the timer in either order.
    const proxy = this.assistant.dbus.proxy;
    if (!proxy || !this.assistant.running) return;
    const hosted = proxy.hosted;
    if (hosted === true) return;
    if (typeof hosted !== "boolean") {
      console.warn(
        LOG_PREFIX,
        "the assistant on the bus carries no `hosted` property, it is running",
        "an older build than this extension: quit it (panel menu, or its own",
        "window) and let the extension start the one it ships",
      );
      return;
    }
    console.warn(
      LOG_PREFIX,
      "initialize was answered but the app still reports hosted=false, the",
      "window on screen is not this extension's assistant",
    );
  }

  // "For all chats", written quietly, a settings change restarts the extension
  // mid-turn; read-modify-write off the key, not a cached copy.
  _rememberPermission(tool, policy) {
    if (!tool || (policy !== "allow" && policy !== "deny")) {
      console.warn(
        LOG_PREFIX,
        `permission report ignored: '${tool}' -> '${policy}'`,
      );
      return;
    }
    let map = {};
    try {
      map = JSON.parse(this.assistant.settings.get_string("tool-permissions")) || {};
    } catch (e) {
      console.warn(LOG_PREFIX, "tool-permissions is not JSON:", e.message);
    }
    map[tool] = policy;
    this.assistant.extension.setStringQuietly("tool-permissions", JSON.stringify(map));
    console.log(
      LOG_PREFIX,
      `permission: '${tool}' -> ${policy} for every chat`,
    );
  }

  // The cadence's stored copy: read-modify-write off the key by its id, the same quiet write
  // as the permission answer above.
  _rememberInterval(taskId, minutes) {
    const id = String(taskId || "");
    const value = Math.round(Number(minutes));
    if (
      !id ||
      !Number.isFinite(value) ||
      value < AMBIENT_INTERVAL_MIN ||
      value > AMBIENT_INTERVAL_MAX
    ) {
      console.warn(LOG_PREFIX, `cadence report ignored: '${id}' -> ${minutes}`);
      return;
    }
    let rows = [];
    try {
      rows = JSON.parse(this.assistant.settings.get_string("ambient-tasks")) || [];
    } catch (e) {
      console.warn(LOG_PREFIX, "ambient-tasks is not JSON:", e.message);
    }
    if (!Array.isArray(rows)) {
      rows = [];
    }
    const row = rows.find((item) => item && String(item.id) === id);
    if (!row) {
      console.warn(LOG_PREFIX, `no scheduled row '${id}' to retime`);
      return;
    }
    row.interval = value;
    this.assistant.extension.setStringQuietly("ambient-tasks", JSON.stringify(rows));
    console.log(LOG_PREFIX, `cadence: '${id}' every ${value} minute(s)`);
  }

  // External MCP servers, as the app expects them in its initialize config.
  _mcpServers() {
    try {
      return JSON.parse(this.assistant.settings.get_string("mcp-servers")) || {};
    } catch (e) {
      console.warn(LOG_PREFIX, "mcp-servers is not valid JSON", e.message);
      return {};
    }
  }

  // A JSON-object key read as a map, anything else answers an empty map naming the
  // key, never a throw part-way through the config build.
  _jsonMap(key) {
    let value = null;
    try {
      value = JSON.parse(this.assistant.settings.get_string(key));
    } catch (e) {
      console.warn(LOG_PREFIX, `${key} is not valid JSON:`, e.message);
      return {};
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      console.warn(LOG_PREFIX, `${key} is not a JSON object, read as empty`);
      return {};
    }
    return value;
  }
}
