/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gdk from "gi://Gdk";
import Gtk from "gi://Gtk";

import { PrefsRows } from "./rows.js";
import { PrefsPage } from "./base.js";

// GTK4 dropped gdk_keyval_type(), so modifiers are listed by hand: one alone
// is not a shortcut, it is the first half of one (see the hotkey recorder).
const MODIFIER_KEYVALS = [
  Gdk.KEY_Shift_L,
  Gdk.KEY_Shift_R,
  Gdk.KEY_Control_L,
  Gdk.KEY_Control_R,
  Gdk.KEY_Alt_L,
  Gdk.KEY_Alt_R,
  Gdk.KEY_Meta_L,
  Gdk.KEY_Meta_R,
  Gdk.KEY_Super_L,
  Gdk.KEY_Super_R,
  Gdk.KEY_Hyper_L,
  Gdk.KEY_Hyper_R,
  Gdk.KEY_Caps_Lock,
  Gdk.KEY_Num_Lock,
  Gdk.KEY_Scroll_Lock,
];

// The first tab: what Dot is called, how it opens, how it sits on
// the screen, and the all-reset.
export class GeneralPage extends PrefsPage {
  build() {
    const page = this._page("General", "preferences-system-symbolic");

    const settingsGroup = new Adw.PreferencesGroup({
      title: this._i18n._("Assistant"),
      description: this._i18n._(
        "You can change some default behavior and integrations",
      ),
    });
    page.add(settingsGroup);

    PrefsRows.addSwitch(
      this._i18n._("Hotkey"),
      this._i18n._("Enable hotkey to open Dot"),
      settingsGroup,
      "use-shortcut",
      this.settings,
    );

    let hotKeyRow = new Adw.ActionRow({
      title: this._i18n._("Key combination"),
      subtitle: this._i18n._(
        "Key combination to toggle the shortcuts overview",
      ),
    });
    this.settings.bind(
      "use-shortcut",
      hotKeyRow,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
    hotKeyRow.set_tooltip_text(
      this._i18n._("Hotkey can be changed if Super + Alt L is already used"),
    );
    const shortcutLabel = new Gtk.ShortcutLabel({
      disabled_text: this._i18n._("Select a hotkey"),
      accelerator: this.settings.get_strv("assistant-shortcut")[0],
      valign: Gtk.Align.CENTER,
      halign: Gtk.Align.CENTER,
    });
    this.settings.connect("changed::assistant-shortcut", () => {
      shortcutLabel.set_accelerator(
        this.settings.get_strv("assistant-shortcut")[0],
      );
    });
    hotKeyRow.connect("activated", () => {
      const controller = new Gtk.EventControllerKey();
      const content = new Adw.StatusPage({
        title: this._i18n._("New hotkey"),
        icon_name: "preferences-desktop-keyboard-shortcuts-symbolic",
      });
      const editor = new Adw.Window({
        modal: true,
        transient_for: page.get_root(),
        hide_on_close: true,
        width_request: 320,
        height_request: 240,
        resizable: false,
        content,
      });
      editor.add_controller(controller);
      controller.connect("key-pressed", (_, keyval, keycode, state) => {
        let mask = state & Gtk.accelerator_get_default_mod_mask();
        mask &= ~Gdk.ModifierType.LOCK_MASK;
        if (!mask && keyval === Gdk.KEY_Escape) {
          editor.close();
          return Gdk.EVENT_STOP;
        }
        // A lone modifier is the first half of a shortcut, recording "Super"
        // alone gives a binding that can never fire; it counts once joined.
        if (!mask && MODIFIER_KEYVALS.includes(keyval)) {
          return Gdk.EVENT_STOP;
        }
        this.settings.set_strv("assistant-shortcut", [
          Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask),
        ]);
        editor.destroy();
        return Gdk.EVENT_STOP;
      });
      editor.present();
    });
    hotKeyRow.add_suffix(shortcutLabel);
    hotKeyRow.activatable_widget = shortcutLabel;
    settingsGroup.add(hotKeyRow);

    PrefsRows.addSwitch(
      this._i18n._("Auto start"),
      this._i18n._("Start Dot automatically"),
      settingsGroup,
      "auto-start",
      this.settings,
    );

    // Drop-down mode: the window docks as a buttonless top strip; only the
    // default is a preference, the shell sizes off what the window reports.
    PrefsRows.addSwitch(
      this._i18n._("Drop-down mode"),
      this._i18n._("Open Dot as a strip docked at the top of the screen"),
      settingsGroup,
      "dropdown-mode",
      this.settings,
    );

    // Percent of the work area the docked strip takes, a percent, not pixels;
    // landing takes the published minimum, a drag keeps its size.
    const dropDownHeightRow = this._spinRow(
      this._i18n._("Drop-down height"),
      "dropdown-height",
    );
    dropDownHeightRow.subtitle = this._i18n._(
      "Percent of the screen the strip takes when it has something to show",
    );
    this.settings.bind(
      "dropdown-mode",
      dropDownHeightRow,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
    settingsGroup.add(dropDownHeightRow);

    // The only route to the `transparent` window class (../assistant/styles/window.css);
    // it rides initialize as a plain key, like `dropdown`.
    PrefsRows.addSwitch(
      this._i18n._("Transparent background"),
      this._i18n._("Let the desktop show through the Dot window"),
      settingsGroup,
      "window-transparent",
      this.settings,
    );

    // The app's idle clock, riding as `idle_timeout`: the app owns the clock,
    // the shell draws its icon; 0 never times out.
    const idleRow = this._spinRow(
      this._i18n._("Idle timeout"),
      "idle-timeout",
      1,
      60,
    );
    idleRow.tooltip_text = this._i18n._(
      "Minutes left alone before opening it starts a new chat; 0 never goes idle",
    );
    settingsGroup.add(idleRow);

    // `popup_timeout`: one wait for both question kinds, unanswered, timeout for
    // the assistant, a one-call deny for a prompt.
    const popupRow = this._spinRow(
      this._i18n._("Popup timeout"),
      "popup-timeout",
      1,
      10,
    );
    popupRow.tooltip_text = this._i18n._(
      "Minutes a question or a confirmation waits before it is taken away: " +
        "Dot hears timeout, and a confirmation denies for that one call",
    );
    settingsGroup.add(popupRow);

    // The all-reset, on the first page because it is not one family's, and it
    // asks first, because the keys hold API keys.
    const resetGroup = new Adw.PreferencesGroup({
      title: this._i18n._("Reset"),
      description: this._i18n._(
        "Returns every setting on every page to what the extension ships with",
      ),
    });
    page.add(resetGroup);

    const resetRow = new Adw.ActionRow({
      title: this._i18n._("Reset all preferences"),
      subtitle: this._i18n._(
        "Name and prompts, models and their keys, MCP servers, tool policy, engines",
      ),
    });
    const resetButton = new Gtk.Button({
      label: this._i18n._("Reset"),
      valign: Gtk.Align.CENTER,
    });
    resetButton.add_css_class("destructive-action");
    resetButton.connect("clicked", () => this._confirmReset());
    resetRow.add_suffix(resetButton);
    resetRow.activatable_widget = resetButton;
    resetGroup.add(resetRow);
  }

  // Adw.MessageDialog, not AlertDialog (libadwaita 1.6; this runs on GNOME 45).
  // Cancel is default and close response; Reset is drawn destructive.
  _confirmReset() {
    const dialog = new Adw.MessageDialog({
      transient_for: this._window,
      modal: true,
      heading: this._i18n._("Reset all preferences?"),
      body: this._i18n._(
        "Hotkey, prompts, drop-down settings, models and " +
          "their keys, MCP servers, tool policy and engines all go back to what " +
          "the extension ships with. This cannot be undone.",
      ),
    });
    dialog.add_response("cancel", this._i18n._("Cancel"));
    dialog.add_response("reset", this._i18n._("Reset"));
    dialog.set_response_appearance("reset", Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_default_response("cancel");
    dialog.set_close_response("cancel");
    dialog.connect("response", (_dialog, response) => {
      // The write is the window's: every schema key, then every page that
      // built rows from one builds them again.
      if (response === "reset") this._host.resetAll();
    });
    dialog.present();
  }
}
