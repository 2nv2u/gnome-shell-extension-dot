/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat stream's bubbles: a record drawn into a frame holding its text runs and tables, the
// row it sits in with the discs beside it, and the live re-word a token stream hands back.

import Gtk from "gi://Gtk?version=4.0";
import Pango from "gi://Pango";

import { I18n } from "../../i18n.js";
import { Markdown } from "../../markdown.js";
import { ClipboardTools } from "../../tool/clipboard.js";
import { ToolCall } from "../../tool/call.js";
import { ToolResult } from "../../tool/result.js";
import { A2View } from "../../a2ui/view.js";
import { PAN_CLOSED, PAN_OPEN } from "../turn/notes.js";
import { ChatThumb } from "../chat/thumb.js";
import { ChatTable } from "../chat/table.js";
import { SurfaceSection } from "../surface/section.js";
import { StreamView, TEXT_SIDE_PADDING } from "./view.js";

const LOG_PREFIX = "dot-window:";

export class StreamBubbles {
  // { stream } — the view the rows are placed in, the note row, the hooks and the
  // stamps all live on the stream; this holds the bubbles' widgets and their discs.
  constructor(stream) {
    this._stream = stream;
    this.reset();
  }

  // A rebuild throws the bubbles away: every widget map and the reading attribution
  // go with them, or the next pass writes into widgets no longer in the tree.
  reset() {
    this._widgets = new Map();
    this._speechButtons = new Map();
    this._splitButtons = new Map();
    this._reaskButtons = new Map();
    this._deleteButtons = new Map();
    this._bubbleActions = new Map();
    this._lastAssistant = null;
  }

  // One record's bubbles and note row: the rebuild's body, lifted so one drawing serves window
  // and prepend alike. `_turnNotes` is state: live TOOL_CALL events reach the row mid-turn.
  _drawTurn(record, chat, pass) {
    const message = record;
    if (message.role === "tool") {
      pass.answered.add(message.toolCallId);
      this._stream.finishChip({
        callId: message.toolCallId,
        name: "",
        result: message.content,
        // The copy the chat file kept (ChatMessage.stored): a reopened chat
        // has no pixels, so this is what its call page shows.
        thumb: message.thumb,
        // The family's convention: an error reads `Error: …`, so a rebuilt
        // error tints red like the live path (`ToolResult.isError`).
        success: !ToolResult.isError(message.content),
      });
      return;
    }
    // A user message starts a new turn: the next tool round opens a fresh note row, so the
    // circles stay in one row, wrapped across as many lines as the width allows.
    if (message.role === "user") {
      this._stream._turnNotes = null;
    }
    // The row opens at the turn's first call, not eagerly: an empty row reads as noise
    // (prune). Bubbles follow `ChatMessage.draws`; a press is the record.
    if (message.kind === "action") {
      this._stream._notes().addPress(message.press || null, message.content);
    } else if (this._stream._stamps._drawsRecord(message)) {
      pass.bubbles += 1;
      if (message.thumb) {
        pass.copies += 1;
      }
      this.addBubble(message, false);
    }
    for (const call of message.toolCalls || []) {
      const fn = call.function || {};
      pass.asked.push(call.id);
      const args = ToolCall.args(fn.arguments);
      // A call to a source's meta entry reads as the tool it dispatched to, like the live
      // path: the stored name is what the model sent, this page is what the user reads.
      const shown = chat.tools
        ? chat.tools.resolve(fn.name || "", args)
        : { name: fn.name || "", arguments: args, source: null, list: false };
      this._stream.addChip({
        callId: call.id,
        name: shown.name,
        arguments: shown.arguments,
        source: shown.source,
        list: shown.list,
      });
    }
  }

