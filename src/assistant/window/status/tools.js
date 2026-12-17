/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The popover's tools group: the MCP tools as this chat's verdict view — every source a row,
// the verdict control the Tools page shares, the summary counted off the same verdicts.

import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";

import { I18n } from "../../i18n.js";
import { VerdictButtons } from "../verdict.js";
import { NAME_ALPHA, SUMMARY_ALPHA, ToolFormat } from "../toolFormat.js";

const LOG_PREFIX = "dot-status:";

const MAX_TOOL_ROWS = 50;

// A pinned row says the verdict is already set in Preferences, not an invitation to set it;
// the tip is a msgid read at the point of use, the constant is built at import.
const PINNED_TIP = "Has been set for all chats in Preferences";

export class StatusTools {
  // The panel: the window's chat and config, and the rebuild a verdict press
  // causes.
  constructor(panel) {
    this.panel = panel;
    // Which sources stand open, kept across the rebuild a verdict press causes
    // (see `#serverRow`).
    this._openServers = new Set();
  }

  static esc(text) {
    return GLib.markup_escape_text(String(text ?? ""), -1);
  }

  static plural(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
  }

  // -- the tools and this chat's verdicts --

  // Two maps decide a row: the all-chats policy and this chat's own answers, a
  // policy entry pinning the row over the chat's, the gate's own precedence
  group() {
    const chat = this.panel._window.current;
    const decisions = chat ? chat.chatPermissions() : {};
    const policy = chat ? chat.tools.gate.policy() : {};
    const rows = [];
    for (const source of chat ? chat.tools.serverStatus() : []) {
      // Off in settings, no row: the popup lists what the model can reach.
      if (source.enabled === false) continue;
      rows.push(this.#serverRow(source, decisions, policy, chat));
    }
    // No source stands enabled: the group answers null, the panel draws no
    // title over nothing.
    if (!rows.length) return null;
    const group = new Adw.PreferencesGroup({ title: I18n._("MCP tools") });
    for (const row of rows) group.add(row);
    // One source open at a time, the Tools page's accordion: opening a row
    // closes the others, a closing re-enters this handler and returns at once.
    for (const row of rows) {
      row.connect("notify::expanded", () => {
        if (!row.expanded) return;
        for (const other of rows) {
          if (other !== row) other.expanded = false;
        }
      });
    }
    return group;
  }

  // One source: the Tools page's overview as the subtitle, the identity under the tooltip, the
  // tool rows built lazily on first expand and capped at MAX_TOOL_ROWS (one server, hundreds).
  #serverRow(server, decisions, policy, chat) {
    const tools = server.tools || [];
    const row = new Adw.ExpanderRow({
      // The count rides behind the name half-dimmed; the title is Pango markup (`use-markup`
      // defaults TRUE), so the span carries the dim and two spaces stand in for the dot.
      title: tools.length
        ? `${StatusTools.esc(server.name)}  <span alpha='${NAME_ALPHA}'>${StatusTools.esc(
            tools.length === 1
              ? I18n._("{count} tool", "{count}", String(tools.length))
              : I18n._("{count} tools", "{count}", String(tools.length)),
          )}</span>`
        : StatusTools.esc(server.name),
      // The verdicts under the name ride a step dimmer than the count's half:
      // the subtitle is markup like the title, the span carries the dim.
      subtitle: `<span alpha='${SUMMARY_ALPHA}'>${StatusTools.esc(
        StatusTools.#verdictSummary(tools, decisions, policy),
      )}</span>`,
      // The family's description when it has one, else the kind and address.
      tooltip_text:
        server.description ||
        `${server.type || ""} · ${server.target || server.subtitle || ""}`,
    });
    // The source's glyph in front of its name, the turn's circles' resolution (toolFormat.js):
    // the wire key, not the label, is what the icons are keyed by.
    const icon = new Gtk.Image({
      icon_name: ToolFormat.icon(
        server.service || server.name,
        this.panel._window.config.icons,
      ),
      valign: Gtk.Align.CENTER,
    });
    row.add_prefix(icon);
    const badge = new Gtk.Label({
      label: server.online ? I18n._("online") : I18n._("offline"),
    });
    badge.add_css_class("status-badge");
    badge.add_css_class(server.online ? "success" : "dim-label");
    row.add_suffix(badge);

    // Which sources stand open is kept across the rebuild a verdict press
    // causes: setting three answers in one server is not three collapses.
    let built = false;
    row.connect("notify::expanded", () => {
      if (row.get_expanded()) {
        this._openServers.add(server.name);
      } else {
        this._openServers.delete(server.name);
      }
      if (built || !row.get_expanded()) {
        return;
      }
      built = true;
      for (const tool of tools.slice(0, MAX_TOOL_ROWS)) {
        row.add_row(this.#toolRow(tool, decisions, policy, chat));
      }
      if (tools.length > MAX_TOOL_ROWS) {
        row.add_row(
          new Adw.ActionRow({
            title: I18n._("… and {count} more", "{count}", String(tools.length - MAX_TOOL_ROWS)),
          }),
        );
      }
    });
    if (this._openServers.has(server.name)) {
      row.set_expanded(true);
    }
    return row;
  }

  // One tool's row: the name, the `direct` verdict as an icon, the verdict control; the
  // description rides the tooltip, the row tightened so a long list stays a list.
  #toolRow(tool, decisions, policy, chat) {
    const row = new Adw.ActionRow({
      title: StatusTools.esc(tool.name),
    });
    row.add_css_class("status-tool");
    row.tooltip_text = tool.description || "";
    // The `direct` verdict as an icon, not a word: a lifted tool is revealed on the wire, a
    // staged one concealed behind its source's list, the conceal drawn dim so the many stay quiet.
    const icon = new Gtk.Image({
      icon_name: tool.direct ? "view-reveal-symbolic" : "view-conceal-symbolic",
      tooltip_text: tool.direct
        ? I18n._("Offered directly on the wire as its own definition")
        : I18n._("Not offered directly, reached through its source's list"),
      valign: Gtk.Align.CENTER,
    });
    if (!tool.direct) {
      icon.add_css_class("status-concealed");
    }
    // A little room on either side, so the icon is not crowded against the
    // verdicts beside it.
    icon.set_margin_start(6);
    icon.set_margin_end(6);
    row.add_suffix(icon);
    row.add_suffix(this.#verdictControl(tool.name, decisions, policy, chat));
    return row;
  }

  // The three answers as the shared control, the popover's scope named in the tips: the row
  // shows what is true for this chat, a policy entry pins the set, the press writes this chat's.
  #verdictControl(name, decisions, policy, chat) {
    const global = policy[name];
    const pinned = global === "allow" || global === "deny";
    const on = pinned ? global : decisions[name] || "ask";
    return VerdictButtons.build({
      current: on,
      pinned,
      labels: [I18n._("Ask"), I18n._("Allow"), I18n._("Deny")],
      tips: pinned
        ? [I18n._(PINNED_TIP), I18n._(PINNED_TIP), I18n._(PINNED_TIP)]
        : [
            I18n._("Ask before every call"),
            I18n._("Allow in this chat"),
            I18n._("Deny in this chat"),
          ],
      onPick: (verdict) => {
        // The chat's answer written directly: the gate's map and the manifest together, `ask`
        // clearing it, the table rebuilds through `onChange` — a denied tool leaves the table.
        chat.setChatPermission(name, verdict === "ask" ? null : verdict);
        console.info(
          LOG_PREFIX,
          verdict === "ask"
            ? `'${name}' back to asking for this chat`
            : `'${name}' ${verdict} for this chat`,
        );
        // Rebuilt in place: the summary's counts move with the verdict, and the
        // open sources stand back open.
        this.panel._render();
      },
    });
  }

