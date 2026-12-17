/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { PrefsRows } from "./rows.js";
import { PrefsPage } from "./base.js";
import { SourceIcons } from "./icons.js";
import { McpServers } from "./mcp.js";
import { ToolRows, DIRECT_KEY } from "./toolRows.js";

const LOG_PREFIX = "dot-prefs:";

// The assistant's own families beside the user's servers: a source with a
// switch but no address and no removal; `service` matches the app's table.
const BUILTIN_SOURCES = [
  {
    key: "tools-assistant",
    service: "assistant",
    // The family's own name, not the product's: sources are listed by what they control.
    label: "Assistant",
    default: true,
    subtitle: "Dot's own window, its chats, and asking the user",
    tooltip: "Switching the family off takes it out of Dot's table",
  },
  {
    key: "tools-gnome",
    service: "gnome",
    label: "GNOME Shell",
    // schema default, used only when the compiled schema lacks the key
    default: true,
    subtitle:
      "Built into Dot, windows, workspaces, screenshots, the " +
      "clipboard, the accessibility tree, applications and power",
    tooltip:
      "Switching the family off takes it out of Dot's table, and with " +
      "it the shell service that runs them",
  },
  {
    key: "tools-system",
    service: "system",
    label: "System",
    default: true,
    subtitle:
      "The machine itself: state, storage, devices, services, " +
      "the journal, updates and processes",
    tooltip: "Switching the family off takes it out of Dot's table",
  },
  {
    key: "tools-surface",
    service: "surface",
    label: "Surfaces",
    default: true,
    subtitle: "Surfaces the model draws above the conversation",
    tooltip: "Switching the family off takes it out of Dot's table",
  },
  {
    key: "tools-workspace",
    service: "workspace",
    label: "Workspace",
    default: false,
    subtitle: "Files Dot reads and writes in this chat's own workspace folder",
    tooltip:
      "The one family that writes files, off until you turn it on; its " +
      "tools stay inside the chat's folder",
  },
];

// Every source of tools in one list, each opening to its tools and policy
// rows; the table comes from the app over D-Bus, so new tools appear by themselves.
export class ToolsPage extends PrefsPage {
  constructor(host) {
    super(host);
    // The glyph machinery lives in its own object (icons.js): what a source is
    // drawn as, its row's prefix, the dialog that decides the name.
    this.icons = new SourceIcons(this);
    // The server map's read/write, dialogs and file halves live in their own
    // object (mcp.js); the rows they are drawn in stay here.
    this.mcp = new McpServers(this);
    // The rows inside a source — its tools and their decisions, its own acts — live in
    // their own object (toolRows.js); the two maps they read and write stay here.
    this.toolRows = new ToolRows(this);
  }

  // The reserved-name rule, mcp.js's dialog asks: a server cannot take the name
  // of a built-in family, and the families are what the rows below are built from.
  _isBuiltinName(name) {
    return BUILTIN_SOURCES.some((source) => source.service === name);
  }

