/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

// Menu item builders, behavior belongs to a class (no stray
// module-level functions), even when that class only holds statics.
export class Menu {
  static addItem(menu, text, callback, ornament = null, visible = true) {
    let item = new PopupMenu.PopupMenuItem(text);
    if (ornament != null) item.setOrnament(ornament);
    item.visible = visible;
    item.connect("activate", callback);
    menu.addMenuItem(item);
    return item;
  }

  static addSeparator(menu, text = null) {
    let item = new PopupMenu.PopupSeparatorMenuItem(text);
    menu.addMenuItem(item);
    return item;
  }
}
