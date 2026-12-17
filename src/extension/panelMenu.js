/* =============================================================================================================
	Dot
================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GObject from "gi://GObject";
import Clutter from "gi://Clutter";

import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import {
  ASSISTANT_NAME,
  ChatState,
  ServiceSignal,
  WindowState,
} from "../interface.js";
import { Menu } from "./menu.js";
import * as Prompt from "./prompt.js";
import * as Utils from "./utils.js";

export const DotPanelButton = GObject.registerClass(
  class DotPanelButton extends PanelMenu.Button {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);

      // The accessible name is the product's name verbatim, a proper noun never
      // goes through the catalog, so a screen reader says what it is.
      super._init(0.0, ASSISTANT_NAME);

      this.assistant = extension.assistant;
      this.extension = extension;

      this.add_child(this.assistant.icon);

      // Left click toggles; other presses are the context menu's. It stops on
      // `captured-event`, vfunc_event gets no button events.
      this.connect("captured-event", (actor, event) => {
        if (
          event.type() === Clutter.EventType.BUTTON_PRESS &&
          event.get_button() === Clutter.BUTTON_PRIMARY &&
          !this.menu.isOpen
        ) {
          this.assistant.toggle();
          return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
      });

      // The menu's identity: the product's name verbatim, a proper noun never
      // goes through the catalog, same words the extension manager shows.
      this._nameSeparator = Menu.addSeparator(this.menu, ASSISTANT_NAME);
      this._hideButton = Menu.addItem(
        this.menu,
        this._i18n._("Hide"),
        () => {
          this.assistant.display = false;
        },
        null,
        false,
      );
      this._showButton = Menu.addItem(
        this.menu,
        this._i18n._("Show"),
        () => {
          // Show/Hide only move the window, unlike toggle() it asks for no new
          // chat: the item brings the current conversation back.
          this.assistant.open();
        },
        null,
        false,
      );

      // Close asks rather than does, puts the conversation away, deletes
      // nothing; Quit under it.
      this._closeItem = Menu.addItem(
        this.menu,
        this._i18n._("Close"),
        () => {
          this.assistant.idleChat();
        },
        null,
        false,
      );
      this._quitItem = Menu.addItem(
        this.menu,
        this._i18n._("Quit"),
        () => {
          this.assistant.quit();
        },
        null,
        false,
      );

      // Prompt items, the controller keeps itself alive on the menu's open
      // signal, and nothing reads the reference back.
      new Prompt.PromptController(this.menu, this.extension);

      // The separator belongs to Start, not between the sections: with the app
      // running, Start is hidden and a bare separator is a line to nowhere.
      this._appSeparator = Menu.addSeparator(this.menu);
      this._startItem = Menu.addItem(this.menu, this._i18n._("Start"), () => {
        // Start brings the app up without opening its window; the prompts
        // are the other way a window appears, gated by `assistant-popup`.
        this.assistant.start();
        this._startItem.reactive = false;
      });

      // One function of (running, display, chat state), separate handlers let
      // signal order decide; sync the running app.
      this._running = this.assistant.running;
      this._display = this.assistant.display;
      this._chatState = this.assistant.chatState;
      this._windowState = this.assistant.windowState;
      this._updateMenu();

      this.assistant.dbus.connect(
        ServiceSignal.CHANGED_RUNNING,
        (service, value) => {
          this._running = value;
          this._updateMenu();
        },
      );
      this.assistant.dbus.connect(
        ServiceSignal.CHANGED_DISPLAY,
        (service, value) => {
          this._display = value;
          this._updateMenu();
        },
      );
      // The app's two reports say whether Close has anything to do, `busy` is
      // a streaming answer, `window_state` what is on screen.
      this.assistant.dbus.connect(
        ServiceSignal.CHANGED_CHAT_STATE,
        (service, value) => {
          this._chatState = value;
          this._updateMenu();
        },
      );
      this.assistant.dbus.connect(
        ServiceSignal.CHANGED_WINDOW_STATE,
        (service, value) => {
          this._windowState = value;
          this._updateMenu();
        },
      );
    }

    _updateMenu() {
      const running = this._running;
      const display = running && this._display;
      // The name header is the menu's identity, so it stays whether the app is
      // running or not, the prompt section below hides itself.
      this._nameSeparator.visible = true;
      this._startItem.reactive = true;
      this._startItem.visible = !running;
      this._appSeparator.visible = !running;
      this._quitItem.visible = running;
      this._closeItem.visible = running;
      // Inert when the act would do nothing, a silent no-op reads as broken
      // (the app refuses mid-stream; idle+offscreen has nothing to put away).
      this._closeItem.reactive =
        running &&
        this._chatState !== ChatState.BUSY &&
        !(
          this._chatState === ChatState.IDLE &&
          this._windowState !== WindowState.OPEN
        );
      this._hideButton.visible = display;
      this._showButton.visible = running && !this._display;
      if (display) {
        this.add_style_pseudo_class("active");
      } else {
        this.remove_style_pseudo_class("active");
      }
    }
  },
);
