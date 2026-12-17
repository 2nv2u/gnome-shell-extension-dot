/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The window's chat lifecycle: creating and restoring the ChatSessions, the signal wiring
// into the widgets, switching, splitting and closing, the window is the entry point.

import { Attachment } from "../../interface.js";
import { I18n } from "../i18n.js";
import { AmbientTask, SCHEDULED_BLOCKED } from "./ambient.js";
import { ChatSession, ChatSignal } from "./chat.js";
import { ChatStore } from "./store/store.js";
import { ScheduledJournals } from "./scheduledJournals.js";
import { ToolTable } from "../tool/tool.js";
import { ToolImage } from "../tool/image.js";
import { TTSEngine } from "../tts.js";

const LOG_PREFIX = "dot-window:";

// What a chat is called before the preflight names it; the msgid is read at use, not at import.
export const NEW_CHAT_TITLE = "New chat";

export class ChatManager {
  // { window, list, stream, header, composer }, the widgets the chat signals
  // drive; the window carries the placement, title, model and header refresh.
  constructor({ window, list, stream, header, composer }) {
    this._window = window;
    this._list = list;
    this._stream = stream;
    this._header = header;
    this._composer = composer;
    this.chats = window.chats;
    this.current = null;
    this._started = false;
    this._tts = null;
    // The scheduled journals and their clock, their own file: the manager
    // holds one, delegates its verbs, the clock's ask lands there.
    this.journals = new ScheduledJournals(this);
    // A menu prompt arrives as two calls: the instruction is kept as a prefix, not dropped
    // into the entry, `send()` clears the entry.
    this._promptPrefix = null;
  }

  get tts() {
    return this._tts;
  }

  // Any chat is answering. The window's `busy` report and the idle clock read
  // this: a round running in a chat that is not on screen is still work.
  get streamActive() {
    return this.chats.some((chat) => chat.active);
  }

  // The chat in front is answering, acts read this: one chat's turn freezes no other, and
  // refusals are about the chat the act names.
  get chatActive() {
    return Boolean(this.current) && this.current.active;
  }

  // The journals the clock writes into, in task order, the header's disc and
  // the open act read this; the sidebar lists no row for them.
  get scheduledChats() {
    return this.journals.chats;
  }

  scheduledChat(taskId) {
    return this.journals.chatFor(taskId);
  }

  // The clock's own reading, asked by the window's button tooltip.
  get scheduledTasks() {
    return this.journals.tasks;
  }

  // The cadence in minutes, read off the raw row: an unrunnable row still has a number to show.
  scheduledInterval(taskId) {
    return this.journals.interval(taskId);
  }

  // Whether the chats have been created yet (service mode waits for the
  // extension's config, application.js falls back after a timeout).
  get started() {
    return this._started;
  }

  // A prompt is mid-flight: its instruction has arrived, its content has not, whoever shows
  // the window must not reset the conversation under it.
  get promptPending() {
    return this._promptPrefix !== null;
  }

  // In service mode the chats are created once the extension's config has arrived, the
  // first chat must be built on the user's engines; the timeout keeps the window usable.
  startChats() {
    if (this._started) {
      return;
    }
    this._started = true;
    this._tts = new TTSEngine(
      this._window.engine,
      this._window.config.tts || {},
    );
    // A journal of a question no longer on the list is not restored, the task is gone, and
    // the folder stays on disk; off keeps the record (§10).
    const enabled = (this._window.config.ambient || {}).enabled === true;
    // Listed, not parseable: a question whose field was emptied is paused, and a
    // paused journal is still the record of what was already said.
    const listed = new Set(AmbientTask.listedIds(this._window.config.ambient));
    const rows = ChatStore.load().filter(
      (row) => !row.scheduled || !enabled || listed.has(row.scheduled),
    );
    for (const row of rows) {
      const chat = row.scheduled
        ? this.journals.create(row.scheduled)
        : this.createChat();
      // title/history/id/lastUsed and the dirty flag go in together: a chat off disk is
      // already what its file holds, so quitting later does not rewrite it.
      chat.restore(row);
      this.chats.push(chat);
    }
    // A chat set of only journals is a window with a dead pane, no field to type in, so a
    // conversation of the user's is never optional.
    this.ensureUserChat();
    // The clock's half cannot cost the chat half its start: a journal or clock that fails
    // to build must not eat the forced report below.
    try {
      this.syncScheduled();
    } catch (e) {
      console.error(
        LOG_PREFIX,
        `the scheduled questions could not start, ${e.message}`,
      );
    }
    this.rebuildRows();
    // The window opens on the newest conversation of the user's, whatever the
    // journals sitting beside it are.
    this.switchChat(this.windowChat());
    // Force both reports, the extension's cache predates this process.
    this._window.announceState(true);
    console.info(LOG_PREFIX, `${this.chats.length} chat(s) restored`);
  }

