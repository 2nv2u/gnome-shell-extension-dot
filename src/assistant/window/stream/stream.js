/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat pane's message stream: the orchestrator — a chat rebuilt into rows, the turn's note
// rows and call chips — over view.js, bubbles.js, speech.js and stamps.js, one of each held.

import { I18n } from "../../i18n.js";
import { SurfaceForm } from "../../tool/surface/form.js";
import { TurnNotes } from "../turn/notes.js";
import { StreamView, NEVER_RETURNED, SCROLL_SETTLE } from "./view.js";
import { StreamBubbles } from "./bubbles.js";
import { StreamSpeech } from "./speech.js";
import { StreamStamps } from "./stamps.js";
import * as Utils from "../../../extension/utils.js";

const LOG_PREFIX = "dot-window:";

export class ChatStream {
  // All hooks lazy: the window builds the stream before the composer and the chats. `icons()` are the
  // extension's two icon keys for a server's tools; `mediaDir()` the chat folder a visual reads.
  constructor({
    speech = () => ({}),
    onSplit = () => {},
    onReask = () => {},
    onDelete = () => {},
    icons = () => ({}),
    mediaDir = () => null,
  } = {}) {
    // callId → the note row its result lands in.
    this._callNotes = new Map();
    // surfaceId → the circle the surface's first `surface_set` opened, so a redraw joins it instead of
    // opening a new one, the band's grouping; a rebuild resets it.
    this._surfaceCalls = new Map();
    this._icons = icons;
    this._mediaDir = mediaDir;
    // The turn's note row; callId → its row, so a result finds it again.
    this._turnNotes = null;
    // Every note row: a row's circles are packed at the width the pane had when drawn, so a room
    // change must reach all of them (`reflowNotesSoon`, turn/notes.js `#flow`).
    this._noteRows = new Set();
    this._roomTimer = null;
    this._rebuilding = false;
    this._wasActive = false;
    this._speech = speech;
    this._onSplit = onSplit;
    this._onReask = onReask;
    this._onDelete = onDelete;

    // The drawing and the playback are their own objects (bubbles.js, speech.js, stamps.js);
    // each holds this stream and asks it for the state it shares.
    this._bubbles = new StreamBubbles(this);
    this._stamps = new StreamStamps(this);
    this._speaker = new StreamSpeech(this);

    // The scroll machine lives in its own object (view.js): the scrolled window and its
    // adjustment, the windowing of records, the follow state; the drawing calls into it.
    this.view = new StreamView(this);
  }

  // The scroll machine lives in its own object (view.js); the
  // pane and the chat read these, the stream's own drawing calls into it.
  get scrolledWindow() {
    return this.view.scrolledWindow;
  }

  get scrollBackButton() {
    return this.view.scrollBackButton;
  }

  setScrollVisible(visible) {
    this.view.setScrollVisible(visible);
  }

  scrollBy(dy) {
    this.view.scrollBy(dy);
  }

  // Land on the newest message on a beat: the window's map and the pane's own
  // re-measure reach this, the view carries the machine.
  scrollToBottomSoon() {
    this.view.scrollToBottomSoon();
  }

  holdFollow() {
    this.view.holdFollow();
  }

  releaseFollow() {
    this.view.releaseFollow();
  }

  // The public surface the chat and the window reach: the bubbles draw a message and
  // re-word it, the speaker reads the answer being erased. Both delegate.
  addBubble(message, active) {
    return this._bubbles.addBubble(message, active);
  }

  updateBubble(message) {
    return this._bubbles.updateBubble(message);
  }

  // The scroll machine's older-block pass draws through the stream, so `_drawTurn`
  // answers here and reaches the bubbles.
  _drawTurn(record, chat, pass) {
    return this._bubbles._drawTurn(record, chat, pass);
  }

  refreshSpeech() {
    this._speaker.refreshSpeech();
  }

  get speakingMessage() {
    return this._speaker.speakingMessage;
  }

