/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The stream's scroll machine: the scrolled window and its adjustment, the windowing of records
// into a pane-sized view, and the follow/gesture state; the drawing stays with the stream.

import Gtk from "gi://Gtk";
import Pango from "gi://Pango";

import * as Utils from "../../../extension/utils.js";
import { I18n } from "../../i18n.js";

const LOG_PREFIX = "dot-window:";

// How long after a rebuild the geometry is reported: it settles only once allocated, and
// decides the "it did not scroll" report (upper 0 = never measured, short = cut off).
export const SCROLL_SETTLE = 300;

// How quiet the geometry must be after the band's drag ends before the held view is released:
// the drag's allocation and the floor report's resize land over the following frames, re-arming.
const DRAG_SETTLE_MS = 250;

// "At the last message" this close to the bottom, the wheel lands just short.
const FOLLOW_MARGIN = 4;

// …and "the user moved away to read" only this far from the bottom. The margins must
// differ: one value stopped the follow on its own.
const UNFOLLOW_MARGIN = 64;

// A rebuilt call that never got a result, the turn ended with it open.
export const NEVER_RETURNED =
  "The call never returned: the turn ended while it was open.";

// The text's horizontal padding, the same number styles/chat.css carries on `.chat-bubble-image
// .chat-bubble-text`; taken off a capture card's capped text.
export const TEXT_SIDE_PADDING = 20;

// How much of a conversation is drawn when a chat opens, pixels, not records: the budget is
// the pane's height plus scroll room, rows at their estimated height.
const PANE_OVERSCAN = 1.25;
const FALLBACK_PANE_PX = 600; // page-size before the pane has been allocated

// The estimate's rough metrics, a wrong reading only draws a slightly taller
// or shorter block, and the cut rule is what keeps the block sound.
const LINE_PX = 24; // one text line in a bubble
const BUBBLE_PX = 40; // the card's padding, border and margin
const ROW_GAP_PX = 12; // the stream's own spacing, a drawn row adds one
const CHIP_ROW_PX = 44; // one line of a turn's circles
const CHIPS_PER_ROW = 3; // the circles wrap, so count them a line at a time
const COPY_PX = 180; // the capture card: the 160x90 copy enlarged 2x
const VISUAL_PX = 120; // a frozen visual's card: a surface, not words, one rough height
const FALLBACK_CHARS = 55; // characters per line with an unmeasured width

// How close to the stream's top counts as being there, and so loads another block, the
// same small number that re-engages following at the bottom: at both ends no room to move.
const TOP_MARGIN = 4;

