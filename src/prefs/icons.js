/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The per-source icon map (keyed like `tool-permissions`, no entry keeps the
// assistant's own glyph) and the dialog that edits it; the page holds one.

import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

import { ToolFormat } from "../assistant/window/toolFormat.js";

const LOG_PREFIX = "dot-prefs:";

export class SourceIcons {
  constructor(page) {
    this.page = page;
  }

  // Writing one entry, and answering whether that was possible at all. An empty
  // icon is a delete: the key holds only what the user decided about.
  _saveIcon(key, name, icon) {
    if (!this.page._hasKey(key)) {
      console.warn(
        LOG_PREFIX,
        `no schema key '${key}', the icon cannot be set`,
      );
      return false;
    }
    const map = this.page._jsonMap(key);
    if (icon) {
      map[name] = icon;
    } else {
      delete map[name];
    }
    this.page.settings.set_string(key, JSON.stringify(map));
    return true;
  }

  // The preview's glyph for a possibly-empty name: a real glyph, not an empty
  // icon name — a hole reads as a broken control.
  _iconGlyph(icon) {
    return icon || "image-x-generic-symbolic";
  }

  // A row's prefix control: flat, an affordance of the row, not a page action,
  // wearing the glyph it edits, so an override is visible without opening anything.
  _iconButton(glyph, tooltip, onClick) {
    const button = new Gtk.Button({
      icon_name: glyph,
      valign: Gtk.Align.CENTER,
    });
    button.add_css_class("flat");
    button.add_css_class("source-glyph");
    button.set_tooltip_text(tooltip);
    button.connect("clicked", onClick);
    return button;
  }

  // What a source is drawn as, the assistant's own resolution (toolFormat.js): stored
  // icon, else Dot's own for a built-in, else the fallback — one rule, no disagreement.
  _sourceIcon(service) {
    return ToolFormat.icon(service, { sources: this.page._jsonMap("source-icons") });
  }

  // The row's prefix glyph: a read-only image for a built-in, the editing button
  // for a server, greyed when the schema lacks the key; both wear one footprint.
  _sourcePrefix(service, builtin) {
    if (!builtin) {
      const iconKey = "source-icons";
      const iconKnown = this.page._hasKey(iconKey);
      if (!iconKnown) {
        console.warn(
          LOG_PREFIX,
          `no schema key '${iconKey}', the row is inert`,
        );
      }
      const iconButton = this._iconButton(
        this._sourceIcon(service),
        this.page._i18n._("Set the icon this source and its tools are drawn as"),
        () => this._setSourceIcon(service, iconButton),
      );
      iconButton.set_sensitive(iconKnown);
      return iconButton;
    }
    return new Gtk.Image({
      icon_name: this._sourceIcon(service),
      valign: Gtk.Align.CENTER,
      css_classes: ["source-glyph"],
    });
  }

  // Whether the session's icon theme carries the name: the assistant draws these
  // glyphs itself, and a name it lacks draws a hole.
  _hasIcon(name) {
    if (!name) return false;
    const display = this.page._window ? this.page._window.get_display() : null;
    if (!display) return true; // nothing to ask: nothing to check against
    return Gtk.IconTheme.get_for_display(display).has_icon(name);
  }

  // One dialog for both levels: an entry row, a preview mirroring the typed name
  // verbatim (the hole shown, not described), and an error line.
  _iconDialog(heading, subtitle, current, onApply) {
    const { dialog, rows, error, accept } = this.page._formDialog(
      heading,
      "emblem-ok-symbolic",
      this.page._i18n._("Set"),
    );
    const entry = new Adw.EntryRow({
      title: this.page._i18n._("Icon name"),
      tooltip_text: subtitle,
      text: current || "",
    });
    const preview = new Gtk.Image({
      icon_name: this._iconGlyph(current),
      pixel_size: 16,
    });
    entry.add_suffix(preview);
    rows.add(entry);

    const word = accept.get_child();
    const validate = () => {
      const typed = entry.get_text().trim();
      preview.set_from_icon_name(this._iconGlyph(typed));
      word.label = typed ? this.page._i18n._("Set") : this.page._i18n._("Remove");
      if (!typed) {
        accept.set_sensitive(Boolean(current));
        error.set_label(
          current
            ? ""
            : this.page._i18n._("Empty, this already uses Dot's own icon"),
        );
      } else if (this._hasIcon(typed)) {
        accept.set_sensitive(true);
        error.set_label("");
      } else {
        accept.set_sensitive(false);
        error.set_label(
          this.page._i18n._(
            "The icon theme has no icon with that name, it would draw nothing",
          ),
        );
      }
    };
    entry.connect("changed", validate);
    // Live from the first frame: the field opens already filled.
    validate();

    accept.connect("clicked", () => {
      const typed = entry.get_text().trim();
      if (typed && !this._hasIcon(typed)) return;
      dialog.close();
      onApply(typed);
    });
    dialog.present();
  }

  // The source's own glyph. The row's button is redrawn by hand: a settings
  // change restarts the extension, not this window.
  _setSourceIcon(service, button) {
    this._iconDialog(
      this.page._i18n._("Icon for this source"),
      this.page._i18n._(
        "An icon-theme name, such as folder-open-symbolic. It is drawn for this " +
          "source and for its tools when nothing else matches.",
      ),
      this.page._jsonMap("source-icons")[service] || "",
      (icon) => {
        if (this._saveIcon("source-icons", service, icon)) {
          button.set_icon_name(this._sourceIcon(service));
        }
      },
    );
  }
}
