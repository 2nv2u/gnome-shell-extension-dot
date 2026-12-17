/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Chat persistence: one folder per chat, append-only; the directions are their own files.

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { StoreRead } from "./read.js";
import { StoreWrite } from "./write.js";

const LOG_PREFIX = "dot-store:";

export class ChatStore {
  static VERSION = 2;

  static MANIFEST = "manifest.json";
  static STREAM = "stream";
  static MEDIA = "media";
  static WORKSPACE = "workspace";
  // One file per tab under surfaces/, order and front tab on the manifest; the single app.json
  // written before this layout still reads, and a new-layout save removes it.
  static SURFACES = "surfaces";
  static APP = "app.json";
  // The one full capture a chat keeps, overwritten by the next and flushed when the chat
  // ends, encoded once on the way out, not per turn.
  static ORIGINAL = "screenshot.jpg";

  // -- the folders --

  static chatsDir() {
    return Gio.File.new_for_path(
      GLib.build_filenamev([GLib.get_user_data_dir(), "dot", "chats"]),
    );
  }

  static dirFor(chatId) {
    return ChatStore.chatsDir().get_child(String(chatId));
  }

  static manifestFor(chatId) {
    return ChatStore.dirFor(chatId).get_child(ChatStore.MANIFEST);
  }

  // The legacy single-surface file (app.json) written before the per-tab layout, still
  // read, and a save that writes the new layout removes it.
  static legacyFile(chatId) {
    return ChatStore.dirFor(chatId).get_child(ChatStore.APP);
  }

