/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// How a tool call reads in the turn's record (turn/notes.js): readable arguments and
// result, the service-prefixed name, the icon, formatting, not widget state.

import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";
import Pango from "gi://Pango";

import { ToolCall } from "../tool/call.js";
import { ToolViews } from "../tool/views.js";

// Symbolic icons from the theme GNOME Shell ships, no emoji, and they
// pick up the row's colour. First matching prefix wins, names matched bare.
const TOOL_ICONS = [
  ["window_", "focus-windows-symbolic"],
  ["monitor_list", "video-single-display-symbolic"],
  ["screenshot", "applets-screenshooter-symbolic"],
  ["notification_", "preferences-system-notifications-symbolic"],
  ["process_", "system-run-symbolic"],
  ["storage_", "drive-harddisk-symbolic"],
  ["service_", "emblem-system-symbolic"],
  ["log_", "text-x-generic-symbolic"],
  ["updates_", "view-refresh-symbolic"],
  ["app_search", "system-search-symbolic"],
  ["app_launch", "view-app-grid-symbolic"],
  ["desktop_open", "document-active-symbolic"],
  ["volume_", "audio-volume-high-symbolic"],
  ["brightness_", "display-brightness-symbolic"],
  ["quick_settings", "open-menu-symbolic"],
  ["power_", "system-shutdown-symbolic"],
  ["clipboard_", "edit-paste-symbolic"],
  ["mouse_", "input-mouse-symbolic"],
  ["keyboard_", "input-keyboard-symbolic"],
  ["accessibility_", "preferences-desktop-accessibility-symbolic"],
  ["user_ask", "dialog-question-symbolic"],
  ["assistant_show", "dialog-information-symbolic"],
];

// Anything else (an external MCP server's tool, a tool we have no row for).
const TOOL_ICON_FALLBACK = "org.gnome.Settings-network-proxy-symbolic";

// Dot's own glyph for a built-in family, its `list` circle and tools the prefix table
// has no row for; the extension's `source-icons` key overrides, an external server's only glyph.
const SOURCE_ICONS = {
  surface: "preferences-desktop-wallpaper-symbolic",
  gnome: "preferences-desktop-remote-desktop-symbolic",
  system: "computer-symbolic",
  assistant: "mark-symbolic",
  workspace: "folder-open-symbolic",
};

// The service in front of the name at half opacity, Pango's markup alpha 1..65536, the
// integer form every Pango ships; exported, the status popover dims with the same half.
export const NAME_ALPHA = 32768;

// The verdict summary under the name rides a step dimmer than the count; the
// status popover and the Tools page dim it with the same integer.
export const SUMMARY_ALPHA = 26214;

export class ToolFormat {
  static text(value) {
    const label = new Gtk.Label({
      label: value,
      wrap: true,
      // WORD_CHAR, as the bubbles: at WORD a label's minimum width is its longest
      // space-free run, and arguments are full of those.
      wrap_mode: Pango.WrapMode.WORD_CHAR,
      selectable: true,
      xalign: 0,
    });
    label.add_css_class("chat-note-mono");
    return label;
  }

  // Readable text, not JSON: `key: value` and `- item` lines; a string that parses
  // as JSON is parsed first, anything else (a denial message) stays verbatim.
  static pretty(value) {
    let parsed = value;
    if (typeof value === "string") {
      try {
        parsed = JSON.parse(value);
      } catch (e) {
        return value;
      }
    }
    if (parsed !== null && typeof parsed === "object") {
      return ToolFormat.fmt(parsed, "");
    }
    return String(value || "");
  }

  // One line per entry; an object/array value opens an indented block under
  // its key, an array item leads with "- ".
  static fmt(value, pad) {
    const lines = [];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && typeof item === "object") {
          const inner = ToolFormat.fmt(item, `${pad}  `).split("\n");
          lines.push(`${pad}- ${inner[0].trimStart()}`);
          lines.push(...inner.slice(1));
        } else {
          lines.push(`${pad}- ${ToolFormat.scalar(item)}`);
        }
      }
    } else {
      for (const [key, one] of Object.entries(value)) {
        if (one !== null && typeof one === "object") {
          lines.push(`${pad}${key}:`);
          lines.push(ToolFormat.fmt(one, `${pad}  `));
        } else {
          lines.push(`${pad}${key}: ${ToolFormat.scalar(one)}`);
        }
      }
    }
    return lines.join("\n");
  }

  static scalar(value) {
    return value === null || value === undefined ? "" : String(value);
  }

  // The model sees `gnome::screenshot`; the row shows the tool's own name,
  // the cut is `ToolCall.split`'s rule (tool/call.js).
  static bare(name) {
    return ToolCall.split(name).bare;
  }

  // …and the service it comes from is the part in front (`gnome`, `assistant`,
  // or an external server's name); empty when the name carries no prefix.
  static service(name) {
    return ToolCall.split(name).service;
  }

  // What a source is called: a built-in family's preferences name, an external
  // server keeps the name it was added under. The wire key is not a name.
  static sourceName(name) {
    const bare = ToolFormat.bare(name);
    return ToolViews.SERVICE_NAMES[bare] || bare;
  }

  // The circle's tooltip: the icon says which tool it was, the tooltip who offered it.
  // A built-in family reads as its preferences name, an external server keeps its own.
  static tooltip(name) {
    const service = ToolFormat.service(name);
    // No service in front: the source's own `list` circle, and it is named as the
    // rest of the UI names it, not by the key the table dispatches on.
    if (!service) {
      return GLib.markup_escape_text(ToolFormat.sourceName(name), -1);
    }
    const bare = GLib.markup_escape_text(ToolFormat.bare(name), -1);
    const label = GLib.markup_escape_text(
      ToolViews.SERVICE_NAMES[service] || service,
      -1,
    );
    return `<span alpha="${NAME_ALPHA}">${label}</span> ${bare}`;
  }

  // A line naming a source and saying something about it, tooltip-shaped,
  // where a lookup that never landed is still recorded.
  static note(name, words) {
    const one = GLib.markup_escape_text(ToolFormat.sourceName(name), -1);
    return `<span alpha="${NAME_ALPHA}">${one}</span>, ${words}`;
  }

  // A tool's glyph: the prefix table, else the source's stored entry, else Dot's own for
  // a family, else the fallback; keyed by the bare name.
  static icon(name, icons = null) {
    const bare = ToolFormat.bare(name);
    const service = ToolFormat.service(name);
    const sources = (icons && icons.sources) || {};
    // No service in front: a source's own `list` circle, look up the source's name.
    if (!service) {
      return sources[bare] || SOURCE_ICONS[bare] || TOOL_ICON_FALLBACK;
    }
    for (const [prefix, icon] of TOOL_ICONS) {
      if (bare.startsWith(prefix)) {
        return icon;
      }
    }
    // No row of its own: the source's glyph, stored or Dot's own for a family.
    return sources[service] || SOURCE_ICONS[service] || TOOL_ICON_FALLBACK;
  }
}
