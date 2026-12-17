/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk";

const LOG_PREFIX = "dot-prefs:";

// One tab of the prefs window; the window, settings and the all-reset stay in
// `prefs.js`. `build()` makes the groups; `rebuild()` re-makes key-built rows.
export class PrefsPage {
  constructor(host) {
    // The ExtensionPreferences object: settings, dir, metadata, outlives
    // every page.
    this._host = host;
    this.settings = host.settings;
    this._i18n = host._i18n;
    // The AdwPreferencesWindow: this page's parent, every dialog's transient.
    this._window = host._window;
  }

  // The tab's groups. Called once, in the order the tabs are meant to read.
  build() {}

  // -- the page ------------------------------------------------------------

  // One tab of the switcher: AdwPreferencesWindow's own, search spans all
  // pages.
  _page(title, icon) {
    const page = new Adw.PreferencesPage({
      title: this._i18n._(title),
      icon_name: icon,
    });
    this._window.add(page);
    // The about button goes in the *first* page's header bar, so the host
    // records which page came first.
    if (!this._host._firstPage) this._host._firstPage = page;
    return page;
  }

  // Rebuild rows built once from a key, they keep old values after the
  // all-reset. `bind()`ed or `changed::`-driven rows follow writes on their own.
  rebuild() {}

  // -- group headers -------------------------------------------------------

  // Icon button for a group header: no room for words there, so each carries
  // a tooltip naming what it does.
  _actionButton(icon, tooltip, onClick) {
    const button = new Gtk.Button({
      icon_name: icon,
      valign: Gtk.Align.CENTER,
    });
    button.set_tooltip_text(tooltip);
    button.connect("clicked", onClick);
    return button;
  }