  // The conversations the user owns, in the store's order, journals are not in it: no
  // sidebar row, the header's disc is their only way in.
  windowChats() {
    return this.chats.filter((chat) => !chat.scheduled);
  }

  // The window's chat: the last the user owns, unless `preferred` is one too and still held.
  windowChat(preferred = null) {
    if (preferred && !preferred.scheduled && this.chats.includes(preferred)) {
      return preferred;
    }
    const owned = this.windowChats();
    return owned[owned.length - 1] || null;
  }

  // The list space the chat tools share: conversations, then journals, numbered,
  // so `chat_list`'s index is `chat_switch`'s and `chat_read`'s.
  toolChats() {
    return this.windowChats().concat(this.scheduledChats);
  }

  // The one index entry point, read without moving: refusing an index outside
  // the list keeps a wrong number from doing anything at all.
  toolChat(index) {
    return this.toolChats()[Number(index)] || null;
  }

  switchChatIndex(index) {
    const chat = this.toolChat(index);
    if (!chat) {
      return false;
    }
    this.switchChat(chat);
    return true;
  }

  // The one conversation a chat set must always hold: journals alone leave nothing to type in.
  ensureUserChat() {
    if (this.chats.some((chat) => !chat.scheduled)) {
      return false;
    }
    this.chats.push(this.createChat());
    return true;
  }

  createChat(scheduled = "") {
    // The id first, because the tool table is built with it: the
    // `workspace` family and the region tool are chat-scoped.
    const chatId = ChatStore.newChatId();
    const chat = new ChatSession({
      application: this._window.application,
      tools: new ToolTable({
        window: this._window,
        mcp: this._window.mcp,
        config: this._window.toolConfig(),
        workspace: ChatStore.workspaceDir(chatId),
        // A scheduled journal reads: no `workspace` family, no chat-control rows, those
        // are the user's acts, and absent rather than `deny`.
        blocked: scheduled ? SCHEDULED_BLOCKED : [],
      }),
      tts: this._tts,
      llm: this._window.application.llm(),
      config: this._window.config,
      chatId: chatId,
      scheduled: scheduled,
    });
    chat.connect(ChatSignal.MESSAGE_CREATED, (session, message) => {
      // A message in or out is the session being used, restoring does not emit this, so
      // startup keeps the idle start; scheduled rounds are exempt.
      if (!session.scheduled) {
        this._window.activity();
      }
      // Using a chat moves it to the top of the sidebar: the list's sort func
      // reads chat.lastUsed, which chat.js stamps when a message goes in.
      this._list.invalidateSort();
      if (session === this.current) {
        this._stream.addBubble(message, session.active);
        // The first message "uses" a fresh chat: the plus comes back, the row gains its dots.
        if (this._list.hasEmptyChat && !session.isEmpty) {
          this.rebuildRows();
        }
        // The first message of a chat is what moves the composer from the
        // centered landing spot down to the bottom.
        this._window.updateComposerPlacement();
      }
    });
    chat.connect(ChatSignal.MESSAGE_UPDATED, (session, message) => {
      if (session === this.current) {
        this._stream.updateBubble(message);
      }
    });
    chat.connect(ChatSignal.TOOL_CALL, (session, event) => {
      if (session === this.current) {
        this._stream.addChip(event);
      }
    });
    chat.connect(ChatSignal.TOOL_RESULT, (session, event) => {
      if (session === this.current) {
        this._stream.finishChip(event);
      }
    });
    chat.connect(ChatSignal.TITLE, () => {
      this.rebuildRows();
      // The generated title belongs in the header as soon as it exists.
      if (chat === this.current) {
        this._window.updateTitle();
      }
    });
    chat.connect(ChatSignal.SURFACE, (session, surface) => {
      // The band belongs to the chat that drew it, only the one on screen decides what is drawn.
      if (session === this.current) {
        this._window.showSection(surface);
      }
    });
    chat.connect(ChatSignal.CHANGED, () => {
      // Both ends of a turn: the answer that landed is a use, and what re-arms the idle clock
      // when the timeout expired mid-turn; a scheduled chat does not touch the clock.
      if (!chat.scheduled) {
        this._window.activity();
      }
      this._window.refreshHeader();
      // A turn ending is a use as well, and it stamps lastUsed without
      // creating a message, the answer that just landed belongs at the top.
      this._list.invalidateSort();
    });
    return chat;
  }

