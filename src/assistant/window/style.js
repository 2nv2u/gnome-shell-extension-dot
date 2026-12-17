/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The app's stylesheets, split by area in the sibling styles/ directory, loaded
// once per process and resolved from this module's URL so the install path stays free.

import Gio from "gi://Gio";
import Gtk from "gi://Gtk?version=4.0";
import Gdk from "gi://Gdk?version=4.0";

const LOG_PREFIX = "dot-window:";

export class AppStyle {
  static _providers = null;

  // The stylesheet split by area, plus the disc system and the verdict control; a provider
  // resets on load (gtkcssprovider.c), so each file rides its own, the order is for reading.
  static STYLES = [
    "window.css",
    "discs.css",
    "chat.css",
    "notes.css",
    "surface.css",
    "sidebar.css",
    "composer.css",
    "composer-corner.css",
    "popover.css",
    "verdict.css",
  ];

  static ensure() {
    if (AppStyle._providers !== null) {
      return;
    }
    // The styles live in the sibling styles/ directory (they ship in the zip);
    // resolving it from this module's URL keeps the install path free.
    const stylesDir = Gio.File.new_for_uri(import.meta.url)
      .get_parent()
      .get_parent()
      .get_child("styles");
    const providers = [];
    for (const name of AppStyle.STYLES) {
      const file = stylesDir.get_child(name);
      const provider = new Gtk.CssProvider();
      try {
        provider.load_from_path(file.get_path());
      } catch (e) {
        console.error(LOG_PREFIX, "could not load stylesheet", name, e.message);
        continue;
      }
      Gtk.StyleContext.add_provider_for_display(
        Gdk.Display.get_default(),
        provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
      );
      providers.push(provider);
    }
    AppStyle._providers = providers;
  }
}

// GTK CSS cannot read a size, so these measured numbers travel as re-published rules:
// one provider, one rung above the styles/ .
const FIELD_TOP = 30;
const STREAM_END = 60; // room the answer's bottom keeps above the field's top
const DISC_LIFT = 8; // styles/discs.css `button.scroll-down` base bottom margin

export class StyleVars {
  static _provider = null;
  static _height = 0;
  static _bar = 0;

  // Called from every allocation pass, so deduped, re-loading the provider
  // invalidates the style of every widget on the display.
  static setHeight(height) {
    if (!Number.isFinite(height) || height === StyleVars._height) {
      return;
    }
    StyleVars._height = height;
    StyleVars._publish();
  }

  // The composer's bar height as it measures it (composer/composer.js), it grows and
  // shrinks with what is typed.
  static setBar(height) {
    if (!Number.isFinite(height) || height === StyleVars._bar) {
      return;
    }
    StyleVars._bar = height;
    StyleVars._publish();
  }

  static _publish() {
    if (StyleVars._provider === null) {
      StyleVars._provider = new Gtk.CssProvider();
      Gtk.StyleContext.add_provider_for_display(
        Gdk.Display.get_default(),
        StyleVars._provider,
        Gtk.STYLE_PROVIDER_PRIORITY_USER,
      );
    }
    const bar = StyleVars._bar;
    try {
      StyleVars._provider.load_from_string(
        `.landing-mark { --dot-h: ${StyleVars._height}; }\n` +
          `.chat-stream { margin-bottom: ${bar - FIELD_TOP + STREAM_END}px; }\n` +
          `button.scroll-down { margin-bottom: ${bar + DISC_LIFT}px; }`,
      );
      console.log(
        LOG_PREFIX,
        `published sizes: window ${StyleVars._height}, bar ${bar}`,
      );
    } catch (e) {
      console.error(
        LOG_PREFIX,
        "could not publish the window's sizes",
        e.message,
      );
    }
  }
}
