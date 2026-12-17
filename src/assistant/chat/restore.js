/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// How a chat comes back: the stored row applied, or a history loaded wholesale.

import { LLMModel } from "../../interface.js";
import { ChatStore } from "./store/store.js";
import { ChatMessage } from "./message.js";
import { ContextCount } from "./context.js";
import { SurfaceSet } from "./surfaces.js";

export class ChatRestore {
  // The session the row is applied to.
  constructor(session) {
    this._session = session;
  }

  // Wholesale swap: dirty the chat, zero the chunk offset (a copy has no chunks; `restore()` is
  // the one caller whose chunks already match). `storedSurfaces` beats the rebuild from these entries.
  loadHistory(entries, storedSurfaces = null) {
    const session = this._session;
    const messages = (entries || []).map((entry) =>
      ChatMessage.fromJson(entry),
    );
    session._messages = messages;
    // Segments are unique per chat and a copy inherits them, start above the highest present so
    // the next question cannot collide; a history with none is re-stamped whole or never cut back to.
    let top = 0;
    for (const message of messages) {
      top = Math.max(top, message.segment || 0);
    }
    if (messages.some((message) => !message.segment)) {
      let turn = 0;
      for (const message of messages) {
        if (turn === 0 || message.role === "user") {
          turn += 1;
        }
        message.segment = turn;
      }
      top = Math.max(top, turn);
    }
    session._segment = top;
    session._turnSegment = 0;
    session._storedCount = 0;
    session._dirty = true;
    session._restoreSurface(storedSurfaces);
  }

  // A chat read back from its folder starts **clean**, the chunks on disk already carry
  // the history; it starts dirty when no folder holds this id.
  restore(stored) {
    const session = this._session;
    session.title = stored.title || "";
    // The scheduled field first, it says this chat has no workspace folder to re-arm.
    session._scheduled = stored.scheduled || "";
    // Closed before the history is read: this is the one part of the section the
    // user decided.
    session._surfaceSet.closed = stored.surfaceClosed === true;
    // The folder's surface record when there is one, else the transcript rebuild in loadHistory.
    this.loadHistory(
      stored.messages,
      SurfaceSet.fromRecord(stored.surfaces),
    );
    session.chatId = stored.id || session.chatId;
    // …and the workspace folder follows the id the manifest names, not the
    // fresh one the table was built with.
    if (!session._scheduled) {
      session.tools.setWorkspace(ChatStore.workspaceDir(session.chatId));
    }
    session.created = Number(stored.created) || Date.now();
    session.lastUsed = Number(stored.lastUsed) || session.created;
    // The conversation's model, if its row is still there; a removed one
    // leaves the chat on the configured default, not an unnameable id.
    const saved = LLMModel.byId(
      (session.config.llm || {}).models,
      stored.model,
    );
    if (saved) {
      session.model = saved.id;
    }
    session.tools.gate.setChatDecisions(stored.permissions);
    // The stored capture as a row naming the file: pixels on disk, not in
    // memory; the region tool reads it from there.
    session._original = stored.original || null;
    // …and the token counts the endpoints reported for this chat, so reopening
    // it does not start the popover's reported row at zero.
    session._count.usage = ContextCount.normalise(stored.usage);
    session._storedCount = session._messages.length;
    session._dirty = !stored.fromDisk || stored.id !== session.chatId;
  }
}