  // -- the scheduled journals --

  // The verbs the window and the clock drive, the journals' own file holds
  // them: sync, retime, the ask, teardown, the open act.
  syncScheduled() {
    this.journals.sync();
  }

  setScheduledInterval(taskId, minutes) {
    return this.journals.retime(taskId, minutes);
  }

  postScheduled(task) {
    return this.journals.post(task);
  }

  stopScheduled() {
    this.journals.stop();
  }

  openScheduled() {
    return this.journals.open();
  }

  // A shell entry point can ask before the chats exist, start them here, the way `send()`
  // does; a turn running elsewhere is no reason to refuse.
  newChat() {
    if (!this._started) {
      this.startChats();
    }
    // A menu prompt whose content never arrived (a screenshot that failed)
    // must not leak its instruction into the conversation this opens.
    this._promptPrefix = null;
    // The empty chat in front IS the new chat, no second empty row stacks up (the header's
    // plus greys out on this same fact); a journal never counts, being a log not typed in.
    if (this.current && this.current.isEmpty && !this.current.scheduled) {
      return;
    }
    const chat = this.createChat();
    this.chats.push(chat);
    this.rebuildRows();
    this.switchChat(chat);
  }

  // Duplicate a conversation and open the copy, refused while **that** chat answers: the
  // copy would be a history the original is still writing; another chat answering is not.
  splitChat(chat = this.current) {
    if (!chat || chat.active || chat.isEmpty) {
      return;
    }
    const copy = this.createChat();
    copy.loadHistory(chat.historyJson());
    copy.title = chat.title;
    this.chats.push(copy);
    this.rebuildRows();
    this.switchChat(copy);
  }

  // Erase a question and everything after it; answers the kept length, or -1 for a refusal.
  deleteFrom(chat = this.current, message = null) {
    if (!chat || chat.active || !message) {
      return -1;
    }
    const kept = chat.truncateBefore(message);
    if (kept < 0) {
      return -1;
    }
    // The chunks on disk hold more than the chat does now; save() sees that and
    // rewrites the stream instead of appending to what was just erased.
    chat.save();
    this._window.rebuildStream(chat);
    this._window.updateTitle();
    this._window.refreshHeader();
    return kept;
  }

  // Rewind to a question and ask it again, the same cut as deleteFrom, then the
  // question's own words go back in, the capture riding with them if it had one.
  reaskFrom(chat = this.current, message = null) {
    if (!chat || chat.active || !message) {
      return -1;
    }
    const kept = chat.truncateBefore(message);
    if (kept < 0) {
      return -1;
    }
    chat.save();
    this._window.rebuildStream(chat);
    this._window.updateTitle();
    this._window.refreshHeader();
    // A question with nothing to ask would cut and then drop the send; the guard refuses instead.
    if (message.content || (message.images && message.images.length)) {
      chat.send(message.content, message.images);
    }
    return kept;
  }

  // Empty the journal from its first message, the clock's log is the user's to
  // clear; the chat stays pinned and the next ask appends into it.
  clearScheduled(chat = this.current) {
    return this.journals.clear(chat);
  }

  // Put one conversation in front, every switch comes through here so the field, rows and
  // stream cannot disagree; a turn running elsewhere is no refusal.
  switchChat(chat) {
    if (!chat) {
      return;
    }
    this.current = chat;
    // An unused chat only exists while you are looking at it, switching away drops it.
    let dropped = false;
    for (let i = this.chats.length - 1; i >= 0; i -= 1) {
      // A journal of a scheduled question is never an "unused chat": it is a pin,
      // and an empty one just means the question has not been asked yet.
      if (
        this.chats[i] !== chat &&
        !this.chats[i].scheduled &&
        this.chats[i].isEmpty
      ) {
        this.chats[i].destroy();
        this.chats.splice(i, 1);
        dropped = true;
      }
    }
    if (dropped) {
      this.rebuildRows();
    }
    this._list.selectChat(chat);
    // The chat in front decides whether the field is in the pane at all: the
    // journal of a scheduled question has none (window/composer/composer.js).
    this._composer.setReadonly(Boolean(chat.scheduled));
    this._window.rebuildStream(chat);
    // The section is the chat's, so it moves with the chat: what this draws is
    // what the chat holds, restored or closed as the case may be.
    this._window.showSection(chat.surface);
    this._window.updateTitle();
    this._window.updateModelName();
    this._window.refreshHeader();
  }