  addBubble(message, active) {
    // The journal's question is the same text every cadence, so its bubble is not drawn; the
    // record keeps it and the model reads it, the note row opens where the bubble would have been.
    if (this._stream._stamps._questionHidden(message)) {
      if (active && !this._stream._rebuilding) {
        this._stream._notes();
      }
      this._stream.view._scrollAfterAdd(message);
      return null;
    }
    // A bubble hugs its side: assistant at the reading start, user at the end. START/END follow
    // text direction, an RTL locale mirrors the pair; LEFT/RIGHT would pin physical sides.
    const side = message.role === "user" ? Gtk.Align.END : Gtk.Align.START;
    // A capture the user attached goes **inside** the card, above the words, the chat's copy,
    // picture and text flush at its edges, the text's padding the gap.
    const picture = ChatThumb.widget(message.thumb, side);

    // A bubble that is one label and nothing else: the user's words (text, not markdown), the
    // thinking text, and any capture card, there the copy decides the width (`_textSlot`).
    const plain =
      message.role === "user" ||
      message.kind === "reasoning" ||
      Boolean(picture);

    // The thinking text is not a bubble: it is the page the note row opens.
    if (message.kind === "reasoning") {
      const label = StreamBubbles._makeLabel(message);
      this._widgets.set(message, { label, plain: true });
      this._stream._notes().addReasoning(label);
      this._stream.view._scrollAfterAdd(message);
      return label;
    }

    // A press is the turn's record entry, not a bubble: a disc in the note row.
    // No widget entry, nothing streams into it; the wire still carries it, so the model reads the turn.
    if (message.kind === "action") {
      this._stream._notes().addPress(message.press || null, message.content);
      this._stream.view._scrollAfterAdd(message);
      return null;
    }

    // The bubble is a frame rather than a label: an answer can hold a table, and a table is a
    // widget. The frame carries the card, padding, colour, corners, so both read alike.
    const bubble = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      halign: side,
    });
    bubble.add_css_class("chat-bubble");
    bubble.add_css_class(message.role);
    const record = {
      frame: bubble,
      label: null,
      parts: [],
      shape: null,
      plain,
    };
    this._widgets.set(message, record);

    if (message.kind === "visual") {
      // A frozen record: the surface is drawn once, read-only, and no update ever
      // rewords it (`_renderBubble`'s guard).
      record.shape = "visual";
      const visual = this._visualWidget(message);
      if (visual) {
        bubble.append(visual);
      }
      // The model's description rides behind an arrow like the thought line's, and
      // is what copy and speech carry.
      const caption = this._visualCaption(message);
      if (caption) {
        bubble.append(caption);
      }
    } else if (picture) {
      bubble.add_css_class("chat-bubble-image");
      // The card is the copy's one clip: GTK4 has no CSS `overflow`, so the flag is set here,
      // the stylesheet's corners cut the top two; one clip, not two.
      bubble.set_overflow(Gtk.Overflow.HIDDEN);
      // The text carries the padding the card lacks, and draws no card itself.
      const label = StreamBubbles._makeLabel(message);
      label.add_css_class("chat-bubble-text");
      record.label = label;
      record.parts = [{ kind: "text", widget: label }];
      record.shape = "text";
      // The card is as wide as the capture; the words wrap to that.
      bubble.append(picture);
      StreamBubbles._textSlot(
        bubble,
        label,
        picture.measure(Gtk.Orientation.HORIZONTAL, -1)[1],
      );
    } else {
      this._setParts(record, message, Markdown.blocks(message.content));
    }

    // Every bubble sits in a row with its discs, on the card's reading side rather than over
    // its words: four beside an answer, the copy alone beside the user's words.
    if (message.role === "assistant" && message.kind !== "visual") {
      // The newest answer the speaker may be reading: only a live turn or a window drawn on open
      // may move it; a visual is never the one, its card is drawn, not spoken.
      if (!this._stream.view._history) {
        this._lastAssistant = message;
      }
    }
    this._stream.view._place(this._bubbleRow(bubble, message));

    // The note row hangs under the message that started it, above the answer.
    // Rebuilds place their own rows from the recorded tool rounds.
    if (message.role === "user" && active && !this._stream._rebuilding) {
      this._stream._notes();
    }
    this._stream.view._scrollAfterAdd(message);
    return record.label || bubble;
  }

  // A visual's surface as a widget: read-only, the chat's own pictures via the band's resolver
  // (surface/section.js). A surface that cannot be drawn is a hole in the record, not a crash.
  _visualWidget(message) {
    const surface = message.surface;
    if (!surface) {
      console.warn(LOG_PREFIX, "a visual message carries no surface");
      return null;
    }
    try {
      return A2View.build(surface, {
        inputs: false,
        resolveUrl: (url) => SurfaceSection.resolveUrl(url, this._stream._mediaDir()),
      }).widget;
    } catch (e) {
      console.error(LOG_PREFIX, `a visual could not be drawn: ${e.message}`);
      return null;
    }
  }

  // The model's description, hidden behind the thought line's arrow (turn/notes.js) and its
  // classes. It rides `content`, so copy and speech carry it; an undescribed visual gets no arrow.
  _visualCaption(message) {
    const text = String(message.content || "");
    if (!text) {
      return null;
    }
    const arrow = new Gtk.Image();
    arrow.set_from_icon_name(PAN_CLOSED);
    arrow.set_pixel_size(14);
    const toggle = new Gtk.ToggleButton({ halign: Gtk.Align.START });
    toggle.add_css_class("flat");
    toggle.add_css_class("chat-notes-title");
    toggle.set_child(arrow);
    toggle.set_tooltip_text(I18n._("Show what this visual depicts"));
    const label = new Gtk.Label({
      label: text,
      wrap: true,
      wrap_mode: Pango.WrapMode.WORD_CHAR,
      xalign: 0,
      visible: false,
    });
    label.add_css_class("chat-note-text");
    toggle.connect("toggled", () => {
      const open = toggle.get_active();
      arrow.set_from_icon_name(open ? PAN_OPEN : PAN_CLOSED);
      label.set_visible(open);
    });
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 4,
      halign: Gtk.Align.START,
    });
    box.append(toggle);
    box.append(label);
    return box;
  }

  // The frame's children for an answer, built from its blocks: a label per text
  // run, a grid per table.
  static _parts(message, blocks) {
    const parts = [];
    for (const block of blocks) {
      if (block.kind !== "table") {
        parts.push({
          kind: "text",
          widget: StreamBubbles._makeLabel(message, block.markup),
        });
        continue;
      }
      try {
        const table = new ChatTable(block.rows);
        parts.push({ kind: "table", widget: table.widget, table });
      } catch (e) {
        // Degrade rather than lose the answer: the table as monospace columns in one label,
        // answering `fill` like the grid, so streaming finds the same shape either way.
        console.warn(
          LOG_PREFIX,
          `a table could not be drawn as a grid: ${e.message}`,
        );
        const label = StreamBubbles._makeLabel(
          message,
          Markdown.tableMarkup(block.rows),
        );
        parts.push({
          kind: "table",
          widget: label,
          table: {
            fill: (rows) => label.set_markup(Markdown.tableMarkup(rows)),
          },
        });
      }
    }
    return parts;
  }

  // What has to be built again rather than only re-worded: the blocks' kinds and, for a
  // table, its size. A text run's words are deliberately not in it, they move per token.
  static _shape(blocks) {
    return blocks
      .map((block) =>
        block.kind === "table"
          ? `table ${block.rows.length}x${block.rows.reduce(
              (wide, row) => Math.max(wide, row.length),
              0,
            )}`
          : "text",
      )
      .join(";");
  }

  // Swap the frame's children over: only ever reached when the shape changed.
  _setParts(record, message, blocks) {
    const parts = StreamBubbles._parts(message, blocks);
    let child = record.frame.get_first_child();
    while (child) {
      const next = child.get_next_sibling();
      record.frame.remove(child);
      child = next;
    }
    for (const part of parts) {
      record.frame.append(part.widget);
    }
    record.parts = parts;
    record.shape = StreamBubbles._shape(blocks);
    // The frame's first text label, what `addBubble` hands back, and null for an
    // answer that opens on a table.
    record.label =
      (parts.find((part) => part.kind === "text") || {}).widget || null;
  }

  // The row a bubble sits in: card plus discs, top-aligned. Every row spans the pane, so the
  // band is one width for either role; discs keep space, faded, never removed.
  _bubbleRow(bubble, message) {
    const user = message.role === "user";
    const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL });
    row.add_css_class("chat-bubble-row");
    // The role rides the row as well as the card: which edge the discs clear is
    // the side they sit on (styles/chat.css).
    row.add_css_class(message.role);

    const actions = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      valign: Gtk.Align.START,
      opacity: 0,
      sensitive: false,
    });
    actions.add_css_class("bubble-actions");
    // The reading end on the box, not the row: the row stays pane-wide, so hovering the empty
    // room beside a short message reveals its disc as it does beside an answer.
    if (user) {
      actions.set_hexpand(true);
      actions.set_halign(Gtk.Align.END);
    }
    const band = { actions, hovered: false };
    this._bubbleActions.set(message, band);

    // The clipboard rides every bubble; the question's two acts ride the question: re-ask rewinds
    // to it and asks again, delete erases it and everything after.
    const copy = new Gtk.Button({ icon_name: "edit-copy-symbolic" });
    copy.add_css_class("circular");
    copy.add_css_class("bubble-copy");
    copy.set_tooltip_text(user ? I18n._("Copy this message") : I18n._("Copy this answer"));
    copy.connect("clicked", () => this._copyAnswer(message));
    actions.append(copy);

    if (user) {
      // The question's own words asked again, the answer is the user's to redo, and the
      // question is where the act belongs.
      const reask = new Gtk.Button({ icon_name: "edit-undo-symbolic" });
      reask.add_css_class("circular");
      reask.add_css_class("bubble-reask");
      reask.set_tooltip_text(I18n._("Ask this question again"));
      reask.connect("clicked", () => this._stream._onReask(message));
      this._reaskButtons.set(message, reask);
      actions.append(reask);

      // The destructive one, last: the question and everything after it go, behind the
      // window's confirm, which counts what is going.
      const del = new Gtk.Button({ icon_name: "user-trash-symbolic" });
      del.add_css_class("circular");
      del.add_css_class("bubble-delete");
      del.add_css_class("destructive-action");
      del.set_tooltip_text(I18n._("Delete this question and everything after it"));
      del.connect("clicked", () => this._stream._onDelete(message));
      this._deleteButtons.set(message, del);
      actions.append(del);
    } else {
      // The speaker reads *this* answer, or stops it when already playing, the bubble naming
      // the answer is what makes a speaker on the bubble worth having.
      const speech = new Gtk.Button({ icon_name: "audio-speakers-symbolic" });
      speech.add_css_class("circular");
      speech.add_css_class("bubble-speech");
      speech.connect("clicked", () => this._stream._speaker._speak(message));
      this._speechButtons.set(message, speech);
      actions.append(speech);

      // Greyed while an answer streams, splitting walks away from the turn. Glyph is the theme's
      // new-chat one: `edit-copy-symbolic` is the clipboard's; one glyph twice reads as one act.
      const split = new Gtk.Button({ icon_name: "chat-message-new-symbolic" });
      split.add_css_class("circular");
      split.add_css_class("bubble-split");
      split.set_tooltip_text(I18n._("Split this chat from here"));
      split.set_sensitive(!this._stream._wasActive);
      split.connect("clicked", () => this._stream._onSplit());
      this._splitButtons.set(message, split);
      actions.append(split);
    }
    // Every new disc lands in the turn's state, whichever role built it.
    this._updateBubbleActs();

    // The box packs children in order, which is what puts the discs on the side
    // of the card that faces out of the reading column.
    const card = this._stream._stamps._stampWrap(bubble, message, user);
    if (user) {
      row.append(actions);
      row.append(card);
    } else {
      row.append(card);
      row.append(actions);
    }

    // `contains-pointer` covers descendants, so crossing from the card onto a disc is not a leave;
    // both edges go through `_reveal`, the one writer, the two must not fight.
    const hover = new Gtk.EventControllerMotion();
    hover.connect("enter", () => {
      band.hovered = true;
      this._stream._speaker._reveal(message, this._stream._speech().playing());
    });
    hover.connect("leave", () => {
      band.hovered = false;
      this._stream._speaker._reveal(message, this._stream._speech().playing());
    });
    row.add_controller(hover);

    // The new bubble's speaker joins the pass at once, so it lands in its
    // neighbours' state and its band is re-decided with theirs.
    this._stream._speaker._updateSpeech();
    return row;
  }

  // The answer goes as the model wrote it: `Markdown.strip` is the TTS path and drops what a paste
  // needs kept. It rides the `clipboard_set` half (tool/clipboard.js); failures are journal lines.
  _copyAnswer(message) {
    if (!message.content) {
      // Nothing to copy, and writing the empty string would clear what the user
      // had instead of leaving it alone.
      return;
    }
    const written = ClipboardTools.write(message.content);
    if (ToolResult.isError(written)) {
      console.error(LOG_PREFIX, `the answer could not be copied: ${written}`);
    }
  }

  updateBubble(message) {
    const record = this._widgets.get(message);
    if (!record) {
      return;
    }
    this._renderBubble(record, message);
    this._stream.view._scrollToBottom();
  }

  // Streaming hands the same message on every token, so the frame is rebuilt only when the answer's
  // **shape** changes; a grid rebuilt per token throws away the sideways scroll.
  _renderBubble(record, message) {
    // A visual is frozen: its surface is drawn once and no update rewords it.
    if (message.kind === "visual") {
      return;
    }
    if (record.plain) {
      StreamBubbles._setBubbleText(record.label, message);
      return;
    }
    const blocks = Markdown.blocks(message.content);
    const shape = StreamBubbles._shape(blocks);
    if (shape !== record.shape) {
      this._setParts(record, message, blocks);
      return;
    }
    blocks.forEach((block, index) => {
      const part = record.parts[index];
      if (!part) {
        return;
      }
      if (block.kind === "table") {
        part.table.fill(block.rows);
      } else {
        part.widget.set_markup(block.markup);
      }
    });
  }

  // Splitting and the question's two acts all walk away from a turn, so none is live
  // while an answer streams.
  _updateBubbleActs() {
    const streaming = this._stream._wasActive;
    for (const button of this._splitButtons.values()) {
      button.set_sensitive(!streaming);
    }
    for (const button of this._reaskButtons.values()) {
      button.set_sensitive(!streaming);
    }
    for (const button of this._deleteButtons.values()) {
      button.set_sensitive(!streaming);
    }
  }

  // `wrap` alone leaves the mode at WORD: a label measured with no width offered answers the
  // longest unbroken run, a URL widens the bubble; WORD_CHAR breaks it.
  static _makeLabel(message, markup = null) {
    const label = new Gtk.Label({
      label: "",
      wrap: true,
      wrap_mode: Pango.WrapMode.WORD_CHAR,
      selectable: true,
      xalign: 0,
      yalign: 0,
      use_markup: markup !== null,
    });
    if (markup === null) {
      StreamBubbles._setBubbleText(label, message);
    } else {
      label.set_markup(markup);
    }
    return label;
  }

  static _setBubbleText(label, message) {
    if (message.role === "user") {
      label.set_text(message.content);
    } else {
      label.set_markup(Markdown.toPango(message.content));
    }
  }

  // The card is as wide as the copy it carries. A `GtkLabel` cannot be capped inside a box, the
  // box sizes children by their minimum: the label goes in a `Gtk.Fixed`.
  static _textSlot(card, label, width) {
    const slot = new Gtk.Fixed();
    slot.put(label, 0, 0);
    card.append(slot);

    const advance = StreamView.charAdvance(label);
    const room = width - 2 * TEXT_SIDE_PADDING;
    if (advance > 0 && room > 0) {
      label.set_max_width_chars(Math.max(1, Math.floor(room / advance)));
    }
    // The height the text needs at that width, never less than one line.
    const oneLine = label.measure(Gtk.Orientation.VERTICAL, -1)[0];
    const wrapped =
      room > 0 ? label.measure(Gtk.Orientation.VERTICAL, room)[1] : oneLine;
    label.set_size_request(width, Math.max(wrapped, oneLine));
    return slot;
  }
}
