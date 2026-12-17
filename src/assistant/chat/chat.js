/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// One chat: history, capture tiers, title, the store's form; every piece is its own file.

import Gio from "gi://Gio";

import * as Utils from "../../extension/utils.js";
import { LLMModel } from "../../interface.js";
import { ChatStore } from "./store/store.js";
import { ChatCut } from "./cut.js";
import { ChatTurn } from "./turn.js";
import { ChatRestore } from "./restore.js";
import { ChatPrompt } from "./prompt.js";
import { ToolImage } from "../tool/image.js";
import { ChatSignal, ChatMessage } from "./message.js";
import { SurfaceSet } from "./surfaces.js";
import { ContextCount } from "./context.js";

// The record and the signal vocabulary are this module's face too, the chat
// re-exports them so the window and the manager keep one import path.
export { ChatSignal, ChatMessage };

const LOG_PREFIX = "dot-chat:";

// Prefix of a tool-captured image: the model must read the picture as the
// tool's answer, not the user's words.
const IMAGE_NOTE = "The image the tool call above captured is attached here.";

export class ChatSession extends Utils.Emitter {
  constructor({
    application,
    tools,
    tts,
    llm,
    config,
    chatId,
    model = "",
    title = "",
    scheduled = "",
  }) {
    super();
    this.application = application;
    this.tools = tools;
    this._tts = tts;
    this.llm = llm;
    this.config = config || {};
    this.chatId = chatId;
    this.title = title;
    // Which scheduled question this chat journals, or "" for one the user owns, the
    // manifest's field is the only thing that makes a chat special.
    this._scheduled = scheduled || "";
    // UUIDv4 ids carry no ordering: `created` orders the store's list, `lastUsed`
    // the sidebar. A stored chat overwrites both.
    this.created = Date.now();
    this.lastUsed = Date.now();
    // Messages the chat's chunks already hold, where the next save starts.
    // Off disk it is known; a fresh chat and a split's copy start at 0.
    this._storedCount = 0;
    // One bubble on screen, several history entries, the cut-back act links by the
    // segment id rather than object identity (`clearPoint`).
    this._segment = 0;
    this._turnSegment = 0;
    // The picture `gnome::screenshot_region` cuts a section out of, the
    // history's copy is only a visual reference. See the `original` getter.
    this._original = null;
    // The token count lives in its own object (context.js), read through the delegates below.
    this._count = new ContextCount(this);
    // The `llm-models` row this chat answers with, named `models`, not `llm`: a
    // `const` over the `llm` formal is a SyntaxError.
    const models = (this.config.llm || {}).models;
    this.model = model || LLMModel.defaultId(models);
    this.systemPrompt = ChatPrompt.systemPrompt(this.config);
    // Whether the chat differs from the store. Off disk it starts clean, so
    // the quit's save loop rewrites only the ones that changed.
    this._dirty = false;
    this._messages = [];
    // The band's surfaces live in their own object (surfaces.js), read via the delegates below.
    this._surfaceSet = new SurfaceSet(this);
    this._active = false;
    this._cancelled = false;
    this._cancellable = null;
    this._queued = [];
    // The permission modal belongs to this chat's turn: cancelling the turn
    // dismisses it, the tool table cannot know that.
    this.tools.gate.setCancelCheck(() => this._cancelled);
    // …and the table's window onto this chat's captures. The table is built
    // before the session, so it holds this session, read through the getter.
    this.tools.media = this;
    // The turn's machinery lives in its own file (turn.js), over this
    // session's state.
    this._turn = new ChatTurn(this);
    // …and so does the reconstruction from a stored row (restore.js).
    this._restore = new ChatRestore(this);
  }

  get active() {
    return this._active;
  }

  get messages() {
    return this._messages;
  }

  get isEmpty() {
    return this._messages.length === 0;
  }

  // -- the band's surfaces (surfaces.js): the set holds the state, the session delegates --

  get surfaces() {
    return this._surfaceSet.rows();
  }

  get popouts() {
    return this._surfaceSet.popouts();
  }

  get surface() {
    return this._surfaceSet.current();
  }

  get activeSurface() {
    return this._surfaceSet.active();
  }

  get activeId() {
    const active = this.activeSurface;
    return active ? active.id : "";
  }

  get surfaceClosed() {
    return this._surfaceSet.closed;
  }

  get hasSurface() {
    return this._surfaceSet.hasTabs();
  }

  get storedSurfaces() {
    return this._surfaceSet.entries;
  }

  showSurface(surface) {
    return this._surfaceSet.show(surface);
  }

  updateSurface(id, surface) {
    return this._surfaceSet.update(id, surface);
  }

  removeSurface(id) {
    return this._surfaceSet.remove(id);
  }

  activateSurface(id) {
    return this._surfaceSet.activate(id);
  }

  windowSurface(id) {
    return this._surfaceSet.window(id);
  }

