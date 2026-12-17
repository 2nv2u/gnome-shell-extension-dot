/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// How a chat comes off disk: manifests and chunks read back into restore's rows.

import GLib from "gi://GLib";

import { SurfaceForm } from "../../tool/surface/form.js";
import { ChatStore } from "./store.js";

const LOG_PREFIX = "dot-store:";

export class StoreRead {
  // -- reading --

  // Every stored chat, oldest created first, the order `this.chats` keeps,
  // which the sidebar re-sorts by `lastUsed` on its own.
  static load() {
    const chats = [];
    const directory = ChatStore.chatsDir();
    if (directory.query_exists(null)) {
      let skipped = 0;
      for (const name of ChatStore._childNames(directory)) {
        const child = directory.get_child(name);
        if (!ChatStore._isDirectory(child)) {
          // A plain file is a chat from the one-file-per-chat layout: left where it
          // is, and said out loud, or a vanishing conversation reads as a bug.
          skipped += 1;
          continue;
        }
        const chat = StoreRead._readChat(child);
        if (chat !== null) {
          chats.push(chat);
        }
      }
      if (skipped) {
        console.warn(
          LOG_PREFIX,
          `${skipped} chat file(s) in ${directory.get_path()} are in the old ` +
            "one-file layout and are not read, this version stores each chat " +
            "as a folder",
        );
      }
    }
    chats.sort((a, b) => (a.created || 0) - (b.created || 0));
    return chats;
  }

  static _readChat(directory) {
    const manifest = ChatStore._readJson(
      directory.get_child(ChatStore.MANIFEST),
    );
    if (!manifest) {
      return null; // a folder we cannot read is simply not a chat
    }
    const messages = [];
    const stream = directory.get_child(ChatStore.STREAM);
    if (stream.query_exists(null)) {
      const chunks = ChatStore._childNames(stream)
        .filter((name) => name.endsWith(".json"))
        .sort();
      for (const name of chunks) {
        messages.push(
          ...StoreRead._readChunk(directory, stream.get_child(name)),
        );
      }
    }
    // A chat with no history is not a chat: the store never writes one, and one
    // whose chunks have gone is the same thing.
    if (!messages.length) {
      return null;
    }
    if (manifest.id && String(manifest.id) !== directory.get_basename()) {
      console.warn(
        LOG_PREFIX,
        `the chat folder ${directory.get_basename()} holds a manifest naming ` +
          `${manifest.id}, the folder name is the id`,
      );
    }
    return {
      // The folder **is** the id, a manifest naming another is a half-copied chat;
      // following it would read this folder's chunks beside another's. The name wins.
      id: directory.get_basename(),
      title: manifest.title || "",
      model: manifest.model || "",
      created: Number(manifest.created) || 0,
      lastUsed: Number(manifest.lastUsed) || Number(manifest.created) || 0,
      scheduled: manifest.scheduled || "",
      // Whether the user closed the band, the verdict rides the
      // manifest; the tabs themselves are files under surfaces/ (§8).
      surfaceClosed: manifest.surfaceClosed === true,
      // The chat's surface record, null when none exists: the transcript is the fallback.
      surfaces: StoreRead._surfaceRecord(directory, manifest),
      messages: messages,
      // The allow/deny answers made inside this conversation. They outlive the
      // run they were made in now: the gate arms itself from this on restore.
      permissions: manifest.permissions || {},
      // The stored original, as a row with no pixels in it, the tool that
      // reads it goes to the file when there are none (ChatSession.original).
      original: manifest.original || null,
      // What the endpoints reported for this chat, in their own count, it rides with
      // the chat, so reopening does not lose the one number that is a measurement.
      usage: manifest.usage || null,
      // Where it came from: a chat read from its own folder is already on disk as it
      // will be written, so the session that loads it starts clean (ChatSession.restore).
      fromDisk: true,
    };
  }

  // `{surfaces, active}` or null; both the tab shape and the pre-tab app.json read. Absent
  // or unreadable is never drawn, the session's restore falls back to the transcript.
  static _surfaceRecord(directory, manifest) {
    if (
      manifest &&
      Array.isArray(manifest.surfaces) &&
      manifest.surfaces.length
    ) {
      const surfaces = [];
      for (const id of manifest.surfaces) {
        const data = ChatStore._readJson(
          ChatStore.tabFile(directory.get_basename(), id),
        );
        const surface = data && data.surface;
        if (!surface || typeof surface !== "object") {
          continue;
        }
        surfaces.push({
          id: SurfaceForm.tabId(surface, data.id || id),
          surface: surface,
        });
      }
      if (surfaces.length) {
        return { surfaces: surfaces, active: manifest.activeSurface || "" };
      }
    }
    const data = ChatStore._readJson(directory.get_child(ChatStore.APP));
    if (!data || typeof data !== "object") {
      return null;
    }
    if (Array.isArray(data.apps)) {
      const surfaces = [];
      for (const one of data.apps) {
        const surface = one && one.surface;
        if (!surface || typeof surface !== "object") {
          continue;
        }
        surfaces.push({
          id: SurfaceForm.tabId(surface, one.id),
          surface: surface,
        });
      }
      return surfaces.length
        ? { surfaces: surfaces, active: data.active || "" }
        : null;
    }
    const surface = data.surface;
    if (!surface || typeof surface !== "object") {
      return null;
    }
    const id = SurfaceForm.tabId(surface);
    return { surfaces: [{ id: id, surface: surface }], active: id };
  }

  // One chunk's messages, with the capture copies put back; a message the chunk never
  // dated wears the chunk's own millisecond, UUIDv7's first 48 bits are its stamp.
  static _readChunk(directory, file) {
    const data = ChatStore._readJson(file);
    if (!data || !Array.isArray(data.messages)) {
      console.warn(LOG_PREFIX, `unreadable chunk: ${file.get_basename()}`);
      return [];
    }
    const millis = StoreRead._chunkMillis(file.get_basename());
    for (const message of data.messages) {
      if (message && !message.date && millis !== null) {
        message.date = millis;
      }
      const thumb = message && message.thumb;
      if (!thumb || !thumb.file) {
        continue;
      }
      const copy = ChatStore._readBytes(
        directory.resolve_relative_path(thumb.file),
      );
      if (copy === null) {
        // The picture is gone but the text summary is not: the chat says what was
        // captured and shows nothing, the same degradation as a missing GdkPixbuf.
        console.warn(LOG_PREFIX, `a capture's copy is missing: ${thumb.file}`);
        delete message.thumb;
        continue;
      }
      thumb.data = GLib.base64_encode(copy);
      delete thumb.file;
    }
    return data.messages;
  }

  // A chunk's own millisecond stamp: UUIDv7's first 48 bits. Null when the name
  // is not one, the message stays undated rather than wearing a wrong date.
  static _chunkMillis(name) {
    const hex = String(name)
      .replace(/\.json$/, "")
      .replace(/-/g, "")
      .slice(0, 12);
    if (!/^[0-9a-f]{12}$/i.test(hex)) {
      return null;
    }
    const millis = parseInt(hex, 16);
    return Number.isFinite(millis) && millis > 0 ? millis : null;
  }
}