  // What is true for this chat: a policy entry decides over the chat's answer,
  // absence is asking — the gate's `mode` precedence, read without a tool object.
  static #verdictOf(name, decisions, policy) {
    const global = policy[name];
    if (global === "allow" || global === "deny") {
      return global;
    }
    return decisions[name] === "allow" || decisions[name] === "deny"
      ? decisions[name]
      : "ask";
  }

  // The per-source overview: the verdicts counted off the same verdicts the rows carry; the
  // direct number only while anything rides the wire on its own, the rest stands behind it.
  static #verdictSummary(tools, decisions, policy) {
    if (!tools.length) {
      return I18n._("no tools");
    }
    const counts = { allow: 0, deny: 0, ask: 0, direct: 0 };
    for (const tool of tools) {
      counts[StatusTools.#verdictOf(tool.name, decisions, policy)] += 1;
      if (tool.direct) {
        counts.direct += 1;
      }
    }
    const parts = [];
    if (counts.allow) {
      parts.push(I18n._("{count} allowed", "{count}", String(counts.allow)));
    }
    if (counts.deny) {
      parts.push(I18n._("{count} denied", "{count}", String(counts.deny)));
    }
    if (counts.ask) {
      parts.push(I18n._("{count} ask first", "{count}", String(counts.ask)));
    }
    if (counts.direct) {
      parts.push(I18n._("{count} direct", "{count}", String(counts.direct)));
    }
    return parts.join(" · ");
  }}