  unwindowSurface(id) {
    return this._surfaceSet.unwindow(id);
  }

  closeSurface() {
    return this._surfaceSet.close();
  }

  openSurface() {
    return this._surfaceSet.open();
  }

  _restoreSurface(stored = null) {
    return this._surfaceSet.restore(stored);
  }

  // The local act runs on the band's set (surfaces.js): the tool through the
  // table, the result lands in the surface's model, no turn.
  runLocalAction(surfaceId, local) {
    return this._surfaceSet.runLocalAction(surfaceId, local);
  }

  // A frozen record: the drawing call stays in history, the visual rides its own entry, so a
  // cut past the turn drops it, stored, unlike the band's surface.
  addVisual(surface, caption = "") {
    const message = new ChatMessage("assistant", caption || "");
    message.kind = "visual";
    message.surface = surface || null;
    this._record(message);
    console.info(
      LOG_PREFIX,
      `chat ${this.chatId} records a visual: ${
        surface ? surface.components.size : 0
      } component(s), caption ${caption ? "yes" : "no"}`,
    );
    this.emit(ChatSignal.MESSAGE_CREATED, message);
    return message;
  }

  // The scheduled question this chat journals, or "", truthy for a chat the
  // timer writes into and the user reads but does not type in.
  get scheduled() {
    return this._scheduled;
  }

  // Whether this chat has something the store does not already have.
  get dirty() {
    return this._dirty;
  }

  // The chunk offset the next save writes from, see the constructor field.
  get storedCount() {
    return this._storedCount;
  }

  set storedCount(count) {
    this._storedCount = Math.max(0, Number(count) || 0);
  }

  // The newest full capture; `data` is null once flushed to `media/screenshot.jpg`, so
  // a reopened chat has just a file, `screenshot_region` reads either.
  get original() {
    return this._original;
  }

  set original(row) {
    this._original = row || null;
  }

  // -- the token count (context.js): the count holds the state, the session delegates --

  get usage() {
    return this._count.usage;
  }

  contextEstimate() {
    return this._count.estimate();
  }

  measureContext() {
    return this._count.measure();
  }

  _noteUsage(usage) {
    return this._count.note(usage);
  }

  // The chat's own folder: manifest, conversation, media, workspace.
  get dir() {
    return ChatStore.dirFor(this.chatId);
  }

  // -- chatting --

  // The chat was used, the sidebar orders by this; a scheduled chat keeps its start
  // date, since a clock-run round must not reorder the user's.
  touch() {
    if (!this._scheduled) {
      this.lastUsed = Date.now();
    }
    this._dirty = true;
  }

  // History goes through here, so the dirty flag cannot miss a message; every entry
  // carries the turn's segment id, which is what the question's acts match on.
  _record(message) {
    message.segment = this._turnSegment;
    this._messages.push(message);
    this._dirty = true;
    return message;
  }

  // Pixels and their copy in one place, never pixels the stream cannot draw or a copy
  // the model sees twice, and records the **original**.
  attach(message, images) {
    if (!images || !images.length) {
      return;
    }
    message.images = images;
    message.thumb = ToolImage.thumbnail(images[0]);
    this._setOriginal(images);
  }

  // One picture per chat, not per capture: the history's copies say what each
  // capture was; the screen as it is now is what stays full size.
  _setOriginal(images) {
    const shot = images && images.length ? images[0] : null;
    if (!shot || !shot.data) {
      return;
    }
    this._original = {
      data: shot.data,
      file: null,
      mime: shot.mime || "image/png",
      width: shot.width || 0,
      height: shot.height || 0,
    };
  }

  // The turn's machinery is its own file (turn.js): the session holds the
  // state the loop runs over and answers for the two acts that start one.
  send(text, images = null) {
    return this._turn.send(text, images);
  }

  act(action) {
    return this._turn.act(action);
  }

  // A property, not a field: `contract.js` re-assigns the configured prompt on
  // every `initialize`, and a plain field would lose the scheduled half there.
  get systemPrompt() {
    return this._scheduled
      ? ChatPrompt.scheduledSystemPrompt(this._systemPrompt)
      : this._systemPrompt;
  }

  set systemPrompt(text) {
    this._systemPrompt = text || "";
  }

  // The messages the model is asked with: a capture rides as an image_url part, the
  // user's own on its message, a tool's on the following user message.
  _payload() {
    const messages = [{ role: "system", content: this.systemPrompt }];
    for (const message of this._messages) {
      // A visual is a frozen record for the stream, not words for the model, the
      // call that drew it is already in the history with its result.
      if (message.kind === "visual") {
        continue;
      }
      const record = message.json();
      const images = record.images;
      delete record.images;
      if (images && images.length && message.role === "user") {
        // The user's own capture: text and picture together, one turn.
        record.content = ChatPrompt.contentParts(record.content, images);
        messages.push(record);
        continue;
      }
      messages.push(record);
      if (images && images.length) {
        messages.push({
          role: "user",
          content: ChatPrompt.contentParts(IMAGE_NOTE, images),
        });
      }
    }
    return messages;
  }

