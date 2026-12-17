/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The composer's plus and the surface's FilePicker, one path: the native chooser, the
// overwrite ask, the copy into the chat's workspace; the window holds one.

import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { ChatStore } from "../chat/store/store.js";
import { I18n } from "../i18n.js";

const LOG_PREFIX = "dot-window:";

export class WorkspaceFiles {
  constructor(window) {
    this.window = window;
    // A file staged by the composer's plus, `{chatId, file}`: the send copies it into that
    // chat's workspace; null when none, dropped when the chat moves before the send.
    this._attached = null;
  }

  // The staged file, null when none; the window's send and its rebuild read it.
  get staged() {
    return this._attached;
  }

  // The composer's plus: the native chooser, the pick staged for the next send.
  // The copy happens on send, not here, so a pick nobody sends copies nothing
  attach() {
    this.window.activity();
    const chat = this.window.current;
    if (!chat) {
      console.warn(LOG_PREFIX, "no chat to attach a file to");
      return;
    }
    this.choose((file) => {
      if (!file) {
        return;
      }
      // An overwrite is asked at the pick, before the file is staged: the send
      // copies it, and the yes here is the yes the copy rides.
      this.confirmOverwrite(chat, file, () => {
        this._attached = { chatId: chat.chatId, file };
        this.window._composer.setAttached(file.get_basename());
      });
    });
  }

  // The desktop's own file chooser (the preferences' dialog shape, prefs/base.js); a modal
  // takes the docked strip's focus, so `in_use` stands while the chooser is open.
  choose(callback) {
    const service = this.window.application.service;
    if (service) {
      service.in_use = true;
    }
    const finish = (file) => {
      if (service) {
        service.in_use = false;
      }
      callback(file || null);
    };
    const dialog = new Gtk.FileDialog();
    dialog.set_title(I18n._("Choose a file"));
    dialog.open(this.window, null, (_source, result) => {
      let file = null;
      try {
        file = dialog.open_finish(result);
      } catch (e) {
        console.warn(LOG_PREFIX, `the file chooser failed: ${e.message}`);
      }
      finish(file);
    });
  }

  // Whether a file of this name already stands in the chat's workspace, the
  // overwrite a copy would make; asked before the copy, not during it.
  _workspaceHas(chat, name) {
    return ChatStore.workspaceDir(chat.chatId)
      .get_child(name)
      .query_exists(null);
  }

  // The overwrite ask: a file of the same name standing in the workspace is not replaced
  // without a yes; without a collision the proceed runs at once.
  confirmOverwrite(chat, file, proceed) {
    const name = file.get_basename();
    if (!this._workspaceHas(chat, name)) {
      proceed();
      return;
    }
    this.window._confirm(
      I18n._("Replace the file?"),
      I18n._(
        "A file named {name} already stands in the workspace. Replace it with " +
          "the one you picked?",
        "{name}",
        name,
      ),
      I18n._("Replace"),
      proceed,
    );
  }

  // Copy the picked file into the chat's workspace, replacing a same name only after the
  // overwrite was asked; the answer is the workspace path `/name`, null on failure.
  copyToWorkspace(chat, file) {
    if (!this.window._workspaceLink.ensureWritable(chat.chatId)) {
      return null;
    }
    const dir = ChatStore.workspaceDir(chat.chatId);
    const name = file.get_basename();
    try {
      file.copy(dir.get_child(name), Gio.FileCopyFlags.OVERWRITE, null);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not copy ${file.get_path()} into the workspace:`,
        e.message,
      );
      return null;
    }
    console.info(
      LOG_PREFIX,
      `copied ${name} into chat ${chat.chatId}'s workspace`,
    );
    return `/${name}`;
  }

  // The staged file and the plus's tooltip, cleared together.
  drop() {
    this._attached = null;
    this.window._composer.setAttached(null);
  }
}
