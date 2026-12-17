/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import {
  ExtensionPreferences,
  gettext,
} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { APPLICATION_ID, RESOURCE_PATH, ASSISTANT_NAME } from "./interface.js";
import * as Utils from "./extension/utils.js";

import { GeneralPage } from "./prefs/general.js";
import { PromptsPage } from "./prefs/prompts.js";
import { ModelsPage } from "./prefs/model/model.js";
import { ToolsPage } from "./prefs/tools.js";
import { TtsPage, SttPage } from "./prefs/audio.js";

// The prefs window: the zip-root entry the shell loads, window, settings, the
// one app proxy, the all-reset; tabs are pages under `prefs/` (PrefsPage base).
const LOG_PREFIX = "dot-prefs:";

export default class DotPanelExtensionPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    this._window = window;
    // 40% more height than libadwaita's template default (640×576), read off the default.
    window.default_height = Math.round(window.default_height * 1.4);
    this._i18n = new Utils.I18N(this, gettext);
    this._window.connect("close-request", () => {
      this._i18n.destroy();
      this._i18n = null;
      this._window = null;
      // The watcher outlives the window on its own: a NameOwnerChanged
      // subscription would keep rebuilding rows for a window that is gone.
      if (this._assistantWatch) {
        this._assistantWatch.run_dispose();
        this._assistantWatch = null;
      }
    });

    // Dot's own glyphs resolve by name in this process too (extension/utils.js Icons).
    Utils.Icons.register(this.dir.get_child("icons/").get_path(), window.get_display());

    this._installStyles();

    this.settings = this.getSettings("org.gnome.shell.extensions.dot");

    // One page per family: AdwPreferencesWindow's switcher makes them tabs and
    // the search spans all of them. Order here = order the tabs read.
    this._firstPage = null;
    this._pages = [
      new GeneralPage(this),
      new PromptsPage(this),
      new ModelsPage(this),
      new ToolsPage(this),
      new TtsPage(this),
      new SttPage(this),
    ];
    for (const page of this._pages) page.build();

    this._addAboutButton();
    this._queryAssistant();
    this._watchAssistant();
    this._window.search_enabled = true;
  }

  // One CSS provider per file, never shared — a provider resets on every load;
  // a missing file falls back to the theme's drawing rather than a dead window.
  _installStyles() {
    for (const path of [
      "assistant/styles/verdict.css",
      "prefs/styles.css",
    ]) {
      try {
        const provider = new Gtk.CssProvider();
        provider.load_from_path(this.dir.get_child(path).get_path());
        Gtk.StyleContext.add_provider_for_display(
          this._window.get_display(),
          provider,
          Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
      } catch (e) {
        console.warn(LOG_PREFIX, "could not load stylesheet", path, e.message);
      }
    }
  }

  // The about button lives in libadwaita's header bar around the page stack, so
  // it is reached through the stack rather than modelled.
  _addAboutButton() {
    const aboutButton = new Gtk.Button({
      child: new Adw.ButtonContent({
        icon_name: "help-about-symbolic",
      }),
    });
    const pagesStack = this._firstPage.get_parent(); // AdwViewStack
    const contentStack = pagesStack.get_parent().get_parent(); // GtkStack
    const preferences = contentStack.get_parent(); // GtkBox
    const headerBar = preferences
      .get_first_child()
      .get_next_sibling()
      .get_first_child()
      .get_first_child()
      .get_first_child(); // AdwHeaderBar
    headerBar.pack_start(aboutButton);
    aboutButton.connect("clicked", () => {
      this.showAbout();
    });
  }

  // -- the reset that reaches every tab -------------------------------------

  // One reset per schema key, a key at default emits nothing, so a no-op reset
  // does not restart the extension. Then rebuild unbound rows.
  resetAll() {
    for (const key of this.settings.list_keys()) {
      this.settings.reset(key);
    }
    for (const page of this._pages) {
      if (page.rebuild) page.rebuild();
    }
  }

  // -- asking the assistant over D-Bus (the tool table + engine options) ----

  // The tool table and engine list are the app's, not settings, they come over
  // D-Bus to the pages that show them.
  _queryAssistant() {
    DotPanelExtensionPreferences._askAssistant("engines", (engines) => {
      // null → the app is not running
      for (const page of this._pages) {
        if (page.onEngines) page.onEngines(engines);
      }
    });
    DotPanelExtensionPreferences._askAssistant("tools", (tools) => {
      // null → the app is not running
      for (const page of this._pages) {
        if (page.onTools) page.onTools(tools);
      }
    });
  }

  // A proxy whose only job is the bus name keeps the window honest, an
  // accordion would otherwise stay `Dot not running`.

  // One session-bus proxy both callers share; `onProxy` gets null if it cannot
  // be built. DO_NOT_AUTO_START everywhere: prefs never launches the app.
  static _makeProxy(flags, onProxy) {
    Gio.DBusProxy.new_for_bus(
      Gio.BusType.SESSION,
      flags,
      null,
      APPLICATION_ID,
      RESOURCE_PATH,
      APPLICATION_ID,
      null,
      (source, result) => {
        let proxy;
        try {
          proxy = Gio.DBusProxy.new_for_bus_finish(result);
        } catch (e) {
          onProxy(null);
          return;
        }
        onProxy(proxy);
      },
    );
  }

  _watchAssistant() {
    DotPanelExtensionPreferences._makeProxy(
      Gio.DBusProxyFlags.DO_NOT_AUTO_START |
        Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES,
      (proxy) => {
        if (proxy === null) return;
        // Built asynchronously: the window can be gone when it answers, and a
        // watcher subscribing then rebuilds rows for an invisible window.
        if (!this._window) {
          proxy.run_dispose();
          return;
        }
        this._assistantWatch = proxy;
        proxy.connect("notify::g-name-owner", () => this._queryAssistant());
      },
    );
  }

  // One JSON method call on the app's bus name, onJson(null) when the app is not running;
  // both ways of arriving there are logged, the journal is where a failed call shows.
  static _askAssistant(method, onJson) {
    DotPanelExtensionPreferences._makeProxy(
      Gio.DBusProxyFlags.DO_NOT_AUTO_START,
      (proxy) => {
        if (proxy === null) {
          console.warn(LOG_PREFIX, `${method}: the proxy never came up`);
          onJson(null);
          return;
        }
        if (proxy.g_name_owner === null) {
          console.log(LOG_PREFIX, `${method}: Dot is not on the bus`);
          onJson(null);
          return;
        }
        proxy.call(
          method,
          null,
          Gio.DBusCallFlags.NONE,
          -1,
          null,
          (callSource, callResult) => {
            try {
              onJson(JSON.parse(proxy.call_finish(callResult).deepUnpack()[0]));
            } catch (e) {
              console.warn(LOG_PREFIX, `${method} failed:`, e.message);
              onJson(null);
            }
          },
        );
      },
    );
  }

  showAbout() {
    const about_window = new Adw.AboutWindow({
      transient_for: this._window,
      modal: true,
      "application-icon": "application",
    });
    // The name is the product's, not a preference; the subtitle stays
    // untranslated, it expands a proper noun, not a sentence.
    about_window.set_application_name(ASSISTANT_NAME);
    about_window.set_version(`${this.metadata.version}`);
    about_window.set_developer_name("2nv2u");
    about_window.set_issue_url(this.metadata.url + "/issues");
    about_window.set_website(this.metadata.url);
    about_window.set_license_type(Gtk.License.GPL_3_0);
    about_window.set_copyright(this._i18n._("copyright") + " © 2025 2nv2u");
    about_window.show();
  }
}
