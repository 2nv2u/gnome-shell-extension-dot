/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// How a chat goes to disk: the manifest, one new chunk per save, the copies, the removal.

import Gio from "gi://Gio";

import { MimeType } from "../../../interface.js";
import { ToolImage } from "../../tool/image.js";
import { ChatStore } from "./store.js";

const LOG_PREFIX = "dot-store:";

export class StoreWrite {
  // -- writing --

  // The manifest, plus one new chunk for whatever is not written yet: `storedCount` is
  // how many messages the chunks hold, so a rename-or-stamp save writes the manifest.
  static save(session) {
    const history = session.historyJson();
    if (!history.length) {
      // A journal outlives its log: emptying it keeps the manifest, whose permission
      // answers outlive the log; a chat of the user's is gone whole.
      if (session.scheduled) {
        StoreWrite._clearStream(session.chatId);
        session.storedCount = 0;
      } else {
        StoreWrite.remove(session.chatId);
        session.storedCount = 0;
        return;
      }
    }
    const directory = ChatStore.dirFor(session.chatId);
    if (!ChatStore._ensureDir(directory)) {
      return;
    }
    // A **shorter** history cannot be appended to, the next load would read the erased
    // messages back, so the kept prefix is rewritten as one fresh chunk.
    const stored = session.storedCount;
    if (history.length < stored) {
      StoreWrite._clearStream(session.chatId);
      session.storedCount = 0;
    }
    const written = Math.min(session.storedCount, history.length);
    if (history.length > written) {
      const chunkId = ChatStore.newChunkId();
      const rows = history
        .slice(written)
        .map((row, index) =>
          StoreWrite._storeCopy(directory, chunkId, row, index),
        );
      const chunk = ChatStore.streamDir(session.chatId).get_child(
        `${chunkId}.json`,
      );
      if (
        !ChatStore._writeJson(chunk, {
          version: ChatStore.VERSION,
          chat: session.chatId,
          chunk: chunkId,
          messages: rows,
        })
      ) {
        return;
      }
      session.storedCount = history.length;
    }
    ChatStore._writeJson(ChatStore.manifestFor(session.chatId), {
      version: ChatStore.VERSION,
      id: session.chatId,
      title: session.title || "",
      model: session.model || "",
      created: session.created || Date.now(),
      lastUsed: session.lastUsed || session.created || Date.now(),
      // Which scheduled question this folder journals, "" for one the user owns, the
      // field that makes a chat special lives here, not in a second store (§2).
      scheduled: session.scheduled || "",
      // The user's verdict about the band, the tabs themselves ride
      // their own files under surfaces/, written below.
      surfaceClosed: session.surfaceClosed === true,
      // The tabs in order and the one in front, each tab's surface is its own
      // file under surfaces/, named from its id.
      surfaces: (session.storedSurfaces || []).map((one) => one.id),
      activeSurface: session.activeId || "",
      // What the chunks hold, so the next save knows where to start, hand-edited
      // chunks are rewritten whole rather than guessed at.
      messages: history.length,
      permissions: session.chatPermissions(),
      original: StoreWrite._originalRow(session),
      usage: StoreWrite._usageRow(session),
    });
    // One file per tab under surfaces/, order and front on the manifest above; a tab that
    // left loses its file, and a chat with no surfaces loses the folder and the legacy app.json.
    StoreWrite._writeSurfaces(session);
  }

  // Each file, named from its id, carries the surface; files no tab names are
  // deleted (no orphans).
  static _writeSurfaces(session) {
    const surfaces = session.storedSurfaces || [];
    const directory = ChatStore.dirFor(session.chatId);
    const dir = directory.get_child(ChatStore.SURFACES);
    const keep = new Set();
    if (surfaces.length) {
      ChatStore._ensureDir(dir);
      for (const one of surfaces) {
        const file = ChatStore.tabFile(session.chatId, one.id);
        keep.add(file.get_basename());
        ChatStore._writeJson(file, {
          version: ChatStore.VERSION,
          id: one.id,
          surface: one.surface.toStored(),
        });
      }
      if (dir.query_exists(null)) {
        for (const name of ChatStore._childNames(dir)) {
          if (!keep.has(name)) {
            ChatStore._deleteFile(dir.get_child(name), name);
          }
        }
      }
    } else if (dir.query_exists(null)) {
      ChatStore._removeAll(dir);
    }
    const legacy = ChatStore.legacyFile(session.chatId);
    if (legacy.query_exists(null)) {
      ChatStore._deleteFile(legacy, ChatStore.APP);
    }
  }

