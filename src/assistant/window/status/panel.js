/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The status popover, rebuilt on every open: this chat's state and what the model can use, off
// families get no row, and every tool row carries this chat's verdict, a policy entry pins.

import Gdk from "gi://Gdk?version=4.0";
import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";

import { ASSISTANT_NAME, LLMModel } from "../../../interface.js";
import { LLMProvider } from "../../../prefs/model/catalog.js";
import { I18n } from "../../i18n.js";
import { StatusTools } from "./tools.js";

const LOG_PREFIX = "dot-status:";

// Past this share of the model's window the count warns: the round that cuts
// the conversation off is close enough to be the next one.
const NEAR_WINDOW = 0.8;

// Cog names in the icon themes' own order, asked not guessed, a name the
// theme lacks draws a hole in the corner.
const PREFERENCES_ICONS = [
  "org.gnome.Settings-symbolic",
  "emblem-system-symbolic",
  "preferences-system-symbolic",
];

// The reset button's glyph, asked of the theme like the gear's.
const RESET_ICONS = [
  "edit-delete-symbolic",
];

export class StatusPanel {
  constructor(window) {
    this._window = window;
    // The header row is the box's first child, outside the scroll: the title and
    // the corner discs keep their corner.
    this._header = null;
    // The cog's name is this session's icon theme's answer, asked once (see
    // `_cogIcon`), the popover's contents are rebuilt on every open.
    this._cog = null;
    // The reset button's glyph, asked the same way (`_resetIcon`).
    this._reset = null;
    // The tools group, its own file: the sources and this chat's verdicts.
    this.tools = new StatusTools(this);
    this._body = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
    });
    this._scroll = new Gtk.ScrolledWindow({
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      // GTK CSS has min- but no max-width/height, so the caps go in code or the
      // popover shrinks to a tiny natural size of its own.
      propagate_natural_width: true,
      propagate_natural_height: true,
      max_content_width: 340,
      max_content_height: 460,
    });
    this._scroll.add_css_class("status-scroll");
    this._scroll.set_child(this._body);
    // The margins belong to the box holding both halves, so the header lines up
    // with the rows under it and the scrolled area's floor stays its own.
    this._outer = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
      margin_start: 12,
      margin_end: 12,
      margin_top: 12,
      margin_bottom: 12,
    });
    this._outer.append(this._scroll);
    this._popover = new Gtk.Popover({ child: this._outer });
  }

  popover() {
    return this._popover;
  }

  refresh() {
    // Opening is also the offline servers' retry: the pool connects only what
    // has no session yet, so this costs nothing when all are up.
    const mcp = this._window.mcp;
    if (mcp) {
      mcp.ensure().catch(() => {});
    }
    this._render();
  }

  // The rows, apart from the ask that opens them: also repainted when a measured
  // count lands. Rebuilding keeps every number read at the moment it is shown.
  _render() {
    // The header is rebuilt beside the body: what sits in it changes between two opens —
    // the gear's `hosted`, the reset button's answers to clear.
    if (this._header) {
      this._outer.remove(this._header);
      this._header = null;
    }

    const children = [];
    for (const child of this._body) {
      children.push(child);
    }
    for (const child of children) {
      this._body.remove(child);
    }

    const chat = this._window.current;
    const decisions = chat ? chat.chatPermissions() : {};
    // Ahead of the scrolled window rather than inside it: the rows scroll under
    // the title, and the buttons stay in the corner they were drawn in.
    this._header = this._headerRow(decisions);
    this._outer.insert_child_after(this._header, null);
    // A section with nothing to say draws no title: the tools group only while a source stands
    // enabled, the endpoint's only while asked for; the conversation's numbers ride the model row.
    const tools = this.tools.group();
    if (tools) this._body.append(tools);
    const endpoint = this._endpointGroup();
    if (endpoint) this._body.append(endpoint);
    this._body.append(this._engineGroup());
    this._body.show();
  }

  // -- the corner --

  // Whether an extension drives this app, the contract's read-only `hosted`:
  // what only the shell adds is offered only while the shell is there.
  _hosted() {
    return Boolean(this._window.application?.service?.hosted);
  }

  // The theme's own answer, decided once; none matching keeps the first name
  // and logs, so an empty corner has something to answer it.
  _cogIcon() {
    if (this._cog) {
      return this._cog;
    }
    const display = Gdk.Display.get_default();
    const theme = display ? Gtk.IconTheme.get_for_display(display) : null;
    for (const name of PREFERENCES_ICONS) {
      if (theme && theme.has_icon(name)) {
        this._cog = name;
        return this._cog;
      }
    }
    console.warn(
      LOG_PREFIX,
      `none of ${PREFERENCES_ICONS.join(", ")} is in this session's icon theme` +
        ", the preferences button draws an empty disc",
    );
    this._cog = PREFERENCES_ICONS[0];
    return this._cog;
  }

  // The reset button's glyph, the same ladder asked once (see `_cogIcon`).
  _resetIcon() {
    if (this._reset) {
      return this._reset;
    }
    const display = Gdk.Display.get_default();
    const theme = display ? Gtk.IconTheme.get_for_display(display) : null;
    for (const name of RESET_ICONS) {
      if (theme && theme.has_icon(name)) {
        this._reset = name;
        return this._reset;
      }
    }
    console.warn(
      LOG_PREFIX,
      `none of ${RESET_ICONS.join(", ")} is in this session's icon theme` +
        ", the reset button draws an empty glyph",
    );
    this._reset = RESET_ICONS[0];
    return this._reset;
  }

  // The corner: the reset button while this chat holds answers to clear, the gear only while
  // an extension hosts this app (the contract's read-only `hosted`).
  _headerRow(decisions) {
    const row = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
    });
    row.add_css_class("status-header");
    row.append(
      new Gtk.Label({
        label: I18n._("{name} Status", "{name}", ASSISTANT_NAME),
        hexpand: true,
        halign: Gtk.Align.START,
      }),
    );

    if (Object.keys(decisions).length) {
      row.append(this._resetButton());
    }
    if (this._hosted()) {
      row.append(this._gearButton());
    }
    return row;
  }

  // This chat's own act: every answer goes back to asking, the gate's map and the manifest
  // copy together; the button goes with them once nothing is left to clear.
  _resetButton() {
    const button = new Gtk.Button({
      icon_name: this._resetIcon(),
      tooltip_text: I18n._("Reset this chat's tool decisions"),
      valign: Gtk.Align.CENTER,
    });
    // Circular, the destructive face the act is, the disc system's own accent
    // (styles/discs.css).
    button.add_css_class("circular");
    button.add_css_class("destructive-action");
    button.connect("clicked", () => {
      const chat = this._window.current;
      if (!chat) {
        return;
      }
      const cleared = chat.resetChatPermissions();
      console.info(
        LOG_PREFIX,
        `chat ${chat.chatId}: reset ${cleared.length} permission decision(s)`,
        cleared.join(", "),
      );
      // Rebuilt in place: the disc says what is left, which after a reset is
      // nothing, and it goes with it.
      this._render();
    });
    return button;
  }

  _gearButton() {
    const button = new Gtk.Button({
      icon_name: this._cogIcon(),
      tooltip_text: I18n._("Preferences"),
      valign: Gtk.Align.CENTER,
    });
    // Circular, the normal disc of the one system in styles/discs.css, a
    // settings button's shape.
    button.add_css_class("circular");
    button.connect("clicked", () => {
      // Popdown first, the prefs window needs the focus; the ask rides the
      // `preferences` signal.
      this._popover.popdown();
      this._window.application?.service?.askPreferences();
    });
    return button;
  }

  // -- the model --

  // The model's row: where the model is asked for as its title, the model's name
  // and this chat's count underneath it, `≈` the estimate, gone once measured
  _llmRow() {
    const window = this._window;
    const llm = window.application.llm();
    const models = ((window.config || {}).llm || {}).models;
    const id = window.current ? window.current.model : llm.model;
    const model = LLMModel.byId(models, id);
    const row = new Adw.ActionRow();

    // No enabled model row: say what is missing rather than the mock's address,
    // which belongs to a request never made.
    if (llm.name === "mock") {
      row.set_title(I18n._("No model"));
      row.set_subtitle(I18n._("nothing to ask, add one on the Models page"));
      return row;
    }

    // The title names where the model is asked for: a provider's name, or the endpoint's address
    // for a row that typed its own — the empty-id preset is an instruction, not a name.
    const provider = model ? LLMProvider.byId(model.provider) : null;
    row.set_title(
      provider && provider.id
        ? provider.name
        : llm.address(id) || I18n._("unknown model"),
    );
    const lines = [model ? model.name : id || I18n._("unknown model")];

    // An empty chat gets no count at all: `≈ 0` reads as a conversation that
    // cost nothing, not one that has not started.
    const chat = window.current;
    if (chat && !chat.isEmpty) {
      const use = chat.contextEstimate();
      const exact = use.measured !== null && use.measured !== undefined;
      const shown = exact ? use.measured : use.tokens;
      const mark = exact ? "" : "≈ ";
      let context = use.window
        ? I18n._(
            "Context {mark}{shown} of {window} tokens",
            "{mark}",
            mark,
            "{shown}",
            String(shown),
            "{window}",
            String(use.window),
          )
        : I18n._("Context {mark}{shown} tokens", "{mark}", mark, "{shown}", String(shown));
      const usage = chat.usage;
      const reported = Boolean(usage && usage.rounds);
      if (reported) {
        const rounds =
          usage.rounds === 1
            ? I18n._("{count} round", "{count}", String(usage.rounds))
            : I18n._("{count} rounds", "{count}", String(usage.rounds));
        context +=
          " · " +
          I18n._(
            "{total} reported over {rounds}",
            "{total}",
            String(usage.total),
            "{rounds}",
            rounds,
          );
      }
      lines.push(context);
      if (use.window > 0 && shown >= use.window * NEAR_WINDOW) {
        row.add_css_class("warning");
      }
      // No figure of the endpoint's for this round yet, so ask for one: the row
      // paints the estimate now and takes the measured number when it lands.
      if (!exact) {
        this._askCount(chat);
      }
    }
    // The subtitle is markup: a model name carrying `&` would otherwise be read
    // as an entity and the row would come up with nothing in it.
    row.set_subtitle(StatusTools.esc(lines.join("\n")));
    return row;
  }

  // Asks the endpoint's count while the row is up; the session owns the ask and
  // its cache, so a repaint costs nothing.
  _askCount(chat) {
    const asked = chat.measureContext();
    if (!asked || typeof asked.then !== "function") {
      return; // already counted, already refused, or nothing can count
    }
    asked.then((tokens) => {
      if (
        tokens !== null &&
        this._popover.get_visible() &&
        this._window.current === chat
      ) {
        this._render();
      }
    });
  }

  // -- the endpoint --

  _endpointGroup() {
    const endpoint = (
      this._window.application.endpoint || { status: () => ({}) }
    ).status();
    // Off in the preference draws no group; a taken port is the one state worth a row unrunning,
    // it carries an error, so it still shows.
    if (!endpoint.running && !endpoint.error) return null;
    const group = new Adw.PreferencesGroup({ title: I18n._("MCP server") });
    const row = new Adw.ActionRow({
      title: `http://127.0.0.1:${endpoint.port || 0}${endpoint.endpoint || "/mcp"}`,
      subtitle: I18n._(
        "{count} tools visible · auth {auth}",
        "{count}",
        String(endpoint.tools || 0),
        "{auth}",
        endpoint.auth || "none",
      ),
    });
    const badge = new Gtk.Label({
      label: endpoint.running ? I18n._("online") : I18n._("stopped"),
    });
    badge.add_css_class("status-badge");
    badge.add_css_class(endpoint.running ? "success" : "dim-label");
    row.add_suffix(badge);
    group.add(row);
    // A port another process already holds is the one way this fails, and it is
    // worth saying so here rather than leaving "stopped" to read as a switch.
    if (endpoint.error) {
      group.add(
        new Adw.ActionRow({
          title: I18n._("not listening"),
          subtitle: StatusTools.esc(endpoint.error),
        }),
      );
    }
    return group;
  }

  // -- engines --

  _engineGroup() {
    const group = new Adw.PreferencesGroup({ title: I18n._("Engines") });
    // The model this chat asks, its address, and the conversation's count
    // against that model's window, one row, see `_llmRow`.
    group.add(this._llmRow());
    // The audio engines are not built in this alpha: TTS is silent until an engine is chosen,
    // STT has no app-side client yet, so both rows say so instead of a state they cannot reach.
    group.add(StatusPanel.placeholderRow(I18n._("Text to Speech")));
    group.add(StatusPanel.placeholderRow(I18n._("Speech to Text")));
    return group;
  }

  // A feature not built in this alpha: the row says so instead of reporting a
  // state it cannot reach.
  static placeholderRow(label) {
    const row = new Adw.ActionRow({ title: label });
    row.set_subtitle(I18n._("to be built"));
    return row;
  }

}
