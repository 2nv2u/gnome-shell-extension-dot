/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The field's two heights — the draft's floor and the window-half ceiling — one deferred pass
// writes both and reports the moved numbers out (`onFloor`, `onBarHeight`).

import Gtk from "gi://Gtk?version=4.0";

import * as Utils from "../../../extension/utils.js";

// Half the window from HALF_WINDOW_FROM up, continuity at the threshold so the strip
// stops breathing, GTK's CSS knows min-height only.
export const HALF_WINDOW_FROM = 500;
export const FIELD_MIN_CEILING = HALF_WINDOW_FROM / 2;

export class FieldHeights {
  // { input, fieldScroll, slot, onFloor, onBarHeight } — the three widgets this
  // reads and writes, and the two reports the moved numbers leave through.
  constructor({ input, fieldScroll, slot, onFloor, onBarHeight }) {
    this._input = input;
    this._fieldScroll = fieldScroll;
    this._slot = slot;
    this._onFloor = onFloor;
    this._onBarHeight = onBarHeight;
    // The window's own height, which decides the field's ceiling; handed over from
    // its allocation vfunc (`setWindowHeight`).
    this._windowHeight = 0;
    // The floor this writes as `min_content_height`, kept so a pass can tell a new
    // number from the one it wrote last time (`_fitField`).
    this._fieldFloor = null;
    // One deferred pass over both heights, re-armed by every trigger: it has to land
    // after the layout the change causes, and a burst settles into one pass.
    this._fitTimer = new Utils.Timer(0);
    // The bar's height as last measured for the pane's bottom rules (`_reportBar`).
    this._barHeight = 0;
  }

  // The window's height, the ceiling's other half, from the allocation vfunc, the only place
  // a GTK4 window learns a size. Deduped; the rewrite waits a beat.
  setWindowHeight(height) {
    if (!Number.isFinite(height) || height === this._windowHeight) {
      return;
    }
    this._windowHeight = height;
    this._fitSoon();
  }

  // Half the window from HALF_WINDOW_FROM up, below it half of HALF_WINDOW_FROM, the shared
  // threshold keeps the window from growing and shrinking around a draft. See the constants.
  _fieldCeiling() {
    return Math.max(FIELD_MIN_CEILING, Math.floor(this._windowHeight / 2));
  }

  // One pass writes both heights: the ceiling caps only the natural one, so the floor keeps a
  // docked strip from clipping. Growth = adjustment, shrink = `changed`.
  _fitField() {
    const ceiling = this._fieldCeiling();
    this._fieldScroll.max_content_height = ceiling;
    const [, lines] = this._input.measure(
      Gtk.Orientation.VERTICAL,
      this._input.get_width(),
    );
    const floor = Math.min(lines, ceiling);
    const moved = floor !== this._fieldFloor;
    this._fieldFloor = floor;
    this._fieldScroll.min_content_height = floor;
    // A moved floor must be reported or the strip never follows: mutter applies the size hint
    // only when satisfying a request, so the state report asks.
    if (moved) {
      this._onFloor?.();
    }
    // The field is the bar's height, so the same pass reports it: the floor it
    // just wrote is what the measure answers with.
    this._reportBar();
  }

  // One deferred pass over both heights: GTK measures lazily, faces settle late, and the
  // re-armed Timer debounces a burst.
  _fitSoon() {
    this._fitTimer.run(() => this._fitField());
  }

  // The room the bar takes at the pane's bottom (styles/composer.css, `StyleVars._publish`). Measured,
  // never a box vfunc, the layout manager wins; no timer of its own.
  _reportBar() {
    const width = this._slot.get_width();
    const [, natural] = this._slot.measure(
      Gtk.Orientation.VERTICAL,
      width > 1 ? width : -1,
    );
    if (natural === this._barHeight) {
      return;
    }
    this._barHeight = natural;
    this._onBarHeight?.(natural);
  }
}
