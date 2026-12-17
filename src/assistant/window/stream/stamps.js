/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat stream's time stamps: the one stamp under a card, the exchange's own time riding its
// first drawn bubble, formatted with the desktop's own clock reading. The stream holds one.

import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk?version=4.0";

const LOG_PREFIX = "dot-window:";

// A bubble's time stamp says something only when the neighbourhood does not: an exchange
// begun this much after the previous one ended gets one, and never two.
const STAMP_GAP_MS = 5 * 60 * 1000;

export class StreamStamps {
  // { stream } — the chat the stamps read is the view's, asked per stamp.
  constructor(stream) {
    this._stream = stream;
  }

  // The desktop's own clock reading, the same answers the shell's panel clock is built from, so
  // caption and header never tell time twice; asked per stamp.
  static _clockFormat() {
    const iface = StreamStamps._interfaceSettings();
    if (iface === null) {
      return "%R";
    }
    const seconds = iface.get_boolean("clock-show-seconds");
    if (iface.get_string("clock-format") === "12h") {
      return seconds ? "%l:%M:%S %p" : "%l:%M %p";
    }
    return seconds ? "%R:%S" : "%R";
  }

  // The interface schema, made once. Null says this process cannot see it, and the
  // debug line is printed once rather than for every stamp.
  static _interfaceSettings() {
    if (StreamStamps._iface === undefined) {
      try {
        StreamStamps._iface = new Gio.Settings({
          schema_id: "org.gnome.desktop.interface",
        });
      } catch (e) {
        console.debug(LOG_PREFIX, "no interface schema to read:", e.message);
        StreamStamps._iface = null;
      }
    }
    return StreamStamps._iface;
  }

  // The stamp's words, widget-free for the probe: the neighbourhood decides whether one appears,
  // the day rides whenever a time alone would read as today's, not from today, or crossed a day.
  static stampText(when, before, now) {
    const today = now || GLib.DateTime.new_now_local();
    const day = (one) => one.format("%Y-%m-%d");
    if (
      before &&
      day(before) === day(when) &&
      (when.to_unix() - before.to_unix()) * 1000 < STAMP_GAP_MS
    ) {
      return null;
    }
    if (
      !today ||
      day(today) !== day(when) ||
      (before && day(before) !== day(when))
    ) {
      // The year joins when that moved too, two years cannot read alike.
      const against = before || today || when;
      const year =
        against.format("%Y") === when.format("%Y")
          ? ""
          : ` ${when.format("%Y")}`;
      return `${when.format("%b %-e")}${year} ${when.format(StreamStamps._clockFormat())}`;
    }
    return when.format(StreamStamps._clockFormat());
  }

  // The time label for the exchange this bubble belongs to, or null: the opener's time measured
  // against the record before it, riding the exchange's first drawn bubble.
  _stampLabel(message, user) {
    const records = this._stream.view._chat
      ? this._stream.view._chat.messages
      : [];
    const opener = this._openerOf(message, records);
    if (!opener || !(opener.date instanceof Date)) {
      return null;
    }
    // The opener carries its own stamp when it is drawn; when it is hidden, the
    // journal's question, the exchange's first drawn bubble carries it instead.
    if (this._drawsRecord(opener)) {
      if (message !== opener) {
        return null;
      }
    } else if (!this._firstDrawn(message, opener, records)) {
      return null;
    }
    const when = GLib.DateTime.new_from_unix_local(
      Math.floor(opener.date.getTime() / 1000),
    );
    if (!when) {
      return null;
    }
    const at = records.indexOf(opener);
    const prev = at > 0 ? records[at - 1] : null;
    const before =
      prev && prev.date instanceof Date
        ? GLib.DateTime.new_from_unix_local(
            Math.floor(prev.date.getTime() / 1000),
          )
        : null;
    const text = StreamStamps.stampText(when, before);
    if (!text) {
      return null;
    }
    const label = new Gtk.Label({ label: text });
    label.add_css_class("chat-bubble-time");
    label.add_css_class("dim-label");
    label.set_halign(user ? Gtk.Align.END : Gtk.Align.START);
    label.set_tooltip_text(
      `${when.format("%x")} ${when.format(StreamStamps._clockFormat())}`,
    );
    return label;
  }

  // The user message that opens this message's turn: itself for a question, and for a
  // bubble still streaming, not a record yet, the newest question in the history.
  _openerOf(message, records) {
    if (message.role === "user") {
      return message;
    }
    const at = records.indexOf(message);
    if (at >= 0) {
      for (let i = at; i >= 0; i -= 1) {
        if (records[i].role === "user") {
          return records[i];
        }
      }
      return null;
    }
    for (let i = records.length - 1; i >= 0; i -= 1) {
      if (records[i].role === "user") {
        return records[i];
      }
    }
    return null;
  }

  // Whether this record draws a bubble: a drawn one, minus the journal's question,
  // which is held back so the exchange is the answer with its time.
  _drawsRecord(message) {
    return message.draws() && !this._questionHidden(message);
  }

  // The journal's question, the same text every cadence, so not drawn; the record
  // keeps it and the model reads it. Never a press, which is the turn's record entry.
  _questionHidden(message) {
    return Boolean(
      message.role === "user" &&
      message.kind !== "action" &&
      this._stream.view._chat &&
      this._stream.view._chat.scheduled,
    );
  }

  // Whether `message` is the exchange's first drawn bubble, the one the stamp rides
  // when the opener is not drawn itself.
  _firstDrawn(message, opener, records) {
    const at = records.indexOf(opener);
    for (let i = Math.max(at, 0); i < records.length; i += 1) {
      const record = records[i];
      if (i > at && record.role === "user") {
        break;
      }
      if (this._drawsRecord(record)) {
        return record === message;
      }
    }
    // A streaming bubble is not a record yet: with the opener hidden it is the
    // exchange's first drawn bubble unless an earlier record already drew one.
    return records.indexOf(message) < 0;
  }

  // The card with its time under it, outside the card, the stamp is what the user reads,
  // not part of the answer. No stamp, no wrapper: layout changes with content, never the pointer.
  _stampWrap(bubble, message, user) {
    const stamp = this._stampLabel(message, user);
    if (!stamp) {
      return bubble;
    }
    const column = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      halign: user ? Gtk.Align.END : Gtk.Align.START,
    });
    column.append(bubble);
    column.append(stamp);
    return column;
  }
}