  build() {
    const page = this._page("Tools", "application-x-executable-symbolic");

    // One list for every source: the built-in families, then the user's servers.
    const clientGroup = new Adw.PreferencesGroup({
      title: this._i18n._("MCP clients"),
      description: this._i18n._(
        "Dot's sources of tools both as built-in families and servers you can add",
      ),
    });
    page.add(clientGroup);

    const addServerButton = this._actionButton(
      "list-add-symbolic",
      this._i18n._("Add an MCP server"),
      () => this.mcp._addMcpServer(),
    );
    addServerButton.add_css_class("suggested-action");

    // One linked control for the group's buttons: the server
    // map is the tedious half to retype; each family is one switch, not in the file.
    clientGroup.set_header_suffix(
      this._groupActions(
        [
          this._actionButton(
            "pane-hide-symbolic",
            this._i18n._("Export the MCP servers to a file"),
            () => this.mcp._exportMcpServers(),
          ),
          this._actionButton(
            "pane-show-symbolic",
            this._i18n._("Import MCP servers from a file"),
            () => this.mcp._importMcpServers(),
          ),
        ],
        addServerButton,
      ),
    );

    this._mcpServersGroup = clientGroup;
    this._mcpServerRows = [];
    this._toolExpenders = {};
    this._buildMcpServers();

    // The same table going the other way: what Dot serves to other
    // clients. It belongs to the app, so it can only be switched off.
    const serverGroup = new Adw.PreferencesGroup({
      title: this._i18n._("MCP server"),
      description: this._i18n._(
        "Dot's own endpoint serving Dot's tools to other MCP clients",
      ),
    });
    page.add(serverGroup);

    const serveRow = PrefsRows.addSwitch(
      this._i18n._("Serve Dot's tools"),
      this._mcpServeText(),
      serverGroup,
      "mcp-local-server",
      this.settings,
    );

    const portRow = this._spinRow(this._i18n._("Port"), "mcp-port", 1, 100);
    portRow.tooltip_text = this._i18n._(
      "Port the /mcp endpoint listens on, on 127.0.0.1 only",
    );
    serverGroup.add(portRow);

    // Port and key are `visible`-bound to the switch: rows for a listener that
    // is not there are controls with nothing to name.
    this.settings.bind(
      "mcp-local-server",
      portRow,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );

    // The subtitle names the answer's address, so any port change, spin, reset,
    // hand-written dconf, rewrites it.
    this.settings.connect("changed::mcp-port", () =>
      serveRow.set_subtitle(this._mcpServeText()),
    );

    const keyRow = PrefsRows.addPasswordEntry(
      this._i18n._("Key"),
      this._i18n._(
        "Bearer key clients must send, empty lets any local client connect",
      ),
      serverGroup,
      "mcp-key",
      this.settings,
    );
    this.settings.bind(
      "mcp-local-server",
      keyRow,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
  }

  // The all-reset rebuilds what was built from the map and the cached table.
  rebuild() {
    this._buildMcpServers();
  }

  // The app's tool table, handed over by the window's one proxy.
  onTools(tools) {
    // Cached: rebuilds and the all-reset redraw the policy rows without asking again.
    this._tools = tools;
    this.toolRows._fillToolRows();
  }

  // -- the tool policy -----------------------------------------------------

  // One JSON object of tool name mapped to allow/deny. Ask is the absence of an
  // entry, so every way back to Ask is a delete rather than a write.
  _permissions() {
    try {
      return JSON.parse(this.settings.get_string("tool-permissions")) || {};
    } catch (e) {
      return {};
    }
  }

  _savePermission(tool, mode) {
    const policy = this._permissions();
    if (mode === "ask") {
      delete policy[tool];
    } else {
      policy[tool] = mode;
    }
    this.settings.set_string("tool-permissions", JSON.stringify(policy));
  }

  // Which tools ride as definitions of their own: exceptions only, keyed like the
  // policy map, `true` lifts a staged tool, `false` puts one back.
  _direct() {
    return this._jsonMap(DIRECT_KEY);
  }

  // The toggle's state as the app computes it: the stored exception if there is one,
  // the definition's default if not, one verdict, so page and app cannot disagree.
  _directOn(tool, direct) {
    const stored = direct[tool.name];
    if (stored === true || stored === false) {
      return stored;
    }
    return tool.direct === true;
  }

  // `lifted` is the row's own default: toggling such a tool off writes `false`,
  // because deleting the entry would put it straight back.
  _saveDirect(name, on, lifted = false) {
    if (!this._hasKey(DIRECT_KEY)) {
      console.warn(
        LOG_PREFIX,
        `no schema key '${DIRECT_KEY}', the toggle cannot write`,
      );
      return false;
    }
    const direct = this._direct();
    if (on) {
      direct[name] = true;
    } else if (lifted) {
      direct[name] = false;
    } else {
      delete direct[name];
    }
    this.settings.set_string(DIRECT_KEY, JSON.stringify(direct));
    return true;
  }

  // A reset removes this source's decisions from both maps; the button greys until one is made.
  _hasSourceDecisions(service, tools, policy, direct) {
    return (tools || []).some(
      (tool) =>
        (tool.service || "") === service &&
        (Object.prototype.hasOwnProperty.call(policy, tool.name) ||
          Object.prototype.hasOwnProperty.call(direct, tool.name)),
    );
  }

  // A reset is a delete in both maps, no confirming — the popover's disc does the same.
  // Rows redraw by hand: a settings change restarts the extension.
  _resetSourcePolicy(service) {
    const mine = (this._tools || []).filter(
      (tool) => (tool.service || "") === service,
    );
    if (!mine.length) return;
    const names = mine.map((tool) => tool.name);
    const policy = this._permissions();
    for (const name of names) delete policy[name];
    this.settings.set_string("tool-permissions", JSON.stringify(policy));
    if (this._hasKey(DIRECT_KEY)) {
      const direct = this._direct();
      for (const name of names) delete direct[name];
      this.settings.set_string(DIRECT_KEY, JSON.stringify(direct));
    }
    this.toolRows._fillToolRows();
  }

  // -- the endpoint --------------------------------------------------------

  _mcpPort() {
    // The port is a preference now (pushed to the app); the row just reads it back.
    return this.settings.get_int("mcp-port") || 8282;
  }

  _mcpServeText() {
    // Built off the port, never written out once: the address the row promises
    // has to be the one the endpoint answers on.
    return this._i18n
      ._(
        "Make Dot's tools available to other MCP clients on http://127.0.0.1:%d/mcp",
      )
      .format(this._mcpPort());
  }

  // Built-ins first, then the `mcp-servers` map, each row an expander. The group
  // is rebuilt on every change, so keys are read/written by hand.
  _buildMcpServers() {
    for (const row of this._mcpServerRows) this._mcpServersGroup.remove(row);
    this._mcpServerRows = [];
    this._toolExpenders = {};

    for (const source of BUILTIN_SOURCES) {
      const row = new Adw.ExpanderRow({
        title: PrefsRows.esc(this._i18n._(source.label)),
      });
      // What the family is rides the tooltip beside what its switch does: the
      // verdicts take the subtitle's place, the way the popover's rows carry them.
      row.set_tooltip_text(
        `${this._i18n._(source.subtitle)}\n${this._i18n._(source.tooltip)}`,
      );
      row.add_prefix(this.icons._sourcePrefix(source.service, true));

      // A read of a key the compiled schema lacks throws here, half-built window;
      // a missing key shows its default in a greyed switch.
      const known = this._hasKey(source.key);
      if (!known) {
        console.warn(
          LOG_PREFIX,
          `no schema key '${source.key}', the '${source.label}' switch cannot be edited`,
        );
      }
      const toggle = new Gtk.Switch({
        valign: Gtk.Align.CENTER,
        sensitive: known,
        active: known ? this.settings.get_boolean(source.key) : source.default,
      });
      if (known) {
        toggle.connect("state-set", (_widget, active) => {
          this.settings.set_boolean(source.key, active);
          // false: GTK's default handler flips the switch, true would veto it
          return false;
        });
      }
      row.add_suffix(toggle);

      // The workspace link rows sit above the tool list: what the family is
      // comes before what the user decides about its tools.
      if (source.service === "workspace") this.toolRows._addWorkspaceLinkRows(row);

      const reset = this.toolRows._addSourceActions(row, source.service, true, "", true);
      this._toolExpenders[source.service] = {
        row: row,
        builtin: true,
        reset: reset,
        scroll: null,
        // The name half of the title the count rides behind (`_fillToolRows`),
        // escaped once here so the composition never has to.
        label: PrefsRows.esc(this._i18n._(source.label)),
      };
      this._mcpServersGroup.add(row);
      this._mcpServerRows.push(row);
    }

    const servers = this.mcp._mcpServers();
    const names = Object.keys(servers);

    for (const name of names) {
      const server = servers[name];
      const url = (server.url || "").trim();
      const command = [server.command || "", ...(server.args || [])]
        .join(" ")
        .trim();
      const row = new Adw.ExpanderRow({
        title: PrefsRows.esc(name),
      });
      // The address rides the tooltip: the subtitle carries the verdicts now,
      // the way the popover's rows do.
      if (url || command) row.set_tooltip_text(url || command);
      row.add_prefix(this.icons._sourcePrefix(name, false));

      // A command instead of a URL is stdio, which the transport does not
      // implement (../assistant/mcp/pool.js): the row stays, labelled, and gets no edit.
      if (!url) {
        const parked = new Gtk.Label({
          label: this._i18n._("stdio · not supported"),
        });
        parked.add_css_class("dim-label");
        parked.set_valign(Gtk.Align.CENTER);
        row.add_suffix(parked);
      } else {
        const toggle = new Gtk.Switch({
          valign: Gtk.Align.CENTER,
          active: server.enabled !== false,
        });
        toggle.connect("state-set", (_widget, active) => {
          const current = this.mcp._mcpServers();
          current[name] = { ...current[name], enabled: active };
          this.settings.set_string("mcp-servers", JSON.stringify(current));
          // false: GTK's default handler flips the switch, true would veto it
          return false;
        });
        row.add_suffix(toggle);
      }

      // The table keys tools by this name, so a server called `gnome` would merge
      // into the family's row: the dialog refuses it, an imported one keeps its row.
      const reserved = this._isBuiltinName(name);
      // Its reset would clear a policy this row does not own: way out, nothing else.
      const reset = this.toolRows._addSourceActions(row, name, false, url, !reserved);
      if (reserved) {
        // Its tools are not this row's to list, whatever the table holds: the row
        // says so under the name, the way the notes ride there.
        row.set_subtitle(this.toolRows._dimSubtext(
          `${this._i18n._("Name taken by Dot")} — ${this._i18n._(
            "A server cannot take the name of a built-in family",
          )}`,
        ));
      } else {
        this._toolExpenders[name] = {
          row: row,
          builtin: false,
          reset: reset,
          scroll: null,
          label: PrefsRows.esc(name),
        };
      }
      this._mcpServersGroup.add(row);
      this._mcpServerRows.push(row);
    }

    // One source open at a time. Closing the others re-enters
    // this handler, which returns at once for a row no longer open.
    for (const row of this._mcpServerRows) {
      row.connect("notify::expanded", () => {
        if (!row.expanded) return;
        for (const other of this._mcpServerRows) {
          if (other !== row) other.expanded = false;
        }
      });
    }

    // The tools go inside the rows just built, from the cached table, a rebuild
    // is not a reason to ask the app again.
    this.toolRows._fillToolRows();
  }
}
