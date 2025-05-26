/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import St from "gi://St";
import GObject from "gi://GObject";
import Shell from "gi://Shell";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

import { MimeType } from "./assistant/extension.js";
import * as Menu from "./menu.js";

const PromptMenuItem = GObject.registerClass(
    class PromptMenuItem extends PopupMenu.PopupSubMenuMenuItem {
        _init(title, callback, ornament = null) {
            super._init(title, false);

            // Prompts
            this._explainItem = Menu.addItem(
                this.menu,
                _("Explain..."),
                () => {
                    callback("explain-prompt");
                },
                ornament
            );
            this._summarizeItem = Menu.addItem(
                this.menu,
                _("Summarize..."),
                () => {
                    callback("summarize-prompt");
                },
                ornament
            );
            this._translateItem = Menu.addItem(
                this.menu,
                _("Translate..."),
                () => {
                    callback("translate-prompt");
                },
                ornament
            );
            this._pasteItem = Menu.addItem(
                this.menu,
                _("Paste"),
                callback,
                ornament
            );
        }
    }
);

export class PromptController {
    constructor(menu, extension, window = null) {
        this.assistant = extension.assistant;
        this.extension = extension;
        this.menu = menu;
        this.window = window;
        this.clipboard = St.Clipboard.get_default();

        let ornament = null;
        if (window) {
            ornament = PopupMenu.Ornament.NONE;
            Menu.addSeparator(this.menu, _(this.assistant.name));
        } else {
            Menu.addSeparator(this.menu);
        }

        // TODO: WebKit GJS image paste bug makes it not possible to paste images, find another solution
        // this.screenMenu = new PromptMenuItem(
        //     _("Screenshot..."),
        //     this._ask_screen.bind(this),
        //     ornament
        // );
        // this.menu.addMenuItem(this.screenMenu);

        this.selectionMenu = new PromptMenuItem(
            _("Selection..."),
            this._ask_selection.bind(this),
            ornament
        );
        this.menu.addMenuItem(this.selectionMenu);

        this.menu.connect("open-state-changed", (menu, open) => {
            if (open) {
                if (
                    this.assistant.running &&
                    this.clipboard.get_mimetypes(St.ClipboardType.PRIMARY)
                        .length > 0
                ) {
                    this.selectionMenu.reactive = true;
                    this.selectionMenu.menu.open(false);
                } else if (this.assistant.running) {
                    this.selectionMenu.reactive = false;
                    // this.screenMenu.reactive = true;
                    // this.screenMenu.menu.open(false);
                } else {
                    // this.screenMenu.reactive = false;
                    this.selectionMenu.reactive = false;
                }
            }
        });
    }

    async _ask_selection(prompt = null) {
        let called = false;
        for (const mimetype of Object.values(MimeType)) {
            this.clipboard.get_content(
                St.ClipboardType.PRIMARY,
                mimetype,
                (clipboard, input) => {
                    if (!called && input && input.get_size() > 0) {
                        called = true;
                        this.assistant.ask(input, mimetype, prompt);
                    }
                }
            );
        }
    }

    async _ask_screen(prompt = null) {
        let content;
        if (this.window) {
            content = this.window
                .get_compositor_private()
                .paint_to_content(null);
        } else {
            [content] =
                await new Shell.Screenshot().screenshot_stage_to_content();
        }
        const stream = Gio.MemoryOutputStream.new_resizable();
        await Shell.Screenshot.composite_to_stream(
            content.get_texture(),
            0,
            0,
            -1,
            -1,
            1,
            null,
            0,
            0,
            1,
            stream
        );
        stream.close(null);
        this.assistant.ask(stream.steal_as_bytes(), MimeType.PNG, prompt);
    }
}
