/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Meta from "gi://Meta";
import Shell from "gi://Shell";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import * as PanelMenu from "./panelMenu.js";
import * as WindowMenu from "./windowMenu.js";
import * as Utils from "./utils.js";

const SETTINGS_DELAY = 500;
const DEFAULT_WINDOW_MENU_MANAGER = Main.wm._windowMenuManager;

// AI Assistant Panel
export default class AIAssistantPanelExtension extends Extension {
    // Enable AI Assistant
    enable() {
        this._settingTimer = new Utils.Timer(SETTINGS_DELAY);
        this.settings = this.getSettings();
        this.settings.connect("changed", () => {
            this._settingTimer.run(() => {
                this.disable();
                this.enable();
            });
        });

        import(
            "./assistant/" +
                this.settings.get_string("assistant") +
                "/extension.js"
        )
            .then((module) => {
                this.assistant = new module.Assistant(this);
                this.panel = new PanelMenu.AIAssistantPanelButton(this);
                Main.panel.addToStatusArea(
                    "AIAssistantPanelButton",
                    this.panel,
                    1,
                    "center"
                );
                if (this.settings.get_boolean("window-menu")) {
                    Main.wm._windowMenuManager =
                        new WindowMenu.WindowMenuManager(this);
                }
                if (this.settings.get_boolean("use-shortcut")) {
                    Main.wm.addKeybinding(
                        "assistant-shortcut",
                        this.settings,
                        Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                        Shell.ActionMode.NORMAL,
                        () => {
                            this.assistant.toggle();
                        }
                    );
                }
            })
            .catch((error) => {
                console.error(error);
            });
    }

    // Disable AI Assistant
    disable() {
        Main.wm._windowMenuManager = DEFAULT_WINDOW_MENU_MANAGER;
        Main.wm.removeKeybinding("assistant-shortcut");
        this._settingTimer.cancel();
        this.assistant.destroy();
        this.assistant = null;
        this.panel.destroy();
        this.panel = null;
        this.settings = null;
    }
}