export class StreamView {
  constructor(stream) {
    this.stream = stream;

    this._stream = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
    });
    this._stream.add_css_class("chat-stream");
    this._scroll = new Gtk.ScrolledWindow({
      hexpand: true,
      vexpand: true,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      // Sideways is the backstop, not the plan: nothing may be wider than the pane (`_makeLabel`);
      // what still is scrolls, never cut; `NEVER` would cut the words off.
      hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      // The bar stays drawn, not an overlay: until a gesture shows it, the pane gives no sign
      // anything continues below, the first question about a long answer, asked sideways too.
      overlay_scrolling: false,
    });
    this._scroll.set_child(this._stream);
    // `get_child()` answers the GtkViewport wrapping the non-scrollable child, the one that
    // hands the adjustment its range, the one that must be asked to re-measure (`_relayout`).
    this._viewport = this._scroll.get_child();
    // Following is a property of the view, not a one-shot scroll: a rebuilt stream learns its
    // height later; every geometry change then pulls it back down.
    const adjustment = this._scroll.get_vadjustment();
    // `changed`, not the `upper`/`page-size` notifies: configure() sets those one at a time,
    // emitting `changed` once they are final. Geometry is remembered: it fires for step moves.
    let geometry = this._geometry(adjustment);
    adjustment.connect("changed", () => {
      // Mid-drag every move is the edge resizing the pane, not news; after it a move leaving
      // `_holdRange` alone re-arms the hold, one changing it is news.
      if (this._followHold) {
        if (this._dragging) {
          return;
        }
        if (adjustment.get_upper() === this._holdRange) {
          this.#settleSoon();
          return;
        }
        this._followHold = false;
      }
      const now = this._geometry(adjustment);
      if (now[0] === geometry[0] && now[1] === geometry[1]) {
        return;
      }
      geometry = now;
      // The block above grew the range by exactly its height; the insertion correction already
      // moved it. This is the fall-back for an unmeasured block.
      let anchored = false;
      if (this._anchor !== null) {
        const delta = now[0] - this._anchor;
        if (delta > 0.5) {
          this._anchor = null;
          anchored = true;
          // Unmeasured-block fall-back: kinetic deceleration rewrites the value each frame of
          // the glide, cancel around the correction or it is overwritten.
          if (!this._insertCorrected) {
            this._scroll.kinetic_scrolling = false;
            this._applyingScroll = true;
            adjustment.set_value(adjustment.get_value() + delta);
            this._applyingScroll = false;
            this._scroll.kinetic_scrolling = true;
          }
          this._insertCorrected = false;
        }
      }
      if (this._stickToBottom) {
        this._scrollToBottom();
      } else if (!anchored) {
        // Not following: the geometry moving is the only news of where the view stands. Re-read
        // it, or the disc keeps stale geometry, the block's own geometry is the exception.
        this._updateFollow(adjustment);
        if (this._stickToBottom) {
          this._scrollToBottom();
        }
      }
    });
    // The distance rule: back at the last message re-engages following,
    // clearly away releases it, a band between changes nothing.
    adjustment.connect("value-changed", () => {
      if (this._applyingScroll || this._followHold) {
        return;
      }
      this._updateFollow(adjustment);
      // The other end: the reader reached the oldest drawn message; ask for the block above.
      // Only a move the user caused reaches here, the view's following is guarded above.
      this._checkTop();
    });
    // The gesture's two meanings, at the top, away from it, and the range each needs:
    // `_userScroll`. The distance rule decides what no gesture explains and when down re-engages.
    const wheel = new Gtk.EventControllerScroll({
      flags: Gtk.EventControllerScrollFlags.VERTICAL,
    });
    // Not cldotd: the scrolled window's own controller still does the scrolling.
    wheel.connect("scroll", (_controller, _dx, dy) => this._userScroll(dy));
    this._scroll.add_controller(wheel);
  }

  // The scrolled window the pane packs: `SplitLayout` makes it the overlay's **main child**,
  // replies scroll past the bar; the stream's bottom margin carries the bar's room (styles/chat.css).
  get scrolledWindow() {
    return this._scroll;
  }

  // The disc that brings the newest message back: an **unmeasured** overlay child over the bar,
  // measured, or the window's minimum jumps each time it appears.
  get scrollBackButton() {
    if (!this._scrollDown) {
      const button = new Gtk.Button({ icon_name: "go-down-symbolic" });
      button.add_css_class("circular");
      // The theme's opaque button: a plain button's fill is a tenth of its glyph's colour, over
      // the words a hole; the disc system (styles/discs.css) carries its seat.
      button.add_css_class("opaque");
      button.add_css_class("scroll-down");
      // `CENTER` across the pane, `END` at its bottom edge; how far above the edge is the
      // stylesheet's bottom margin, re-published with the bar's height (styles/discs.css, style.js).
      button.set_halign(Gtk.Align.CENTER);
      button.set_valign(Gtk.Align.END);
      button.set_tooltip_text(I18n._("Back to the newest message"));
      button.connect("clicked", () => this._backToBottom());
      // Drawn by `_syncDisc` and by nothing else, starting from the verdict the
      // stream has: no chat open, no disc.
      this._scrollDown = button;
      this._syncDisc();
    }
    return this._scrollDown;
  }

  // Empty chat: the stream steps aside, the composer floats centered, landing state. The disc
  // belongs to the conversation, so it goes with the stream, not over the landing page.
  setScrollVisible(visible) {
    this._visible = visible;
    this._scroll.set_visible(visible);
    this._syncDisc();
  }

  // A turn: one user message and everything after it until the next. The cut lands **between**
  // turns: between a call and its reply, a cut leaves its circle spinning.
  static _turns(records) {
    const turns = [];
    let turn = null;
    for (const record of records) {
      // `user` is where the turn loop starts: `ChatSession.send` records the message, then every
      // round it answers with. Records before any user message open a turn of their own.
      if (turn === null || record.role === "user") {
        turn = [];
        turns.push(turn);
      }
      turn.push(record);
    }
    return turns;
  }

  // The newest whole turns that fit the budget, newest first; the cut is contiguous, the rest one
  // flat list oldest first, the order a prepend walks. The newest turn is taken whatever it costs.
  static _window(turns, budget, measure) {
    const shown = [];
    let used = 0;
    for (let i = turns.length - 1; i >= 0; i--) {
      const cost = measure(turns[i]);
      if (used && used + cost > budget) {
        // Contiguous cut: this turn and every older one are held back together.
        const older = [];
        for (let j = 0; j <= i; j++) {
          older.push(...turns[j]);
        }
        return { shown: shown, older: older };
      }
      used += cost;
      shown.push(turns[i]);
    }
    return { shown: shown, older: [] };
  }

  // The cut for this pane: estimated pixel heights against the pane's height. Estimates, not
  // measurements, nothing here is allocated yet, and the block is allocated when drawn.
  _window(turns) {
    return StreamView._window(turns, this._paneBudget(), (turn) =>
      this._turnPx(turn),
    );
  }

  // The pane's height with scroll room above the fold, so the range overflows and the way up
  // to the held-back records exists. Before the first allocation the page-size is 0.
  _paneBudget() {
    const page = this._scroll.get_vadjustment().get_page_size();
    return Math.round((page > 1 ? page : FALLBACK_PANE_PX) * PANE_OVERSCAN);
  }

  // The approximate advance of one character in the widget's font, in px, what both the line
  // guess and the label's cap read (0 when it cannot be read).
  static charAdvance(widget) {
    const context = widget.get_pango_context();
    const metrics = context.get_metrics(context.get_font_description(), null);
    return metrics.get_approximate_char_width() / Pango.SCALE;
  }

  // Characters that fit one line at the stream's current width, the same
  // approximate advance `_textSlot` measures; unallocated, a plain guess.
  _charsPerLine() {
    try {
      const width = this._stream.get_width() - 2 * TEXT_SIDE_PADDING;
      const advance = StreamView.charAdvance(this._stream);
      if (width > 1 && advance > 0) {
        return Math.max(20, Math.floor(width / advance));
      }
    } catch (e) {
      console.debug(
        LOG_PREFIX,
        "no metrics for the window estimate:",
        e.message,
      );
    }
    return FALLBACK_CHARS;
  }

  _turnPx(turn) {
    let px = 0;
    for (const record of turn) {
      px += this._recordPx(record);
    }
    return px;
  }

  // One record's share of the stream: a bubble's text, a capture's card, the circles a line at
  // a time. A `tool` reply draws no row; it settles a counted circle.
  _recordPx(record) {
    if (record.role === "tool" || record.kind === "reasoning") {
      return 0;
    }
    // A press draws no bubble: its disc rides the turn's note row, one line of circles.
    if (record.kind === "action") {
      return CHIP_ROW_PX;
    }
    // A visual's card is one rough height, the way the capture card is one number:
    // a surface is not words, and the window's arithmetic only needs the shape.
    if (record.kind === "visual") {
      return BUBBLE_PX + ROW_GAP_PX + VISUAL_PX;
    }
    const content = record.content || "";
    const lines = Math.ceil(content.length / this._charsPerLine());
    let px = 0;
    if (lines > 0 || record.thumb) {
      px += BUBBLE_PX + ROW_GAP_PX + lines * LINE_PX;
      if (record.thumb) {
        px += COPY_PX;
      }
    }
    const calls = (record.toolCalls || []).length;
    if (calls) {
      px += Math.ceil(calls / CHIPS_PER_ROW) * CHIP_ROW_PX;
    }
    return px;
  }

  // Where a row goes: the bottom for a live turn; during a prepend, at the front after the
  // row drawn before it; the reader's place is the adjustment's job.
  _place(widget) {
    if (this._history) {
      this._stream.insert_child_after(widget, this._insertAfter);
      this._insertAfter = widget;
      return;
    }
    this._stream.append(widget);
  }

  // The next block, drawn above what is in view: held-back turns, oldest first. Growth is
  // measured at insertion, corrected before allocation, no flash.
  _loadOlder(anchor = false) {
    if (!this._older.length) {
      return false;
    }
    // Reading older is a decision to be away from the newest message: the follow flag goes off
    // **before** the block is drawn, or the `changed` handler pulls the reader back down.
    this._stickToBottom = false;
    this._reportAway(true);
    // The stream's height before the draw: growth is known here, corrected before allocation,
    // or the allocating frame renders the stale value once: the flash.
    if (anchor) {
      this._anchor = this._scroll.get_vadjustment().get_upper();
    }
    const before = this._measureStream();

    const { shown, older } = this._window(StreamView._turns(this._older));
    this._older = older;
    // Borrows the rebuild's drawing: the insert cursor, note row and grouping are saved and handed
    // back, the older block groups among itself, a cross-boundary redraw opening its circle here.
    const savedNotes = this.stream._turnNotes;
    const savedSurface = this.stream._surfaceCalls;
    this._history = true;
    this._insertAfter = null;
    this.stream._turnNotes = null;
    this.stream._surfaceCalls = new Map();
    const pass = { bubbles: 0, copies: 0, asked: [], answered: new Set() };
    try {
      // `shown` is newest first; the walk goes oldest first into the anchor. One record that
      // cannot be drawn must not strand the block, the failure gets its own line.
      for (const turn of shown.reverse()) {
        for (const record of turn) {
          try {
            this.stream._drawTurn(record, this._chat, pass);
          } catch (e) {
            console.error(
              LOG_PREFIX,
              `a held-back record could not be drawn: ${e.message}`,
            );
          }
        }
      }
      // Calls settled as the rebuild settles them: only the rows this pass drew.
      for (const callId of pass.asked) {
        if (!pass.answered.has(callId)) {
          this.stream.finishChip({
            callId: callId,
            name: "",
            result: I18n._(NEVER_RETURNED),
            success: false,
          });
        }
      }
    } finally {
      // The pass must end even when a record broke it off: a live cursor left standing sends
      // every later row to the front, the chat refuses messages.
      this._history = false;
      this._insertAfter = null;
      this.stream._turnNotes = savedNotes;
      this.stream._surfaceCalls = savedSurface;
    }
    console.info(
      LOG_PREFIX,
      `drew an older block: ${shown.length} turns, ${pass.bubbles} bubbles,` +
        ` ${this._older.length} of ${this._recordCount} records still held back`,
    );
    this._correctForBlock(before, !anchor);
    this._relayout();
    return true;
  }

  // The stream's natural height at the viewport's width, the margin box gtk_widget_measure()
  // expects, not get_width (48px narrow wraps and overshoots).
  _measureStream() {
    const width = this._viewport ? this._viewport.get_width() : -1;
    if (width <= 0) {
      return -1;
    }
    return this._stream.measure(Gtk.Orientation.VERTICAL, width)[1];
  }

  // Land the correction before the allocation pass: grow the range by the measured delta and
  // move the value, so the allocating frame renders at the new place.
  _correctForBlock(before, toBottom) {
    if (before < 0) {
      return;
    }
    const adjustment = this._scroll.get_vadjustment();
    const delta = this._measureStream() - before;
    if (delta <= 0.5) {
      return;
    }
    const was = adjustment.get_value();
    const target = toBottom
      ? adjustment.get_upper() + delta - adjustment.get_page_size()
      : was + delta;
    this._scroll.kinetic_scrolling = false;
    this._applyingScroll = true;
    this._insertCorrected = true;
    adjustment.configure(
      target,
      adjustment.get_lower(),
      adjustment.get_upper() + delta,
      adjustment.get_step_increment(),
      adjustment.get_page_increment(),
      adjustment.get_page_size(),
    );
    this._applyingScroll = false;
    // The handler consumes the flag when an anchor was armed; the fill arms none, so clear it
    // here or the next anchored load reads a stale verdict.
    this._insertCorrected = false;
    this._scroll.kinetic_scrolling = true;
    console.debug(
      LOG_PREFIX,
      `held the text for the block: +${Math.round(delta)}px, value` +
        ` ${Math.round(was)} -> ${Math.round(adjustment.get_value())}, upper` +
        ` ${Math.round(adjustment.get_upper())}`,
    );
  }

  // A live add lands below a range the viewport has not re-measured, so the settle beat re-asserts the
  // bottom; a send re-arms follow, and incoming news scrolls only while the reader follows.
  _scrollAfterAdd(message) {
    if (this.stream._rebuilding || this._history) {
      this._scrollToBottom();
    } else if (message.role === "user" || this._stickToBottom) {
      this.scrollToBottomSoon();
    } else {
      this._scrollToBottom();
    }
  }

  scrollToBottomSoon() {
    this._stickToBottom = true;
    this._scrollToBottom();
    Utils.Timer.run(SCROLL_SETTLE, () => {
      // Second pull for a first that landed on a range still catching up, or a pane since resized;
      // only while still following, the user's own scroll says otherwise.
      if (this._stickToBottom) {
        this._scrollToBottom();
      }
      const adjustment = this._scroll.get_vadjustment();
      // What the "it did not scroll" report turns on: `upper` below `box` is a measurement problem,
      // `upper` equal to the page means never measured; `follow false` means the user stopped it.
      const upper = Math.round(adjustment.get_upper());
      const page = Math.round(adjustment.get_page_size());
      const box = Math.round(this._stream.get_height());
      const line =
        `stream at ${Math.round(adjustment.get_value())} of ${upper} ` +
        `(page ${page}, box ${box}, follow ${this._stickToBottom})`;
      // A stream taller than its range is the failure, the viewport measured the pane once, never
      // content after it. A warning, it shows with no flags at all.
      if (box > upper + 1) {
        console.warn(
          LOG_PREFIX,
          `${line}, the range stops short of the stream`,
        );
      } else {
        console.info(LOG_PREFIX, line);
      }
      this._topUp(upper, page);
    });
  }

  // The settle pull's other job: what the rebuild draws is a floor as much as a ceiling, the way
  // up is a gesture at the top, unreachable when the window fits the pane.
  _topUp(upper, page) {
    // The fill is for a view on the newest message. A reader who moved up is reading: the ladder's
    // block carries no anchor: it slides their text, drags them past it.
    if (!this._stickToBottom) {
      return false;
    }
    // The overflow has to clear the distance rule's band, not merely exist: in a shallower range a
    // flick lands between the margins, where no verdict changes, no disc brings the message back.
    if (!this._older.length || upper > page + 2 * UNFOLLOW_MARGIN) {
      return false;
    }
    console.info(
      LOG_PREFIX,
      `the drawn window stops at ${upper} of a ${page} pane, drawing an` +
        ` older block rather than leaving it out of reach`,
    );
    this._loadOlder();
    // Re-arm the follow: this pass is no reader moving up, so the reader stays on
    // the newest message while the pane fills up.
    this.scrollToBottomSoon();
    return true;
  }

  // The pane's geometry as the adjustment reports it, what has to move for
  // the view to re-assert the bottom (see the `changed` handler).
  _geometry(adjustment) {
    return [adjustment.get_upper(), adjustment.get_page_size()];
  }

  // Whether the view keeps following: at the bottom yes, clearly away no, in between unchanged.
  // One verdict, two effects: releasing the follow is the newest message being out of view.
  _updateFollow(adjustment) {
    const distance =
      adjustment.get_upper() -
      adjustment.get_page_size() -
      adjustment.get_value();
    if (distance <= FOLLOW_MARGIN) {
      this._stickToBottom = true;
    } else if (distance > UNFOLLOW_MARGIN) {
      this._stickToBottom = false;
    }
    this._reportAway(!this._stickToBottom);
  }

  // The one latch of "the newest message is out of view": the hysteresis stops a flick landing a
  // few pixels short answering it twice, drawing goes to `_syncDisc` (the landing state decides).
  _reportAway(away) {
    if (away === this._away) {
      return;
    }
    this._away = away;
    this._syncDisc();
  }

  // The only caller that shows or hides the disc: two states decide it, away from the newest
  // message and the stream drawn at all. A second writer leaves a control over the landing page.
  _syncDisc() {
    if (this._scrollDown) {
      this._scrollDown.set_visible(this._visible && this._away);
    }
  }

  // The disc's act: the newest message back into view. Following is re-armed first, a turn that
  // streams after this press lands in view too, and the settle pull covers a catching-up range.
  _backToBottom() {
    this._reportAway(false);
    this.scrollToBottomSoon();
  }

  // An upward flick at the top asks for the block above, that ask cannot wait for `value-changed`;
  // away from the top the release needs a range deeper than the band.
  _userScroll(dy) {
    if (dy >= 0) {
      return false;
    }
    const adjustment = this._scroll.get_vadjustment();
    if (adjustment.get_value() <= TOP_MARGIN) {
      return this._checkTop();
    }
    if (
      adjustment.get_upper() >
      adjustment.get_page_size() + 2 * UNFOLLOW_MARGIN
    ) {
      this._stickToBottom = false;
    }
    return false;
  }

  // One gesture at the top of the view asks for one block; a wheel that lands below asks nothing.
  // One notch can reach both ask paths, one extra block, bounded.
  _checkTop() {
    if (!this._older.length) {
      return false;
    }
    if (this._scroll.get_vadjustment().get_value() > TOP_MARGIN) {
      return false;
    }
    // The gesture's ask anchors: the block lands with the reader's text held in
    // place.
    return this._loadOlder(true);
  }

  // A wheel **outside** the scrolled window, over the composer bar, never reaches its controller,
  // so the pane reads as frozen. The composer forwards it: same distance per notch, same intent.
  scrollBy(dy) {
    const adjustment = this._scroll.get_vadjustment();
    const range = adjustment.get_upper() - adjustment.get_page_size();
    if (range <= 0) {
      // Nothing to move, which also means the top of the view is where it always is: on a pane
      // showing the whole drawn window this is the only gesture that can ask for held-back records.
      return dy < 0 && this._checkTop();
    }
    const asked = this._userScroll(dy);
    const before = adjustment.get_value();
    const at = before + dy * StreamView._wheelStep(adjustment);
    adjustment.set_value(Math.max(0, Math.min(range, at)));
    const moved = adjustment.get_value() !== before;
    // Clamped at the top without moving: the gesture still asked, and no value-changed is coming
    // to report it. One that did move reports through the handler, one block per notch either way.
    if (!moved && dy < 0 && !asked) {
      return this._checkTop();
    }
    return moved;
  }

  // One notch in the unit gtk_scrolled_window_scroll() uses, so both halves
  // of the pane move the same distance.
  static _wheelStep(adjustment) {
    return Math.max(1, Math.round(adjustment.get_page_increment() / 10));
  }

  // The band's drag edge (surface/section.js) is resizing the pane: hold the view still, the
  // geometry moving is not scroll news; one re-assert or re-read settles the aftermath.
  holdFollow() {
    this._followHold = true;
    this._dragging = true;
    this._dragSettle.cancel();
  }

  // The drag left the edge but its aftermath has not landed, the band's final allocation and
  // the floor report's resize round-trip keep moving the pane, so the hold outlives the drag.
  releaseFollow() {
    this._dragging = false;
    this._holdRange = this._scroll.get_vadjustment().get_upper();
    this.#settleSoon();
  }

  // The quiet beat, re-armed by every post-drag resize, so it fires only once the
  // geometry has stopped moving; then the hold ends and the one pass settles it.
  #settleSoon() {
    this._dragSettle.run(() => {
      if (!this._followHold) {
        return;
      }
      this._followHold = false;
      this.#settleView();
    });
  }

  // The one pass: re-assert the bottom while following, else re-read the verdict on
  // the new geometry so the disc is not stale, the changed handler's own else.
  #settleView() {
    if (this._stickToBottom) {
      this._scrollToBottom();
      return;
    }
    const adjustment = this._scroll.get_vadjustment();
    this._updateFollow(adjustment);
    if (this._stickToBottom) {
      this._scrollToBottom();
    }
  }

  _scrollToBottom() {
    // While the drag holds, the pull would fight the drag's own allocation every
    // frame; the release re-asserts once instead.
    if (this._followHold) {
      return;
    }
    // Ask for the range to be recomputed before reading it: the viewport hands the adjustment its
    // `upper` only at its own size_allocate, not reached until the pane is resized (gtkviewport.c).
    this._relayout();

    // The range is always recomputed; moving into it is the follow flag's call, without the gate
    // a streamed delta yanks back down a user who scrolled up to read.
    if (!this._stickToBottom) {
      return;
    }

    const adjustment = this._scroll.get_vadjustment();
    const target = adjustment.get_upper() - adjustment.get_page_size();
    if (Math.abs(adjustment.get_value() - target) > 0.5) {
      // Guard the value-changed handler: this is the view following, not the
      // user moving away.
      this._applyingScroll = true;
      adjustment.set_value(target);
      this._applyingScroll = false;
    }
    // The view is at the last message, so there is nothing above it to come back to: the disc's
    // verdict, written here as well as by the distance rule, lets a streamed answer take it away.
    this._reportAway(false);
  }

  // The viewport asked to run its own size_allocate, where the stream gets measured and the
  // adjustment gets its range; the answer arrives as a `changed` pulling the view to the bottom.
  _relayout() {
    if (this._viewport && typeof this._viewport.queue_allocate === "function") {
      this._viewport.queue_allocate();
    }
  }
}