  // Drop one chat (the sidebar's "Delete", not "Close"): refused
  // while **that** chat answers, its folder and store row being what the turn writes.
  closeChat(chat = this.current) {
    if (!chat || chat.active) {
      return false;
    }
    const index = this.chats.indexOf(chat);
    if (index < 0) {
      return false;
    }
    // The neighbour is chosen before the removal, among the chats the user owns,
    // never a journal, never the closed chat itself, whose view the window lets go of.
    const owned = this.windowChats();
    const at = owned.indexOf(chat);
    const neighbour = at < 0 ? null : owned[at + 1] || owned[at - 1] || null;
    // No save on the way out: the file this chat's id names is the next line's
    // business, and a save would only be deleted a moment later.
    chat.destroy(false);
    ChatStore.remove(chat.chatId);
    if (chat.scheduled) {
      // The clock's next ask recreates it, deleting the journal is the user's answer to
      // the question, not a way to switch the feature off.
      this.journals.remove(chat.scheduled);
    }
    this.chats.splice(index, 1);
    this.ensureUserChat();
    this.rebuildRows();
    this.switchChat(this.windowChat(neighbour));
    return true;
  }

  // What `assistant::chat_list` answers: the whole index space (`toolChats()`), journals
  // included and marked `scheduled`, the read-only panes `chat_switch` may open.
  chatList() {
    return this.toolChats().map((chat, index) => {
      const row = {
        index: index,
        title: chat.title || I18n._(NEW_CHAT_TITLE),
        active: chat === this.current,
      };
      if (chat.scheduled) {
        // The journal says what it is: the clock's log, open to read, with no
        // field to answer it from.
        row.scheduled = chat.scheduled;
      }
      return row;
    });
  }

  // A menu prompt from the extension: the instruction half is kept as a prefix, the content
  // half submits the pair.
  ask(input, type, execute, scale = 1) {
    this._window.present();
    // A prompt lands in a conversation of its own, the half with no instruction waiting
    // opens the landing page first (the full rule:).
    if (!this._promptPrefix) {
      this._window.setPristine();
    }
    if (Attachment.isImage(type)) {
      // A capture is always the content half, the picture rides above the instruction, no colon.
      const prefix = (this._promptPrefix || "").trim();
      this._promptPrefix = null;
      this.send(prefix, [ToolImage.fromBytes(input, type, scale)]);
      return;
    }
    const text = Attachment.text(input).trim();
    if (!execute) {
      // The instruction half, kept until the content arrives, the extension sends the setting
      // verbatim, and the join is made here where both halves are known.
      this._promptPrefix = text;
      return;
    }
    // The colon separates an instruction from the words it is about; a prompt already
    // ending in one is not given a second, and an empty half leaves the other alone.
    const prefix = this._promptPrefix || "";
    this._promptPrefix = null;
    const colon = prefix && text && !/[:：]$/.test(prefix) ? ":" : "";
    this.send(`${prefix}${colon} ${text}`.trim());
  }

  // `images`: optional captures riding with the text, in memory only.
  send(text, images = null) {
    const trimmed = (text || "").trim();
    if (!trimmed && !(images && images.length)) {
      return;
    }
    this._composer.setText("");
    if (!this.current) {
      this.startChats();
    }
    this.current.send(trimmed, images);
  }

  rebuildRows() {
    this._list.rebuild(this.current, this._header.searchText());
    // The header's button asks the clock, not the journals: a paused question keeps its
    // record in the chat set but no way in, so the disc follows the clock's rows.
    this._header.setScheduledChat(this.scheduledTasks.length > 0);
  }

  chatName(chat = null) {
    return chat ? chat.title || I18n._(NEW_CHAT_TITLE) : "";
  }
}
