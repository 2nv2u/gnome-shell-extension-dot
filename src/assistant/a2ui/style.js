/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The widgets' stylesheet, loaded once from this module's directory, the install path stays
// unknown; its own provider: load_from_file resets first, so window/style.js's cannot carry it.

import Gio from "gi://Gio";
import Gtk from "gi://Gtk?version=4.0";
import Gdk from "gi://Gdk?version=4.0";

const LOG_PREFIX = "dot-a2ui:";

export class A2Style {
  static _provider = null;

  static ensure() {
    if (A2Style._provider !== null) {
      return;
    }
    const provider = new Gtk.CssProvider();
    // The stylesheet lives next to the sources (it ships in the zip);
    // resolving it from this module's URL keeps the install path free.
    const css = Gio.File.new_for_uri(import.meta.url)
      .get_parent()
      .get_child("a2ui.css");
    try {
      provider.load_from_path(css.get_path());
    } catch (e) {
      console.error(
        LOG_PREFIX,
        "could not load the a2ui stylesheet",
        css.get_path(),
        e.message,
      );
      return;
    }
    Gtk.StyleContext.add_provider_for_display(
      Gdk.Display.get_default(),
      provider,
      Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
    );
    A2Style._provider = provider;
  }
}
