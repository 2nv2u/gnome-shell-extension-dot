/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";

// Row builders every page goes through: one class, one look.
export class PrefsRows {
  static esc(text) {
    // Titles/subtitles are Pango markup: escape so a "&" can't break them.
    return GLib.markup_escape_text(String(text), -1);
  }

  static add(item, group, name, attribute, settings) {
    settings.bind(name, item, attribute, Gio.SettingsBindFlags.DEFAULT);
    group.add(item);
    return item;
  }

  static addSwitch(title, subtitle, group, name, settings) {
    let item = new Adw.SwitchRow({
      title: title,
      subtitle: subtitle,
    });
    return PrefsRows.add(item, group, name, "active", settings);
  }

  static addEntry(title, subtitle, group, name, settings) {
    let item = new Adw.EntryRow({
      title: title,
      tooltip_text: subtitle,
      show_apply_button: true,
    });
    return PrefsRows.add(item, group, name, "text", settings);
  }

  static addPasswordEntry(title, subtitle, group, name, settings) {
    // Secrets stay hidden; PasswordEntryRow binds `text` like EntryRow.
    let item = new Adw.PasswordEntryRow({
      title: title,
      tooltip_text: subtitle,
      show_apply_button: true,
    });
    return PrefsRows.add(item, group, name, "text", settings);
  }

  // Ask/Allow/Deny is the shared verdict control (assistant/window/verdict.js);
  // Ask is the absence of an entry in its one JSON map.
}

// Scaling for a spin row whose range is a count: a press adds the flat step, a
// held disc adds the ladder's rungs on a steady beat.
export class HoldStep {
  // The rungs a held disc adds, in order; a press adds the first.
  static LADDER = [1000, 2000, 5000, 10000, 50000];
  // GtkSpinButton's repeat interval — the rhythm a held disc lands on.
  static REPEAT = 50;
  // Jitter slack around the rhythm, kept under the 500 ms first repeat.
  static BAND = 25;
  // Ms between two additions — the hold's steady rate.
  static SLOT = 100;
  // Ms each rung is held before the next takes over.
  static RUNG = 1500;

  // Watch one row; `clock` lets the probe run a hold at its own speed.
  static attach(row, clock = () => GLib.get_monotonic_time() / 1000) {
    const state = {
      clock,
      // When the last step landed; null until one, so t=0 is a first step.
      at: null,
      value: row.get_value(),
      dir: 1,
      // When the hold began and its last addition landed; a press resets both.
      held: 0,
      added: 0,
      // Our own write must not read as a step; per row, not shared.
      writing: false,
    };
    row.connect("notify::value", () => HoldStep.step(row, state));
    return row;
  }

  // One step of the spin button, real or one of ours.
  static step(row, state) {
    if (state.writing) {
      return;
    }
    const current = row.get_value();
    // Our write's echo: a zero change is ours — a real step always moves it.
    if (current === state.value) {
      return;
    }
    const now = state.clock();
    const gap = state.at === null ? Infinity : now - state.at;
    state.at = now;
    // Off the rhythm: a press (or GTK's first repeat) — a new hold, clock starts.
    if (Math.abs(gap - HoldStep.REPEAT) > HoldStep.BAND) {
      state.dir =
        current > state.value ? 1 : current < state.value ? -1 : state.dir;
      state.held = now;
      state.added = now;
      state.value = current;
      return;
    }
    // On the rhythm: a repeat, or typed figures — only an exact one-step move counts.
    const band = row.get_adjustment().get_step_increment();
    if (Math.abs(Math.abs(current - state.value) - band) > 1e-6) {
      state.value = current;
      return;
    }
    // Too soon since the last addition: stand this repeat out, raw step back.
    if (now - state.added < HoldStep.SLOT) {
      state.writing = true;
      try {
        row.set_value(state.value);
      } finally {
        state.writing = false;
      }
      return;
    }
    // The rung the hold has reached, one per RUNG ms; the adjustment clamps it.
    const rung = Math.min(
      Math.floor((now - state.held) / HoldStep.RUNG),
      HoldStep.LADDER.length - 1,
    );
    const target = state.value + state.dir * HoldStep.LADDER[rung];
    state.added = now;
    state.writing = true;
    try {
      row.set_value(target);
    } finally {
      state.writing = false;
    }
    state.value = row.get_value();
  }
}