  rebuild(chat) {
    const children = [];
    for (const child of this.view._stream) {
      children.push(child);
    }
    for (const child of children) {
      this.view._stream.remove(child);
    }
    // The bubbles and their discs go with the view, the reading attribution with them.
    this._bubbles.reset();
    this._speaker.reset();
    this._callNotes = new Map();
    // The grouping is rebuilt with the view: the recorded calls re-open the circles in order,
    // so a reopened chat groups a surface's redraws the way the live turn did.
    this._surfaceCalls = new Map();
    this._turnNotes = null;
    this._noteRows = new Set();
    // A chat still answering opens mid-turn: the view is built in the turn's active state, so
    // the note row is born spinning, the discs greyed, or the chat just left decides the row.
    this._wasActive = Boolean(chat && chat.active);
    // A rebuild starts a new chat's view: the old chat's insert cursor is a widget that no
    // longer exists, and its recorded range would anchor this chat's first geometry change.
    this.view._history = false;
    this.view._insertAfter = null;
    this.view._anchor = null;
    this.view._insertCorrected = false;
    this.view._chat = chat;
    // Live TOOL_CALL/TOOL_RESULT events only cover the running stream, so switching/splitting
    // synthesizes the row from the recorded calls; reasoning is display-only, never recorded.
    this._rebuilding = true;
    // The history is the chat's; the widgets are the view's. What is held back stays records,
    // the count is the journal line that tells "the older messages vanished" from "hidden".
    const records = chat.messages;
    this.view._recordCount = records.length;
    const turns = StreamView._turns(records);
    const { shown, older } = this.view._window(turns);
    this.view._older = older;
    // What this pass handed the widgets: the counts answer "the capture went away", the ids
    // settle the note row, a row, because a later prepend pass reports the same shape.
    const pass = { bubbles: 0, copies: 0, asked: [], answered: new Set() };
    // A chat opened is a chat at its newest message: the reader is not away from
    // it, and the disc that says so has nothing above the view to bring back.
    this.view._away = false;
    this.view._syncDisc();
    // `shown` is newest turn first; the stream reads oldest first.
    for (const turn of shown.reverse()) {
      for (const record of turn) {
        this._drawTurn(record, chat, pass);
      }
    }
    // A recorded call with no result must stop spinning, a loader that never ends reads as a
    // turn still running in a chat long over. Only the drawn window is settled.
    for (const callId of pass.asked) {
      if (!pass.answered.has(callId)) {
        this.finishChip({
          callId: callId,
          name: "",
          result: I18n._(NEVER_RETURNED),
          success: false,
        });
      }
    }
    console.info(
      LOG_PREFIX,
      `rebuilt a chat: ${records.length} records, ${pass.bubbles} bubbles,` +
        ` ${pass.copies} carrying a capture's copy, drawing ${shown.length}` +
        ` of ${turns.length} turns` +
        (older.length ? `, ${older.length} older records held back` : ""),
    );
    this._rebuilding = false;
    this.view.scrollToBottomSoon();
    // A row drawn by this pass was never allocated, so its circles packed with no width:
    // the same beat that settles the view settles the rows.
    this.reflowNotesSoon();
  }

  // Arguments and result are the circle's page; `list` opens the circle its source's first call
  // lands on; an `surface_set` for a drawn surface joins it, grouping.
  addChip(event) {
    const group = SurfaceForm.groupKey(event.name, event.arguments);
    const joined = group === null ? undefined : this._surfaceCalls.get(group);
    // A join lands on the circle the surface's first call opened, in the turn that drew it,
    // the current turn opens no row for it. Any other call opens the current turn's row.
    const notes = joined === undefined ? this._notes() : joined.notes;
    notes.addCall(
      event.callId,
      event.name || "",
      event.arguments,
      event.source || null,
      event.list === true,
      joined === undefined ? null : joined.callId,
    );
    this._callNotes.set(event.callId, notes);
    if (group !== null && joined === undefined) {
      this._surfaceCalls.set(group, { notes: notes, callId: event.callId });
    }
    this.view._scrollToBottom();
  }

  finishChip(event) {
    const notes = this._callNotes.get(event.callId);
    if (!notes) {
      return;
    }
    // A rebuilt result event carries no name, take it from the call.
    const name = event.name || notes.nameOf(event.callId) || "";
    notes.finishCall(
      event.callId,
      name,
      event.success,
      event.result,
      event.thumb,
    );
    this.view._scrollToBottom();
  }

  // A row is born with the user's message and retired when the turn ends, a row with nothing to
  // open is noise. Returns whether the state changed (the window sets `busy`/`idle` off that).
  setTurnActive(active) {
    if (active === this._wasActive) {
      return false;
    }
    this._wasActive = active;
    if (active) {
      this._turnNotes = null;
    } else if (this._turnNotes) {
      // A call the turn never answered stops spinning here, as the rebuild settles it for a
      // reopened chat: a spinning circle reads as a still-running turn.
      this._turnNotes.settleUnfinished(I18n._(NEVER_RETURNED));
      this._turnNotes.setActive(false);
      this._turnNotes.prune();
      this._turnNotes = null;
    }
    // The bubbles' controls follow the turn on the same beat: split refused while streaming,
    // read-aloud answer is this turn's, shown while the engine still says playing, past the turn.
    this._bubbles._updateBubbleActs();
    this._speaker._updateSpeech();
    this._speaker._armSpeechPoll();
    return true;
  }

  // The room for the turn's circles changed, so every row repacks. One beat late on purpose: the
  // pass has to see the layout the change produces, not the one before.
  reflowNotesSoon() {
    if (!this._roomTimer) {
      this._roomTimer = new Utils.Timer(SCROLL_SETTLE);
    }
    this._roomTimer.run(() => {
      for (const notes of this._noteRows) {
        notes.reflow();
      }
    });
  }

  // The window coming up rebuilds every row's spinners; only a live row's are still
  // spinning, so only those are rebuilt.
  resumeSpinners() {
    for (const notes of this._noteRows) {
      notes.resumeSpinners();
    }
  }

  // The current turn's note row, created once, reused for every thought and
  // tool call of that turn.
  _notes() {
    return this._turnNotes || this._newNotes();
  }

  _newNotes() {
    this._turnNotes = new TurnNotes(this._wasActive, this._icons);
    this._noteRows.add(this._turnNotes);
    this.view._place(this._turnNotes.row);
    return this._turnNotes;
  }
}
