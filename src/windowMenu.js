/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Meta from "gi://Meta";
import St from "gi://St";

import * as BoxPointer from "resource:///org/gnome/shell/ui/boxpointer.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as WindowMenu from "resource:///org/gnome/shell/ui/windowMenu.js";

import * as Prompt from "./prompt.js";

export class WindowMenuManager extends WindowMenu.WindowMenuManager {
    constructor(extension) {
        super();
        this.extension = extension;
    }

    showWindowMenuForWindow(window, type, rect) {
        if (!Main.sessionMode.hasWmMenus) return;

        if (type !== Meta.WindowMenuType.WM)
            throw new Error("Unsupported window menu type");

        let menu = new WindowMenu.WindowMenu(window, this._sourceActor);
        this.prompt = new Prompt.PromptController(menu, this.extension, window);

        this._manager.addMenu(menu);

        menu.connect("activate", () => {
            window.check_alive(global.get_current_time());
        });
        let destroyId = window.connect("unmanaged", () => {
            menu.close();
        });

        this._sourceActor.set_size(
            Math.max(1, rect.width),
            Math.max(1, rect.height)
        );
        this._sourceActor.set_position(rect.x, rect.y);
        this._sourceActor.show();

        menu.open(BoxPointer.PopupAnimation.FADE);
        menu.actor.navigate_focus(null, St.DirectionType.TAB_FORWARD, false);
        menu.connect("open-state-changed", (menu_, isOpen) => {
            if (isOpen) return;

            this._sourceActor.hide();
            menu.destroy();
            window.disconnect(destroyId);
        });
    }
}