  _createMessage(role, content = "", kind = "") {
    const message = new ChatMessage(role, content);
    message.kind = kind;
    // The turn's display bubble: the same segment id as the recorded entries it stands
    // for, so the window can find the history behind the bubble the user clicked.
    message.segment = this._turnSegment;
    this.emit(ChatSignal.MESSAGE_CREATED, message);
    return message;
  }

  cancel() {
    this._cancelled = true;
    if (this._cancellable) {
      this._cancellable.cancel();
    }
    this._tts.stopPlayback();
  }

  reset() {
    this._messages = [];
    this._queued = [];
    // The conversation is gone: an emptied user chat is removed, a journal keeps its manifest.
    this._storedCount = 0;
    this._original = null;
    // What it cost goes with it: old totals would report rounds nobody asked for.
    this._count.reset();
    this._segment = 0;
    this._turnSegment = 0;
    this._dirty = true;
    // The section goes with the conversation that drew it, a wholesale history change
    // always comes through here, and an empty history has none to rebuild.
    this._restoreSurface();
  }

  // -- cutting the conversation back (cut.js): the cut is pure over the
  // history, the session applies it --

  clearPoint(message) {
    return ChatCut.clearPoint(this._messages, message);
  }

  segmentStart(message) {
    return ChatCut.segmentStart(this._messages, message);
  }

  drawnCount(from = 0) {
    return ChatCut.drawnCount(this._messages, from);
  }

  // Erase the question's segment and everything after it, the count the
  // confirm reads is what is left standing.
  truncateBefore(message) {
    const cut = ChatCut.truncateBefore(this._messages, message);
    if (!cut) {
      return -1;
    }
    // The reported totals stay, those tokens were spent; the popover's estimate follows
    // the shorter history, because it counts `_payload()`.
    this._messages = cut.messages;
    this._dirty = true;
    // The section goes with the call that drew it: the surface is read back from
    // what is left standing, so a cut past that call has nothing to rebuild.
    this._restoreSurface();
    return cut.messages.length;
  }

  // The journal's retention: the dropped count, zero when nothing goes.
  dropOldRounds(keep) {
    const cut = ChatCut.dropOldRounds(this._messages, keep);
    if (!cut) {
      return 0;
    }
    this._messages = cut.messages;
    this._dirty = true;
    return cut.dropped;
  }

  // -- naming --

  // The preflight runs once per chat: the first delta calls it, else the turn's end.
  _nameOnce() {
    return this._turn.nameOnce();
  }

  setChatTitle(title) {
    this.title = title;
    this._dirty = true;
    console.info(LOG_PREFIX, `chat ${this.chatId} titled: ${title}`);
    this.emit(ChatSignal.TITLE, title);
    this.save();
  }

  // -- persistence and forking --

  // The history as the store writes it and a split copies it: no captured pixels, the
  // tool's text says what each capture was, and the store turns the copy into a file name.
  historyJson() {
    return this._messages.map((message) => message.stored());
  }

  // The "for this chat" answers, as the plain row the manifest holds, reopening puts
  // them back, so a tool allowed for this chat does not ask again.
  chatPermissions() {
    return this.tools.gate.chatDecisions();
  }

  // The way back from a "for this chat" answer, the gate's map emptied and the manifest
  // copy with it; the names return because the report is the press's own.
  resetChatPermissions() {
    const names = this.tools.gate.resetChat();
    this._dirty = true;
    return names;
  }

  // One verdict set in the status popover's row: the gate's map and the manifest
  // copy together, `ask` clearing it, so what the row shows is what reopens
  setChatPermission(name, verdict) {
    this.tools.gate.setChatDecision(name, verdict);
    this._dirty = true;
  }

  // The chat's reconstruction is its own file (restore.js): the stored row
  // applied, and a history loaded wholesale the way a split's copy starts.
  loadHistory(entries, storedSurfaces = null) {
    return this._restore.loadHistory(entries, storedSurfaces);
  }

  restore(stored) {
    this._restore.restore(stored);
  }

  // Writes only when something changed; returns whether it wrote. This is
  // what keeps the quit's save-every-chat loop from rewriting unchanged chats.
  save() {
    if (!this._dirty) {
      return false;
    }
    ChatStore.save(this);
    this._dirty = false;
    return true;
  }

  // The chat is going away: cancel its turn, save what it holds, and flush the full
  // capture `screenshot_region` cuts from; `save` false is a delete.
  destroy(save = true) {
    this.cancel();
    if (!save) {
      return;
    }
    this.save();
    ChatStore.flushOriginal(this);
  }
}
