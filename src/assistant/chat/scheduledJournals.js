/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The scheduled questions' journals: the clock's log per task id, re-made from the config.

import { LLMModel } from "../../interface.js";
import { I18n } from "../i18n.js";
import { AmbientTask, AmbientTimer } from "./ambient.js";

const LOG_PREFIX = "dot-window:";

export class ScheduledJournals {
  // The manager: the chats it owns, the chat it creates, the widgets the
  // journals move.
  constructor(manager) {
    this.manager = manager;
    // The scheduled journals by task id, and the clock that asks them, the timer owns no
    // chat and no model: it asks, the chat machinery answers.
    this._chats = new Map();
    this._ambient = new AmbientTimer({
      streamActive: () => this.manager.streamActive,
      // The user is in the assistant, a round asked then competes with their turn for the
      // model and lands over the window they are reading.
      onScreen: () => this.manager._window.visible,
      // The quiet span is read at the tick: a clock armed at noon has to know
      // that it is quiet hours at 22:30 (chat/ambient.js).
      quiet: () => AmbientTask.quiet(this.manager._window.config.ambient),
      onFire: (task) => this.post(task),
    });
  }

  // The journals the clock writes into, in task order, the header's disc and
  // the open act read this; the sidebar lists no row for them.
  get chats() {
    return Array.from(this._chats.values());
  }

  chatFor(taskId) {
    return this._chats.get(String(taskId)) || null;
  }

  // The clock's own reading, asked by the window's button tooltip.
  get tasks() {
    return AmbientTask.parse(this.manager._window.config.ambient);
  }

  // The cadence in minutes, read off the raw row: an unrunnable row still has a number to show.
  interval(taskId) {
    let rows;
    try {
      rows = JSON.parse((this.manager._window.config.ambient || {}).tasks || "[]");
    } catch (e) {
      console.warn(LOG_PREFIX, `'ambient-tasks' is not JSON: ${e.message}`);
      return 0;
    }
    const row = Array.isArray(rows)
      ? rows.find((item) => item && String(item.id) === String(taskId))
      : null;
    const minutes = row ? Math.round(Number(row.interval)) : 0;
    return Number.isFinite(minutes) ? minutes : 0;
  }

  // The chat one scheduled question writes into, the manifest's `scheduled` field links the
  // two, so the store gains no second layout (chat/store/store.js).
  create(taskId, title = "") {
    const chat = this.manager.createChat(String(taskId));
    chat.title = title || I18n._("Scheduled");
    this._chats.set(String(taskId), chat);
    return chat;
  }

  // The clocks and their journals, re-made from the config: an
  // added question gets its chat at once, a removed one stops, a deleted journal is remade.
  sync() {
    const ambient = this.manager._window.config.ambient || {};
    const tasks = AmbientTask.parse(ambient);
    let changed = false;
    for (const task of tasks) {
      let chat = this._chats.get(task.id);
      if (!chat) {
        chat = this.create(task.id, task.title);
        this.manager.chats.push(chat);
        changed = true;
      }
      // The row's model, if it names one that still exists; anything else leaves
      // the chat on the configured default rather than an unnameable id.
      const model = LLMModel.byId(
        (this.manager._window.config.llm || {}).models,
        task.model,
      );
      if (model && chat.model !== model.id) {
        chat.model = model.id;
      }
    }
    for (const [id, chat] of Array.from(this._chats)) {
      if (tasks.some((task) => task.id === id)) {
        continue;
      }
      // Off stops the clock and keeps the record, a pause that hid it would open a fresh
      // journal on the way back.
      if (ambient.enabled !== true) {
        continue;
      }
      // An emptied question is a pause, not an answer, only a removed row loses its journal.
      if (AmbientTask.listedIds(ambient).includes(id)) {
        continue;
      }
      // The chat leaves the window; its folder stays, so the journal is still
      // there if the question comes back.
      this._chats.delete(id);
      chat.destroy();
      const at = this.manager.chats.indexOf(chat);
      if (at >= 0) {
        this.manager.chats.splice(at, 1);
      }
      changed = true;
    }
    this._ambient.configure({
      tasks: tasks,
      enabled: ambient.enabled === true,
    });
    // The way in follows the clock and changes even when no journal did: off
    // keeps the record and takes the header's button away.
    this.manager._header.setScheduledChat(this.tasks.length > 0);
    if (changed) {
      this.manager.rebuildRows();
      // Losing a journal can leave the set holding nothing the user can type in.
      this.manager.ensureUserChat();
      if (!this.manager.chats.includes(this.manager.current)) {
        this.manager.switchChat(this.manager.windowChat());
      }
      // Both reports go out again, the panel icon and the strip follow the chat set, not
      // the one the switch moved.
      this.manager._window.announceState();
    }
  }

