/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The rows inside a source expander: its tools and their two decisions (the verdict
// and the direct tick), the source's own acts, and the workspace family's links.

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { PrefsRows } from "./rows.js";
import { VerdictButtons } from "../assistant/window/verdict.js";
import { NAME_ALPHA, SUMMARY_ALPHA } from "../assistant/window/toolFormat.js";

const LOG_PREFIX = "dot-prefs:";

// Tools handed to the model as definitions of their own rather than through their
// source's `list`; exceptions only, keyed like `tool-permissions`.
export const DIRECT_KEY = "tool-direct";

// Policy rows shown before the list scrolls, in rows, not pixels: an
// unattached widget measures the theme's default.
const TOOL_LIST_ROWS = 5;
const TOOL_ROW_HEIGHT = 72;
const TOOL_LIST_HEIGHT = TOOL_LIST_ROWS * TOOL_ROW_HEIGHT;

export class ToolRows {
  constructor(page) {
    this.page = page;
  }

  // Refills each source's tools and policy: only the scrolled area's child is
  // replaced, and it is built once the source has tools.
  _fillToolRows() {
    const policy = this.page._permissions();
    const direct = this.page._direct();
    for (const [service, source] of Object.entries(this.page._toolExpenders)) {
      const { rows, note } = this._sourceRows(
        service,
        source,
        this.page._tools,
        policy,
        direct,
      );
      if (rows.length === 0) {
        if (source.scroll) source.scroll.visible = false;
      } else {
        if (!source.scroll) source.scroll = this._addToolList(source.row);
        source.scroll.visible = true;
        source.scroll.set_child(this._toolList(rows));
        source.scroll.min_content_height =
          Math.min(rows.length, TOOL_LIST_ROWS) * TOOL_ROW_HEIGHT;
      }
      // The count rides behind the source's name, half-dimmed, the way the popover's rows do.
      source.row.set_title(
        note && note.count
          ? `${source.label}  <span alpha='${NAME_ALPHA}'>${PrefsRows.esc(
              note.count,
            )}</span>`
          : source.label,
      );
      // The verdicts ride under the source's name in the row itself, a step dimmer than
      // the count; a source without tools says why there are none in their place.
      source.row.set_subtitle(
        note && note.subtitle
          ? this._dimSubtext(
              note.count
                ? note.subtitle
                : [note.title, note.subtitle].filter(Boolean).join(" — "),
            )
          : "",
      );
      // The reset greys while neither map holds a decision of this source —
      // there is nothing to remove until one is made.
      if (source.reset)
        source.reset.set_sensitive(
          this.page._hasSourceDecisions(
            service,
            this.page._tools,
            policy,
            direct,
          ),
        );
    }
  }

  // `{rows, note}` for one source, translated: the verdict buttons and a direct
  // toggle per tool, and the summary line or the reason there is nothing to list.
  _sourceRows(service, source, tools, policy, direct) {
    // `undefined`: the answer is on its way, so stay empty rather than claim the
    // assistant is not running. `null`: it was asked, and is not running.
    if (tools === undefined) return { rows: [], note: null };

    if (tools === null)
      return {
        rows: [],
        note: {
          title: this.page._i18n._("Dot not running"),
          subtitle: this.page._i18n._("Start Dot to see its tools"),
        },
      };

    const mine = tools.filter((tool) => (tool.service || "") === service);
    if (mine.length === 0)
      return {
        rows: [],
        note: source.builtin
          ? {
              title: this.page._i18n._("No tools"),
              subtitle: this.page._i18n._("Dot has no tool table yet"),
            }
          : {
              title: this.page._i18n._("No tools"),
              subtitle: this.page._i18n._(
                "This server is offline, or it offers none",
              ),
            },
      };

    const rows = [];
    // The same rule for the direct toggle: a schema that does not carry the
    // key greys it out rather than opening a write that throws.
    const directKnown = this.page._hasKey(DIRECT_KEY);
    if (!directKnown) {
      console.warn(
        LOG_PREFIX,
        `no schema key '${DIRECT_KEY}', the toggle is inert`,
      );
    }
    for (const tool of mine) {
      const row = new Adw.ActionRow({
        title: PrefsRows.esc(tool.name),
        subtitle: PrefsRows.esc(tool.description),
      });
      // Only the accordion row's verdict line follows the controls; refilling the list
      // would rebuild the rows under the user's hand and close their accordion.
      const summary = () => {
        const policy = this.page._permissions();
        const direct = this.page._direct();
        source.row.set_subtitle(
          this._dimSubtext(
            this._sourceSummary(mine, policy, direct).subtitle,
          ),
        );
        if (source.reset)
          source.reset.set_sensitive(
            this.page._hasSourceDecisions(service, mine, policy, direct),
          );
      };
      // The direct axis, the popover's vocabulary: lifted reveals on the wire, staged
      // conceals behind its list; a regular button, the glyph its own image.
      const directBox = new Gtk.ToggleButton({
        active: this.page._directOn(tool, direct),
        valign: Gtk.Align.CENTER,
        tooltip_text: this._directHint(tool),
      });
      const directIcon = new Gtk.Image({ valign: Gtk.Align.CENTER });
      directBox.set_child(directIcon);
      const setGlyph = () => {
        const on = directBox.get_active();
        directIcon.set_from_icon_name(
          on ? "view-reveal-symbolic" : "view-conceal-symbolic",
        );
        if (on) {
          directIcon.remove_css_class("concealed");
        } else {
          directIcon.add_css_class("concealed");
        }
      };
      setGlyph();
      directBox.set_sensitive(directKnown);
      directBox.connect("toggled", () => {
        this.page._saveDirect(tool.name, directBox.active, tool.direct === true);
        setGlyph();
        summary();
      });
      // Suffixes: the direct toggle and the verdict, the same buttons the popover draws;
      // the scope is every chat, this map is what decides it.
      row.add_suffix(directBox);
      row.add_suffix(
        VerdictButtons.build({
          current: policy[tool.name] || "ask",
          labels: [
            this.page._i18n._("Ask"),
            this.page._i18n._("Allow"),
            this.page._i18n._("Deny"),
          ],
          tips: [
            this.page._i18n._("Ask before every call"),
            this.page._i18n._("Allow in every chat"),
            this.page._i18n._("Deny in every chat"),
          ],
          onPick: (verdict) => {
            this.page._savePermission(tool.name, verdict);
            summary();
          },
        }),
      );
      rows.push(row);
    }
    return { rows, note: this._sourceSummary(mine, policy, direct) };
  }

  // The source's summary, counted off the same maps the rows edit, so the line and the
  // rows cannot disagree; the direct count is what the toggles show, lifted or by default.
  _sourceSummary(mine, policy, direct) {
    const counts = { ask: 0, allow: 0, deny: 0, direct: 0 };
    for (const tool of mine) {
      const mode = policy[tool.name];
      // Only allow/deny are ever stored; anything else a hand-edited key carries
      // is the default, which is what the gate makes of it too.
      counts[mode === "allow" || mode === "deny" ? mode : "ask"] += 1;
      // The app's verdict for the toggle, so the summary counts what the toggles show.
      if (this.page._directOn(tool, direct)) {
        counts.direct += 1;
      }
    }

    const parts = [];
    if (counts.allow)
      parts.push(
        this.page._i18n._("{count} allowed", "{count}", String(counts.allow)),
      );
    if (counts.deny)
      parts.push(
        this.page._i18n._("{count} denied", "{count}", String(counts.deny)),
      );
    if (counts.ask)
      parts.push(
        this.page._i18n._("{count} ask first", "{count}", String(counts.ask)),
      );
    if (counts.direct)
      parts.push(
        this.page._i18n._("{count} direct", "{count}", String(counts.direct)),
      );

    const count = String(mine.length);
    return {
      count:
        mine.length === 1
          ? this.page._i18n._("{count} tool", "{count}", count)
          : this.page._i18n._("{count} tools", "{count}", count),
      subtitle: parts.join(" · "),
    };
  }

  // The row's subtitle rides a step dimmer than the count, the popover's own span.
  _dimSubtext(text) {
    return text
      ? `<span alpha='${SUMMARY_ALPHA}'>${PrefsRows.esc(text)}</span>`
      : "";
  }

  // What the toggle says: the switch and what it costs. `bytes` is a fact the
  // app measures (`catalog()`); an app that sends no number gets a hint that says less.
  _directHint(tool) {
    let hint = this.page._i18n._(
      "Offer directly, the model is handed this tool as a definition of its own, " +
        "instead of only through its source's list action",
    );
    // A tool whose definitions ask to be lifted starts on, so the tooltip has
    // to say why: the toggle off is the decision there, not the toggle on.
    if (tool.direct === true) {
      hint += `\n${this.page._i18n._(
        "Offered already, toggle it off to keep it behind its source's list",
      )}`;
    }
    if (!tool.bytes) return hint;
    return `${hint}\n${this.page._i18n._(
      "{bytes} characters on every round of every chat",
      "{bytes}",
      String(tool.bytes),
    )}`;
  }

  // Built once, child replaced after, the wrapper row cannot be given back, and
  // a nested scrolled window squeezes to its ~2px minimum without a floor.
  _addToolList(expander) {
    const scroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      propagate_natural_height: true,
      max_content_height: TOOL_LIST_HEIGHT,
    });
    expander.add_row(scroll);
    return scroll;
  }

  // The source's acts in the row's own suffix: reset, and for a server edit and remove
  // (stdio gets no edit); the verdicts ride the subtitle, the glyph the prefix.
  _addSourceActions(expander, service, builtin, url, resettable) {
    const buttons = [];
    // The reset button rides back to the page, kept per source: it greys while
    // neither map holds a decision of this source (`_hasSourceDecisions`).
    let reset = null;

    if (resettable) {
      reset = this.page._actionButton(
        // The popover's own reset glyph, the same act its disc performs.
        "edit-delete-symbolic",
        this.page._i18n._(
          "Reset these tools back to asking, and back to how they are offered by default",
        ),
        () => this.page._resetSourcePolicy(service),
      );
      buttons.push(reset);
    }

    if (!builtin) {
      if (url)
        buttons.push(
          this.page._actionButton(
            "document-edit-symbolic",
            this.page._i18n._("Edit this server"),
            () => this.page.mcp._editMcpServer(service),
          ),
        );

      const remove = this.page._actionButton(
        "user-trash-symbolic",
        this.page._i18n._("Remove this server"),
        () => {
          const current = this.page.mcp._mcpServers();
          delete current[service];
          this.page.mcp._saveMcpServers(current);
        },
      );
      remove.add_css_class("destructive-action");
      buttons.push(remove);
    }

    // The expander's suffixes box prepends, so this box — added after the
    // switch — rides left of it, and the switch keeps the row's edge.
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      valign: Gtk.Align.CENTER,
    });
    box.add_css_class("linked");
    for (const button of buttons) box.append(button);
    expander.add_suffix(box);
    return reset;
  }

  // The family's link rows, the link itself is the app's (`workspaceLink.js`);
  // they sit above the tool list: what the family is comes before its tools.
  _addWorkspaceLinkRows(expander) {
    const linkKey = "workspace-link";
    const nameKey = "workspace-link-name";
    const keys = [
      [linkKey, this.page._hasKey(linkKey)],
      [nameKey, this.page._hasKey(nameKey)],
    ];
    for (const [key, known] of keys) {
      if (!known) {
        console.warn(
          LOG_PREFIX,
          `no schema key '${key}', the row cannot be edited`,
        );
      }
    }
    const linkKnown = keys[0][1];
    const nameKnown = keys[1][1];

    const link = new Adw.SwitchRow({
      title: this.page._i18n._("Link the workspace in the home folder"),
      subtitle: this.page._i18n._(
        "A link points at the workspace folder of the chat in front of " +
          "Dot, and moves with it",
      ),
      sensitive: linkKnown,
      active: linkKnown ? this.page.settings.get_boolean(linkKey) : false,
    });
    link.set_tooltip_text(
      this.page._i18n._(
        "The link is removed while no chat is open, and its folder is read-only " +
          "while the session is idle",
      ),
    );
    if (linkKnown) {
      this.page.settings.bind(
        linkKey,
        link,
        "active",
        Gio.SettingsBindFlags.DEFAULT,
      );
    }
    expander.add_row(link);

    const name = new Adw.EntryRow({
      title: this.page._i18n._("Link name"),
      // One path segment: the app refuses a `/`, a leading dot and an absolute
      // path, falling back to this word.
      tooltip_text: this.page._i18n._(
        "The name that link carries inside the home folder",
      ),
      show_apply_button: true,
      sensitive: nameKnown,
      text: nameKnown ? this.page.settings.get_string(nameKey) : "Dot",
    });
    if (nameKnown) {
      this.page.settings.bind(nameKey, name, "text", Gio.SettingsBindFlags.DEFAULT);
    }
    if (linkKnown) {
      this.page.settings.bind(
        linkKey,
        name,
        "visible",
        Gio.SettingsBindFlags.DEFAULT,
      );
    } else {
      // No key to follow, so the row that names it has nothing to name.
      name.visible = false;
    }
    expander.add_row(name);
  }

  // The policy rows' list: `nested` gives the separators the expander styling
  // expects, and `_installStyles` drops its duplicate background.
  _toolList(rows) {
    const list = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE });
    list.add_css_class("nested");
    for (const row of rows) list.append(row);
    return list;
  }
}
