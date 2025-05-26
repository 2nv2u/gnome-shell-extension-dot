/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

export function addItem(menu, text, callback, ornament = null, visible = true) {
    let item = new PopupMenu.PopupMenuItem(text);
    if (ornament != null) item.setOrnament(ornament);
    item.visible = visible;
    item.connect("activate", callback);
    menu.addMenuItem(item);
    return item;
}

export function addSeparator(menu, text = null) {
    let item = new PopupMenu.PopupSeparatorMenuItem(text);
    menu.addMenuItem(item);
}