  // The id made path-safe with a deterministic hash tail: ids that sanitize alike cannot
  // overwrite one another, and a tab is found by its id alone.
  static tabFile(chatId, id) {
    const text = String(id || "");
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
    }
    const safe =
      text.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64) || "surface";
    return ChatStore.dirFor(chatId)
      .get_child(ChatStore.SURFACES)
      .get_child(`${safe}-${hash.toString(16).padStart(8, "0")}.json`);
  }

  static streamDir(chatId) {
    return ChatStore.dirFor(chatId).get_child(ChatStore.STREAM);
  }

  static mediaDir(chatId) {
    return ChatStore.dirFor(chatId).get_child(ChatStore.MEDIA);
  }

  // The folder the `workspace` tool family is confined to, its name means *this
  // conversation's* workspace, not a GNOME workspace.
  static workspaceDir(chatId) {
    return ChatStore.dirFor(chatId).get_child(ChatStore.WORKSPACE);
  }

  static originalFile(chatId) {
    return ChatStore.mediaDir(chatId).get_child(ChatStore.ORIGINAL);
  }

  // -- ids --

  // A chat's id: random, opaque, and carrying no ordering, the manifest holds
  // the timestamps the interface sorts on.
  static newChatId() {
    return GLib.uuid_string_random();
  }

  // A chunk's id: UUIDv7 as dashed hex, so the names sort chronologically, 48 bits of
  // millisecond plus a counter, because a split writes several chunks per millisecond.
  static #chunkTime = 0;
  static #chunkSeq = 0;

  static newChunkId() {
    let now = Date.now();
    if (now === ChatStore.#chunkTime) {
      ChatStore.#chunkSeq += 1;
    } else {
      ChatStore.#chunkTime = now;
      ChatStore.#chunkSeq = 0;
    }
    if (ChatStore.#chunkSeq > 0xfff) {
      // More than 4096 chunks in one millisecond: move to the next one rather
      // than wrap the counter and write a chunk that sorts before its siblings.
      now += 1;
      ChatStore.#chunkTime = now;
      ChatStore.#chunkSeq = 0;
    }
    const time = now.toString(16).padStart(12, "0").slice(-12);
    const seq = ChatStore.#chunkSeq.toString(16).padStart(3, "0");
    // Sixteen hex digits of noise for the last two groups: 3 beside the variant bits,
    // 12 for the node, a uuid4's tail once its dashes are gone is as good a source.
    const noise = GLib.uuid_string_random().replace(/-/g, "").slice(16, 32);
    const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
    return (
      `${time.slice(0, 8)}-${time.slice(8, 12)}-7${seq}-` +
      `${variant}${noise.slice(0, 3)}-${noise.slice(3, 15)}`
    );
  }

  // -- reading --

  // The store's reading half is its own file, the load stays the store's name:
  // every caller keeps one store, the rows come off disk in read.js.
  static load() {
    return StoreRead.load();
  }

  // -- writing --

  // The writing half is its own file too, the verbs stay the store's names:
  // the manifest, the chunk, the capture, the original, the folder's removal.
  static save(session) {
    return StoreWrite.save(session);
  }

  static flushOriginal(session) {
    return StoreWrite.flushOriginal(session);
  }

  static remove(chatId) {
    return StoreWrite.remove(chatId);
  }

  static openWorkspace(chatId, linkPath = null) {
    return StoreWrite.openWorkspace(chatId, linkPath);
  }

  // -- the plumbing --

  static _deleteFile(file, name) {
    try {
      file.delete(null);
      return true;
    } catch (e) {
      console.warn(LOG_PREFIX, `could not delete ${name}:`, e.message);
      return false;
    }
  }

  static _childNames(directory) {
    const names = [];
    let enumerator = null;
    try {
      enumerator = directory.enumerate_children(
        "standard::name",
        Gio.FileQueryInfoFlags.NONE,
        null,
      );
      for (;;) {
        const file = enumerator.next_file(null);
        if (!file) {
          break;
        }
        names.push(file.get_name());
      }
      enumerator.close(null);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not read ${directory.get_path()}:`,
        e.message,
      );
    }
    return names;
  }

  static _isDirectory(file) {
    try {
      const info = file.query_info(
        "standard::type",
        Gio.FileQueryInfoFlags.NONE,
        null,
      );
      return info.get_file_type() === Gio.FileType.DIRECTORY;
    } catch (e) {
      return false;
    }
  }

  static _ensureDir(directory) {
    if (directory.query_exists(null)) {
      return true;
    }
    try {
      // Gio.File.make_parents() is gone (it was deprecated in 2.58); this is
      // the call that creates the whole path.
      directory.make_directory_with_parents(null);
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

  static _readJson(file) {
    const bytes = ChatStore._readBytes(file);
    if (bytes === null) {
      return null;
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) {
      return null;
    }
  }

  static _readBytes(file) {
    try {
      const [, bytes] = file.load_contents(null);
      return bytes.get_data ? bytes.get_data() : bytes;
    } catch (e) {
      return null;
    }
  }

  static _decodeBase64(data) {
    try {
      const bytes = GLib.base64_decode(data);
      return bytes.get_data ? bytes.get_data() : bytes;
    } catch (e) {
      return null;
    }
  }

  // tmp + move, so a crash mid-write cannot leave a half-written chunk or a
  // manifest that parses as nothing.
  static _writeJson(file, payload) {
    return ChatStore._writeBytes(
      file,
      new TextEncoder().encode(JSON.stringify(payload)),
    );
  }

  static _writeBytes(file, bytes) {
    try {
      const parent = file.get_parent();
      if (parent) {
        ChatStore._ensureDir(parent);
      }
      // The sibling this replaces, asked for on the **parent**: `get_child` is relative
      // to the file it is called on, so asking the file itself gives it as a directory.
      const tmp = parent.get_child(`${file.get_basename()}.tmp`);
      // GJS keeps cancellable as a required positional argument.
      const stream = tmp.create(Gio.FileCreateFlags.NONE, null);
      stream.write_bytes(new GLib.Bytes(bytes), null);
      stream.close(null);
      // …and g_file_move keeps its nullable progress callback the same way.
      tmp.move(file, Gio.FileCopyFlags.OVERWRITE, null, null);
      return true;
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not write ${file.get_path()}:`,
        e.message,
      );
      return false;
    }
  }

  static _removeAll(file) {
    if (ChatStore._isDirectory(file)) {
      for (const name of ChatStore._childNames(file)) {
        ChatStore._removeAll(file.get_child(name));
      }
    }
    file.delete(null);
  }
}
