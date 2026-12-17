/* =============================================================================================================
	Dot
================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import St from "gi://St";
import GObject from "gi://GObject";
import Shell from "gi://Shell";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import { ASSISTANT_NAME, MimeType } from "../interface.js";
import { Menu } from "./menu.js";
import * as Utils from "./utils.js";

const LOG_PREFIX = "dot-prompt:";

const PromptMenuItem = GObject.registerClass(
  class PromptMenuItem extends PopupMenu.PopupSubMenuMenuItem {
    _init(extension, title, callback, ornament = null) {
      this._i18n = new Utils.I18N(extension, gettext);

      super._init(title, false);

      this._explainItem = Menu.addItem(
        this.menu,
        this._i18n._("Explain..."),
        () => {
          callback("explain-prompt");
        },
        ornament,
      );
      this._summarizeItem = Menu.addItem(
        this.menu,
        this._i18n._("Summarize..."),
        () => {
          callback("summarize-prompt");
        },
        ornament,
      );
      this._translateItem = Menu.addItem(
        this.menu,
        this._i18n._("Translate..."),
        () => {
          callback("translate-prompt");
        },
        ornament,
      );
    }
  },
);

export class PromptController {
  constructor(menu, extension, window = null) {
    // Arm before awaiting, GJS promisify-handles neither; armed here too,
    // the service existing only with the gnome tools on.
    Utils.Promisify.ensure([
      [Shell.Screenshot.prototype, "screenshot_stage_to_content"],
      [Shell.Screenshot, "composite_to_stream"],
    ]);

    this.assistant = extension.assistant;
    this.extension = extension;
    this._i18n = new Utils.I18N(extension, gettext);
    this.menu = menu;
    this.window = window;
    this.clipboard = St.Clipboard.get_default();

    let ornament = null;
    if (window) {
      ornament = PopupMenu.Ornament.NONE;
      // The product's name verbatim, a proper noun is not translatable, same
      // words the panel menu's header shows, so both menus name it alike.
      this._separator = Menu.addSeparator(this.menu, ASSISTANT_NAME);
    } else {
      this._separator = Menu.addSeparator(this.menu);
    }

    // TODO: WebKit GJS image paste bug makes it not possible to paste images, find another solution
    this.screenMenu = new PromptMenuItem(
      this.extension,
      this._i18n._("Screenshot..."),
      this._ask_screen.bind(this),
      ornament,
    );
    this.menu.addMenuItem(this.screenMenu);

    this.selectionMenu = new PromptMenuItem(
      this.extension,
      this._i18n._("Selection..."),
      this._ask_selection.bind(this),
      ornament,
    );
    this.menu.addMenuItem(this.selectionMenu);

    // The prompts need the assistant app, stopped, the section hides. Checked
    // on every open, so no signals are tracked.
    this.menu.connect("open-state-changed", (menu, open) => {
      if (!open) return;

      const running = this.assistant.running;
      this._separator.visible = running;
      this.screenMenu.visible = running;
      this.selectionMenu.visible = running;
      if (!running) return;

      // Reset reactivity on every open, a stale false greys a usable menu;
      // only Selection may grey, on empty PRIMARY.
      this.screenMenu.reactive = true;
      this.selectionMenu.reactive =
        this.clipboard.get_mimetypes(St.ClipboardType.PRIMARY).length > 0;
      const preopen = this.selectionMenu.reactive
        ? this.selectionMenu
        : this.screenMenu;
      preopen.menu.open(false);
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
            try {
              this.assistant.ask(input, mimetype, prompt);
            } catch (e) {
              console.error(
                LOG_PREFIX,
                "the selection could not be sent:",
                e.message,
              );
            }
          }
        },
      );
    }
  }

  // The capture's scale factor, stated by its producer: the stage call hands it
  // back, an actor its buffer scale.
  static _scaleOf(actor) {
    const scale =
      typeof actor.get_resource_scale === "function"
        ? actor.get_resource_scale()
        : St.ThemeContext.get_for_stage(global.stage).scale_factor;
    return Number(scale) || 1;
  }

  async _ask_screen(prompt = null) {
    try {
      let content;
      let scale = 1;
      if (this.window) {
        const actor = this.window.get_compositor_private();
        content = actor.paint_to_content(null);
        scale = PromptController._scaleOf(actor);
      } else {
        [content, scale] =
          await new Shell.Screenshot().screenshot_stage_to_content();
        scale = Number(scale) || 1;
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
        stream,
      );
      stream.close(null);
      // The PNG bytes go over the bus as they are, no file, no base64 round
      // trip here. The app base64s them for the model when it builds the request.
      const bytes = stream.steal_as_bytes();
      console.debug(
        LOG_PREFIX,
        `captured ${bytes.get_size()} bytes of ${MimeType.PNG} at scale ${scale}`,
      );
      this.assistant.ask(bytes, MimeType.PNG, prompt, scale);
    } catch (e) {
      // Without it a failed capture reads as a dead menu item, not a broken call.
      console.error(LOG_PREFIX, "the screenshot capture failed:", e.message);
    }
  }
}