  // A header suffix takes one widget, so the buttons share one linked
  // box; Add keeps the accent, the only one that changes the page.
  _groupActions(sideButtons, addButton) {
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      valign: Gtk.Align.END,
    });
    box.add_css_class("linked");
    for (const button of sideButtons) box.append(button);
    box.append(addButton);
    return box;
  }

  // -- a spin row whose bounds come from the schema ------------------------

  // Bounds come from the schema's `<range/>`, what gsettings enforces, so
  // the row cannot drift from the key; step and wording stay in code.
  _spinRow(title, name, step = 1, page = step * 5) {
    const known = this._hasKey(name);
    const bounds = this._schemaRange(name);
    if (bounds === null) {
      // No range: show the stored value, grey the row, name the key in the
      // log, a spin silently refusing clicks reads as broken.
      console.warn(
        LOG_PREFIX,
        known
          ? `no schema range for '${name}', the row cannot be edited`
          : `no schema key '${name}', the row cannot be edited`,
      );
    }
    // No key means no stored value either, that read throws and takes the
    // whole window down. Show 0 in a greyed row.
    const stored = known ? this.settings.get_int(name) : 0;
    const row = new Adw.SpinRow({
      title,
      sensitive: bounds !== null,
      adjustment: Gtk.Adjustment.new(
        stored,
        bounds ? bounds[0] : stored,
        bounds ? bounds[1] : stored,
        step,
        page,
        0,
      ),
    });
    // Writing a key the schema lacks throws on every click, so an uneditable
    // row is not wired to the key at all.
    if (known) this._bindSpin(row, name);
    return row;
  }

  // The process reads the compiled schema, new code can meet an old one,
  // and every read of a missing key throws, half-building the window.
  _hasKey(name) {
    const host = this._host;
    if (host._schema === undefined) {
      // Built the way the host's `getSettings()` builds it: an extension's
      // schema is registered only inside the shell; read once per window.
      const source = Gio.SettingsSchemaSource.new_from_directory(
        host.dir.get_child("schemas").get_path(),
        Gio.SettingsSchemaSource.get_default(),
        false,
      );
      host._schema = source.lookup(host.metadata["settings-schema"], true);
    }
    return !!host._schema && host._schema.has_key(name);
  }

  // A JSON-object key read: a missing or unparseable one is an empty map with a
  // line naming it, "nothing decided", never a throw part-way.
  _jsonMap(key) {
    if (!this._hasKey(key)) return {};
    try {
      const value = JSON.parse(this.settings.get_string(key));
      return value && typeof value === "object" && !Array.isArray(value)
        ? value
        : {};
    } catch (e) {
      console.warn(LOG_PREFIX, `${key} is not readable JSON:`, e.message);
      return {};
    }
  }

  // The key's `<range min max/>` as [lower, upper], or null when the schema or
  // its range cannot be read.
  _schemaRange(name) {
    if (!this._hasKey(name)) {
      return null;
    }
    const host = this._host;
    // `get_range()` answers a `(sv)`: only the 'range' tag has min/
    // max, and the variant box needs its own unpack.
    const [tag, boxed] = host._schema.get_key(name).get_range().deepUnpack();
    if (tag !== "range") {
      return null;
    }
    const bounds = boxed instanceof GLib.Variant ? boxed.deepUnpack() : boxed;
    return [Number(bounds[0]), Number(bounds[1])];
  }

  _bindSpin(row, name) {
    // gsettings int vs Adw.SpinRow double: a plain bind refuses the mismatch,
    // so the value is copied across, both directions guarded against ping-pong.
    row.set_value(this.settings.get_int(name));
    // AdwSpinRow has no GtkSpinButton's "value-changed", its value is a
    // plain property, so the change arrives as notify::value.
    row.connect("notify::value", () => {
      let value = Math.round(row.get_value());
      if (value !== this.settings.get_int(name)) {
        this.settings.set_int(name, value);
      }
    });
    this.settings.connect(`changed::${name}`, () => {
      let value = this.settings.get_int(name);
      if (value !== row.get_value()) {
        row.set_value(value);
      }
    });
  }

  // -- import / export -----------------------------------------------------

  // Write `document` as pretty JSON to a picked file. A cancel reports
  // nothing; a write failure must not read as a save that happened.
  _saveJsonFile(title, defaultName, document) {
    const dialog = new Gtk.FileDialog();
    dialog.set_title(title);
    dialog.set_initial_name(defaultName);
    // `save` is the callback form, not an `_async`/`_finish` pair GJS
    // promisifies: the callback gets (source, result), `save_finish` the file.
    dialog.save(this._window, null, (_source, result) => {
      let file;
      try {
        file = dialog.save_finish(result);
      } catch (e) {
        return;
      }
      if (file === null) return;
      try {
        file.replace_contents(
          JSON.stringify(document, null, 2),
          null,
          false,
          Gio.FileCreateFlags.NONE,
          null,
        );
      } catch (e) {
        this._configError(this._i18n._("Could not write the file"), e);
      }
    });
  }

  // Read a picked JSON file, hand the parsed document to `onDocument`. Read
  // and parse failures get a dialog; a cancel reports nothing.
  _openJsonFile(title, onDocument) {
    const dialog = new Gtk.FileDialog();
    dialog.set_title(title);
    dialog.open(this._window, null, (_source, result) => {
      let file;
      try {
        file = dialog.open_finish(result);
      } catch (e) {
        return;
      }
      if (file === null) return;
      let text;
      try {
        const [, bytes] = file.load_contents(null);
        text = new TextDecoder().decode(bytes);
      } catch (e) {
        this._configError(this._i18n._("Could not read the file"), e);
        return;
      }
      let doc;
      try {
        doc = JSON.parse(text);
      } catch (e) {
        this._configError(this._i18n._("That file is not readable JSON"), e);
        return;
      }
      onDocument(doc);
    });
  }

  // One dialog shape for adding or editing: field rows, an error line, Cancel and
  // the act; the caller adds its rows, wires `changed` to its verdict, presents.
  _formDialog(heading, acceptIcon, acceptLabel) {
    const rows = new Adw.PreferencesGroup();
    const error = new Gtk.Label({ label: "", wrap: true });
    error.add_css_class("dim-label");

    const content = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
      margin_top: 12,
      margin_bottom: 12,
      margin_start: 12,
      margin_end: 12,
    });
    content.append(rows);
    content.append(error);

    const accept = new Gtk.Button({
      child: new Adw.ButtonContent({
        icon_name: acceptIcon,
        label: acceptLabel,
      }),
      sensitive: false,
      css_classes: ["suggested-action"],
    });
    const header = new Adw.HeaderBar();
    const cancel = new Gtk.Button({ label: this._i18n._("Cancel") });
    header.pack_start(cancel);
    header.pack_end(accept);

    const view = new Adw.ToolbarView();
    view.add_top_bar(header);
    view.set_content(content);

    const dialog = new Adw.Window({
      modal: true,
      transient_for: this._window,
      hide_on_close: true,
      title: heading,
      default_width: 440,
      content: view,
    });
    cancel.connect("clicked", () => dialog.close());
    return { dialog, rows, error, accept };
  }

  // Confirm before replacing a whole list, keys included, which is why it
  // asks; both families share this, only the wording differs.
  _confirmReplace(heading, body, onImport) {
    const dialog = new Adw.MessageDialog({
      transient_for: this._window,
      modal: true,
      heading,
      body,
    });
    dialog.add_response("cancel", this._i18n._("Cancel"));
    dialog.add_response("import", this._i18n._("Import"));
    dialog.set_response_appearance("import", Adw.ResponseAppearance.SUGGESTED);
    dialog.set_default_response("cancel");
    dialog.set_close_response("cancel");
    dialog.connect("response", (_dialog, response) => {
      if (response === "import") onImport();
    });
    dialog.present();
  }

  // Report file problems, never swallow: silence would leave the user
  // thinking their configuration was saved or restored when it was not.
  _configError(heading, e) {
    console.error(LOG_PREFIX, heading, e.message);
    const dialog = new Adw.MessageDialog({
      transient_for: this._window,
      modal: true,
      heading,
      body: e.message,
    });
    dialog.add_response("ok", this._i18n._("OK"));
    dialog.set_default_response("ok");
    dialog.set_close_response("ok");
    dialog.present();
  }
}
