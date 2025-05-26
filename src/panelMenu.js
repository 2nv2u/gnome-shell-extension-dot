/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GObject from "gi://GObject";
import Clutter from "gi://Clutter";

import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

import { ServiceSignal } from "./interface.js";
import * as Menu from "./menu.js";
import * as Prompt from "./prompt.js";

const LOG_PREFIX = "ai-assistant-panel:";

// AIAssistant panel button
export const AIAssistantPanelButton = GObject.registerClass(
    class AIAssistantPanelButton extends PanelMenu.Button {
        _init(extension) {
            super._init(0.0, "AIAssistantPanel");

            this.assistant = extension.assistant;
            this.extension = extension;

            this.add_child(this.assistant.icon);

            //  Window items
            Menu.addSeparator(this.menu, _(this.assistant.name));
            this._hideButton = Menu.addItem(
                this.menu,
                _("Hide"),
                () => {
                    this.assistant.display = false;
                },
                null,
                false
            );
            this._showButton = Menu.addItem(
                this.menu,
                _("Show"),
                () => {
                    this.assistant.display = true;
                },
                null,
                false
            );

            // Prompt items
            this.prompt = new Prompt.PromptController(
                this.menu,
                this.extension
            );

            // Application items
            Menu.addSeparator(this.menu);
            this._startItem = Menu.addItem(this.menu, _("Start"), () => {
                this.assistant.run();
                this._startItem.reactive = false;
            });
            this._resetItem = Menu.addItem(
                this.menu,
                _("Reset"),
                () => {
                    this.assistant.reset();
                },
                null,
                false
            );
            this._quitItem = Menu.addItem(
                this.menu,
                _("Quit"),
                () => {
                    this.assistant.quit();
                },
                null,
                false
            );

            this.assistant.dbus.connect(
                ServiceSignal.CHANGED_RUNNING,
                (service, value) => {
                    this._startItem.reactive = true;
                    this._startItem.visible = !value;
                    this._resetItem.visible = value;
                    this._quitItem.visible = value;
                    if (!value) {
                        this._hideButton.visible = value;
                        this._showButton.visible = value;
                    }
                }
            );
            this.assistant.dbus.connect(
                ServiceSignal.CHANGED_DISPLAY,
                (service, value) => {
                    this._hideButton.visible = value;
                    this._showButton.visible = !value;
                    if (value) {
                        this.add_style_pseudo_class("active");
                    } else {
                        this.remove_style_pseudo_class("active");
                    }
                }
            );
        }

        vfunc_event(event) {
            if (
                event.type() == Clutter.EventType.TOUCH_BEGIN ||
                event.type() == Clutter.EventType.BUTTON_PRESS
            ) {
                if (!this.assistant.running || event.get_button() === 3)
                    return super.vfunc_event(event);
                this.assistant.toggle();
            }
            return Clutter.EVENT_PROPAGATE;
        }

        open(animate) {
            this.prompts.evalReactive();
            this.menu.open(animate);
        }

        close() {
            this.menu.close();
        }

        destroy() {
            super.destroy();
        }
    }
);