  // Config row and clock task retime together; the window reports the number so the
  // stored copy follows (service.js). False when no row to retime.
  retime(taskId, minutes) {
    const id = String(taskId || "");
    let rows;
    try {
      rows = JSON.parse((this.manager._window.config.ambient || {}).tasks || "[]");
    } catch (e) {
      console.warn(LOG_PREFIX, `'ambient-tasks' is not JSON: ${e.message}`);
      return false;
    }
    if (!Array.isArray(rows)) {
      return false;
    }
    const row = rows.find((item) => item && String(item.id) === id);
    if (!row) {
      console.warn(LOG_PREFIX, `no scheduled row '${id}' to retime`);
      return false;
    }
    row.interval = Math.round(Number(minutes));
    this.manager._window.config.ambient.tasks = JSON.stringify(rows);
    // The clock moves even when the family is off, the row it reads at the
    // next configure carries the number (chat/ambient.js).
    this._ambient.setInterval(id, row.interval);
    return true;
  }

  // The ask: an ordinary `user` message the ordinary machinery answers, the same table,
  // gate and store; the settled promise is what the clock reschedules from (chat/ambient.js).
  async post(task) {
    if (!this.manager.started) {
      this.manager.startChats();
    }
    let chat = this._chats.get(task.id);
    if (!chat) {
      chat = this.create(task.id, task.title);
      this.manager.chats.push(chat);
      this.manager.rebuildRows();
    }
    if (chat.active) {
      // A round of this question is still running: it is not stacked on top of
      // itself, and the message is not queued behind it either.
      console.warn(
        LOG_PREFIX,
        `scheduled question '${task.id}' skipped, its journal is still answering`,
      );
      return;
    }
    // The journal is a log, not a transcript, old rounds go before the ask, so the round
    // reads the window the user chose.
    this.#trim(chat, task);
    return chat.send(task.question);
  }

  // Retention, applied where the journal is written, the save is this act's own: a drop
  // that never reaches the folder is read back as the conversation on the next load.
  #trim(chat, task) {
    const dropped = chat.dropOldRounds(
      AmbientTask.keep(this.manager._window.config.ambient),
    );
    if (!dropped) {
      return;
    }
    chat.save();
    console.info(
      LOG_PREFIX,
      `scheduled journal '${task.id}': dropped ${dropped} older message(s)`,
    );
    // The stream holds widgets over the history, so the one journal the user
    // might be looking at is redrawn; the others have no widgets to correct.
    if (this.manager._window.current === chat) {
      this.manager._window.rebuildStream(chat);
    }
  }

  // Teardown: the clocks read the chats and the window they were built with.
  stop() {
    this._ambient.stop();
  }

  // The header's button: open the journal, the first one, the sidebar rows being the way
  // between several. Never by index: the journal is not in the index space.
  open() {
    const chat = this.chats[0];
    if (!chat) {
      return false;
    }
    this.manager.switchChat(chat);
    return true;
  }

  // Empty the journal from its first message, the clock's log is the user's to
  // clear; the chat stays pinned and the next ask appends into it.
  clear(chat = this.manager.current) {
    if (!chat || !chat.scheduled || chat.active) {
      return -1;
    }
    const gone = chat.messages.length;
    chat.reset();
    // The store keeps the journal's manifest, its permission answers, while the
    // chunks go; the pin keeps the chat (store/store.js).
    chat.save();
    this.manager._window.rebuildStream(chat);
    this.manager._window.updateTitle();
    this.manager._window.refreshHeader();
    return gone;
  }

  // The map drops a closed journal's pin; the clock's next ask recreates it.
  remove(taskId) {
    this._chats.delete(String(taskId));
  }
}
