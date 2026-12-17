/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat in front's workspace folder, linked into the home folder (`~/Dot` by default).
// The link follows the chat, is removed rather than left dangling.

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { ChatState } from "../../interface.js";
import { ChatStore } from "./store/store.js";

const LOG_PREFIX = "dot-workspace:";

// The fallback link name. It carries the app's prefix because the home
// folder belongs to every other app as much as to this one.
const DEFAULT_NAME = "Dot";

// The modes of a folder the user may read and not change: the directory mode gates
// entries, the file modes gate edits, only the first leaves files writable.
const DIR_WRITABLE = 0o755;
const DIR_READ_ONLY = 0o555;
const FILE_WRITABLE = 0o644;
const FILE_READ_ONLY = 0o444;

export class WorkspaceLink {
  constructor() {
    // The preference: the switch and the name in home.
    this._enabled = false;
    this._name = DEFAULT_NAME;
    // What is on disk right now, so `sync()` costs no chmod when nothing changed.
    // Writability belongs to one target: re-pointing clears it.
    this._link = null;
    this._target = null;
    this._writable = null;
  }

  // The `workspace` config section (`{link, name}`), from `applyConfig`,
  // a settings change re-configures rather than restarts.
  configure(section) {
    const row = section || {};
    this._enabled = row.link === true;
    this._name = WorkspaceLink._safeName(row.name);
  }

  get enabled() {
    return this._enabled;
  }

  // The link's path only while it stands **and** points at this chat's workspace,
  // another chat's row must not open one chat's files under another's name.
  linkFor(chatId) {
    if (!this._link || !chatId) {
      return null;
    }
    return this._target === ChatStore.workspaceDir(chatId).get_path()
      ? this._link
      : null;
  }

  // The one place the link is decided, off the same `ChatState` verdict the property
  // carries, idempotent, safe to call from every state report.
  sync(chatId, state) {
    if (!this._enabled || !chatId) {
      this._remove();
      return;
    }
    const directory = ChatStore.workspaceDir(chatId);
    if (!WorkspaceLink._ensureFolder(directory)) {
      this._remove();
      return;
    }
    // The link is moving: read-only belongs to the link, not the folder, the one
    // left behind goes back writable, or its next `workspace_write` fails silently.
    if (this._target && this._target !== directory.get_path()) {
      this._restoreWritable();
    }
    const path = this._linkPath();
    if (path === null || !this._ensureLink(path, directory)) {
      return;
    }
    this._link = path;
    if (this._target !== directory.get_path()) {
      this._target = directory.get_path();
      this._writable = null;
    }
    const writable = state !== ChatState.IDLE;
    if (this._writable !== writable) {
      WorkspaceLink._setWritable(directory, writable);
      this._writable = writable;
      console.info(
        LOG_PREFIX,
        `${this._target} is ${writable ? "writable" : "read-only"}, session ${state}`,
      );
    }
  }

  // The workspace made writable for a write the user asked for: the idle protection
  // yields, only a mode this class set is restored, and the record follows the change.
  ensureWritable(chatId) {
    if (!chatId) {
      return false;
    }
    const directory = ChatStore.workspaceDir(chatId);
    if (!WorkspaceLink._ensureFolder(directory)) {
      return false;
    }
    if (this._target === directory.get_path() && this._writable === false) {
      WorkspaceLink._setWritable(directory, true);
      this._writable = true;
      console.info(
        LOG_PREFIX,
        `${directory.get_path()} is writable for the user's write`,
      );
    }
    return true;
  }

  // On the way out, and whenever the link should not be there: the link
  // goes and its workspace goes back writable.
  _remove() {
    this._restoreWritable();
    if (this._link) {
      try {
        // unlink, not delete: this takes the link and never what it points at.
        GLib.unlink(this._link);
        console.info(LOG_PREFIX, `removed the link ${this._link}`);
      } catch (e) {
        console.warn(LOG_PREFIX, `could not remove ${this._link}:`, e.message);
      }
    }
    this._link = null;
    this._target = null;
    this._writable = null;
  }

  // The last pointed-at folder, restored. Only ever one this class made
  // read-only, a mode the user set is never second-guessed.
  _restoreWritable() {
    if (this._target && this._writable === false) {
      WorkspaceLink._setWritable(Gio.File.new_for_path(this._target), true);
    }
    this._writable = null;
  }

