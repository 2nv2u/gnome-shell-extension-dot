/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Meta from "gi://Meta";
import Shell from "gi://Shell";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import * as PanelMenu from "./extension/panelMenu.js";
import * as WindowMenu from "./extension/windowMenu.js";
import * as Utils from "./extension/utils.js";
import { ShellService } from "./extension/shellService.js";
import { Assistant } from "./extension/assistant.js";

const SETTINGS_DELAY = 500;
const DEFAULT_WINDOW_MENU_MANAGER = Main.wm._windowMenuManager;
const LOG_PREFIX = "dot-extension:";

export default class DotPanelExtension extends Extension {
  enable() {
    this._settingTimer = new Utils.Timer(SETTINGS_DELAY);
    this.settings = this.getSettings();
    // Settings changes restart the extension, wrong for an app-side write
    // mid-turn (already applied; the key is the restart copy). Guard, not debounce.
    this._quietSettings = 0;
    this._settingsSignalId = this.settings.connect(
      "changed",
      (settings, key) => {
        if (this._quietSettings) return;
        console.log(
          LOG_PREFIX,
          "the",
          key,
          "preference changed, restarting the extension to push it",
        );
        this._settingTimer.run(() => {
          this.disable();
          this.enable();
        });
      },
    );

    this.assistant = new Assistant(this);
    this.panel = new PanelMenu.DotPanelButton(this);
    Main.panel.addToStatusArea("DotPanelButton", this.panel, 1, "center");

    if (this.settings.get_boolean("use-shortcut")) {
      this._addShortcut();
    }

    // The shell service runs the `gnome` family's shell-only half: off means no
    // windows, workspaces, monitors, screenshots or notifications.
    if (this.settings.get_boolean("tools-gnome")) {
      this.shell = new ShellService();
    }

    if (this.settings.get_boolean("window-menu")) {
      Main.wm._windowMenuManager = new WindowMenu.WindowMenuManager(this);
    }
  }

  // GLib emits `changed` synchronously from the setter, so the guard holds only
  // across the call, and it counts, so a nested write cannot clear it running.
  setStringQuietly(key, value) {
    this._quietSettings += 1;
    try {
      this.settings.set_string(key, value);
    } finally {
      this._quietSettings -= 1;
    }
  }

  // Registered before the optional services: one that fails must not take the
  // hotkey down; GNOME 49 made a refusal silent, so log what came back.
  _addShortcut() {
    let keys = this.settings.get_strv("assistant-shortcut");
    let action = Main.wm.addKeybinding(
      "assistant-shortcut",
      this.settings,
      Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
      Shell.ActionMode.NORMAL,
      () => {
        this.assistant.toggle();
      },
    );
    if (action === Meta.KeyBindingAction.NONE) {
      console.warn(
        LOG_PREFIX,
        "hotkey",
        keys,
        "refused, invalid accelerator, or already bound elsewhere",
      );
    } else {
      console.info(LOG_PREFIX, "hotkey", keys, "registered");
    }
  }

  disable() {
    Main.wm._windowMenuManager = DEFAULT_WINDOW_MENU_MANAGER;
    Main.wm.removeKeybinding("assistant-shortcut");
    // Every timer made through Utils.Timer, not just this class's: a pending one
    // fires after the objects it closes over are gone, screen lock disables.
    Utils.Timer.destroy();
    if (this._settingsSignalId) {
      this.settings.disconnect(this._settingsSignalId);
      this._settingsSignalId = null;
    }
    if (this.shell) {
      this.shell.destroy();
      this.shell = null;
    }
    if (this.assistant) {
      this.assistant.destroy();
      this.assistant = null;
    }
    if (this.panel) {
      this.panel.destroy();
      this.panel = null;
    }
    this.settings = null;
  }
}