  // The capture's JPEG goes next to the chunk that refers to it, which carries the name,
  // not the bytes, the name is reproducible from the chunk id plus the index.
  static _storeCopy(directory, chunkId, row, index) {
    const thumb = row && row.thumb;
    if (!thumb || !thumb.data) {
      return row;
    }
    const name = `${chunkId}-${index}.jpg`;
    const file = directory.get_child(ChatStore.MEDIA).get_child(name);
    const bytes = ChatStore._decodeBase64(thumb.data);
    if (bytes === null || !ChatStore._writeBytes(file, bytes)) {
      // No copy on disk: keep the history readable and lose the picture, the
      // same way a capture that never decoded degrades.
      console.warn(LOG_PREFIX, `could not write the capture's copy ${name}`);
      delete row.thumb;
      return row;
    }
    const stored = {
      file: `${ChatStore.MEDIA}/${name}`,
      mime: thumb.mime || MimeType.JPEG,
      width: thumb.width || 0,
      height: thumb.height || 0,
    };
    row.thumb = stored;
    return row;
  }

  // Everything the stream wrote: every chunk and capture copy **except** `screenshot.jpg`
  //, that file belongs to the chat, not a turn. Only a shortened history reaches this.
  static _clearStream(chatId) {
    const stream = ChatStore.streamDir(chatId);
    if (stream.query_exists(null)) {
      for (const name of ChatStore._childNames(stream)) {
        ChatStore._deleteFile(stream.get_child(name), name);
      }
    }
    const media = ChatStore.mediaDir(chatId);
    if (media.query_exists(null)) {
      for (const name of ChatStore._childNames(media)) {
        if (name === ChatStore.ORIGINAL) {
          continue;
        }
        ChatStore._deleteFile(media.get_child(name), name);
      }
    }
  }
  static _originalRow(session) {
    const shot = session.original;
    if (!shot) {
      return null;
    }
    return {
      file: `${ChatStore.MEDIA}/${ChatStore.ORIGINAL}`,
      mime: shot.mime || MimeType.JPEG,
      width: shot.width || 0,
      height: shot.height || 0,
    };
  }

  // The token counts the endpoints reported, in their own count, null when no backend
  // ever sent one: a row of zeros reads as an answered-empty conversation.
  static _usageRow(session) {
    const usage = session.usage;
    if (!usage || !usage.rounds) {
      return null;
    }
    return {
      prompt: usage.prompt,
      completion: usage.completion,
      total: usage.total,
      rounds: usage.rounds,
      last: usage.last || null,
    };
  }

  // The newest full capture as one JPEG, overwriting the previous, asked for when the
  // chat ends, not when the capture arrives: a full encode costs hundreds of ms.
  static flushOriginal(session) {
    const shot = session.original;
    if (!shot || !shot.data) {
      return false; // a reopened chat already has the file, and no pixels to flush
    }
    const bytes = ToolImage.toJpegBytes(shot.data);
    if (!bytes) {
      console.warn(LOG_PREFIX, "the stored original could not be encoded");
      return false;
    }
    const file = ChatStore.originalFile(session.chatId);
    if (!ChatStore._writeBytes(file, bytes)) {
      return false;
    }
    session.original = {
      data: null,
      file: `${ChatStore.MEDIA}/${ChatStore.ORIGINAL}`,
      mime: MimeType.JPEG,
      width: shot.width,
      height: shot.height,
    };
    // The manifest goes again with the file it names, one pointing at a screenshot that
    // is not there reports "it says it has one but cannot open it".
    StoreWrite.save(session);
    console.info(
      LOG_PREFIX,
      `stored the chat's original capture: ${session.original.width}x` +
        `${session.original.height} at ${file.get_path()}`,
    );
    return true;
  }

  // The whole folder goes: a chat is its conversation, its captures and the
  // workspace the assistant filled while it was working.
  static remove(chatId) {
    const directory = ChatStore.dirFor(chatId);
    try {
      if (!directory.query_exists(null)) {
        return;
      }
      ChatStore._removeAll(directory);
    } catch (e) {
      console.warn(LOG_PREFIX, `could not delete chat ${chatId}:`, e.message);
    }
  }

  // The sidebar's "Workspace" and the header's folder button: the folder is made on the
  // way in, and the link's name opens when it points at this chat.
  static openWorkspace(chatId, linkPath = null) {
    const directory = linkPath
      ? Gio.File.new_for_path(linkPath)
      : ChatStore.workspaceDir(chatId);
    if (!ChatStore._ensureDir(directory)) {
      return false;
    }
    try {
      Gio.AppInfo.launch_default_for_uri(directory.get_uri(), null);
      return true;
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `no handler for ${directory.get_path()}:`,
        e.message,
      );
      return false;
    }
  }
}