  // Teardown (the app's shutdown): the link is this process's, so it does not
  // outlive it.
  close() {
    this._remove();
  }

  // -- the two halves of the link --

  // The workspace has to exist before anything points at it, a link to a folder that
  // is not there is a broken icon in the file manager.
  static _ensureFolder(directory) {
    try {
      if (!directory.query_exists(null)) {
        directory.make_directory_with_parents(null);
      }
      return true;
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not create ${directory.get_path()}:`,
        e.message,
      );
      return false;
    }
  }

  // `~/<name>` pointing at `directory`, made once and re-pointed when it points
  // elsewhere, false when the name is the user's own, the one case this refuses.
  _ensureLink(path, directory) {
    const target = directory.get_path();
    let isLink = false;
    try {
      isLink = GLib.file_test(path, GLib.FileTest.IS_SYMLINK);
      if (isLink && GLib.file_read_link(path) === target) {
        return true;
      }
    } catch (e) {
      console.warn(LOG_PREFIX, `could not read the link ${path}:`, e.message);
    }
    if (!isLink && GLib.file_test(path, GLib.FileTest.EXISTS)) {
      console.warn(
        LOG_PREFIX,
        `${path} is a file or folder of the user's, not a link, the workspace ` +
          "link was not made; change its name in the preferences",
      );
      return false;
    }
    try {
      if (isLink) {
        // make_symbolic_link refuses a taken name, so the stale link goes first.
        GLib.unlink(path);
      }
      Gio.File.new_for_path(path).make_symbolic_link(target, null);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not link ${path} to ${target}:`,
        e.message,
      );
      return false;
    }
    console.info(LOG_PREFIX, `${path} -> ${target}`);
    return true;
  }

  _linkPath() {
    const home = GLib.get_home_dir();
    if (!home) {
      console.warn(LOG_PREFIX, "no home folder to link the workspace into");
      return null;
    }
    return GLib.build_filenamev([home, this._name]);
  }

  // -- the mode of the folder --

  // The whole workspace, not only its top: the files inside are what the user would
  // edit, and a folder mode alone stops adding and deleting but not changing.
  static _setWritable(directory, writable) {
    const stack = [directory];
    let failed = 0;
    while (stack.length) {
      const folder = stack.pop();
      try {
        GLib.chmod(folder.get_path(), writable ? DIR_WRITABLE : DIR_READ_ONLY);
      } catch (e) {
        failed += 1;
      }
      for (const row of WorkspaceLink._children(folder)) {
        const file = folder.get_child(row.name);
        if (row.dir) {
          stack.push(file);
          continue;
        }
        try {
          GLib.chmod(
            file.get_path(),
            writable ? FILE_WRITABLE : FILE_READ_ONLY,
          );
        } catch (e) {
          failed += 1;
        }
      }
    }
    if (failed) {
      console.warn(
        LOG_PREFIX,
        `${failed} item(s) in ${directory.get_path()} kept their own mode`,
      );
    }
    return failed === 0;
  }

  static _children(directory) {
    const rows = [];
    let enumerator = null;
    try {
      enumerator = directory.enumerate_children(
        "standard::name,standard::type",
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        null,
      );
      for (;;) {
        const info = enumerator.next_file(null);
        if (!info) {
          break;
        }
        rows.push({
          name: info.get_name(),
          dir: info.get_file_type() === Gio.FileType.DIRECTORY,
        });
      }
      enumerator.close(null);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not list ${directory.get_path()}:`,
        e.message,
      );
    }
    return rows;
  }

  // One name in the home folder: a `/`, leading dot, `~` or absolute path is not a
  // name, and the default wins rather than a link somewhere unasked for.
  static _safeName(name) {
    const text = String(name ?? "").trim();
    if (!text) {
      return DEFAULT_NAME;
    }
    if (
      GLib.path_is_absolute(text) ||
      text.includes("/") ||
      text.includes("\\") ||
      text.startsWith(".") ||
      text.startsWith("~")
    ) {
      console.warn(
        LOG_PREFIX,
        `'${text}' is not a usable link name, using '${DEFAULT_NAME}'`,
      );
      return DEFAULT_NAME;
    }
    return text;
  }
}
