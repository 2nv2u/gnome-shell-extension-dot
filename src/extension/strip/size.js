/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The strip's sizing: one height request to mutter and the ladder that lands it — ask,
// watch the frame move, re-ask until it lands or the tries run out.

import * as Utils from "../utils.js";

const LOG_PREFIX = "dot-extension:";

// A height request is a round trip that can be lost, so it is re-asked while the
// frame has not moved, bounded.
export const SIZE_SETTLE_POLL = 120;
export const SIZE_SETTLE_TRIES = 5;

export class StripSize {
  constructor(strip) {
    this.strip = strip;
    // The height request in flight: window, height asked, height the frame sat at,
    // re-asks so far. Null when nothing waits.
    this._sizeWait = null;
    // The ladder that checks on the request (see SIZE_SETTLE_POLL).
    this._settleTimer = new Utils.Timer(SIZE_SETTLE_POLL);
  }

  // Apply the asked height, deliberately below the layout's need, mutter raises it
  // to the window's published minimum; an unmapped window has no surface to take it.
  _setStripHeight(height) {
    const wins = this.strip._assistantWindows();
    if (!wins.length) {
      console.debug(
        LOG_PREFIX,
        `drop-down: no strip window to size to ${height}px`,
      );
      return;
    }
    const monitor = global.display.get_primary_monitor();
    for (const win of wins) {
      const area = win.get_work_area_for_monitor(monitor);
      const frame = win.get_frame_rect();
      const actor = win.get_compositor_private();
      // Nothing to configure until the geometry commits, an uncommitted actor
      // answers 0x0, and asking there asks mutter for a window 0 wide.
      if (!actor || !frame.width || !frame.height) {
        console.debug(
          LOG_PREFIX,
          `drop-down: strip is off screen, ${height}px waits for its map`,
        );
        continue;
      }
      const target = Math.min(height, area.height);
      if (this._sizeWait && this._sizeWait.target !== target) {
        // The newest report wins, the old ladder would keep re-asking the old
        // height through the `already` branch below.
        this._endSizeWait();
      }
      if (frame.height === target) {
        // Already at the height is not nothing: the minimum hint may have moved,
        // and mutter never re-constrains one whose minimum moved.
        this._askStripHeight(win, target, frame);
        this._watchStripSize(win, target, frame.height, true);
        continue;
      }
      this._askStripHeight(win, target, frame);
      this._watchStripSize(win, target, frame.height);
    }
  }

  // One height request, not eased: a translation_y ease shows the surplus through
  // a transparent bar, a clip ease fights mutter's drawing surface.
  _askStripHeight(win, target, frame) {
    win.move_resize_frame(true, frame.x, frame.y, frame.width, target);
    // The configure is async: dropping `_stripSize` lets the drag watch re-baseline
    //, keeping the asked number would read as the user's resize on commit.
    this.strip._stripSize = null;
    console.log(
      LOG_PREFIX,
      `drop-down: strip ${frame.width}x${frame.height} -> ${target}`,
    );
  }

  // Watch one request land, the wait ends when the frame moves off the height the
  // request went out at, not the one asked: mutter raises a small ask.
  _watchStripSize(win, target, from, nudge = false) {
    this._endSizeWait();
    this._sizeWait = {
      win,
      target,
      from,
      nudge,
      tries: 0,
      id: win.connect("size-changed", () => {
        if (win.get_frame_rect().height === from) return;
        this._landedStrip(this._sizeWait);
      }),
    };
    this._settleTimer.run(() => this._settleStrip());
  }

  // The frame moved off the height the request went out at, so it is answered, for
  // a nudge, the landed height is the window's published minimum.
  _landedStrip(wait) {
    if (!wait) return;
    if (wait.nudge) {
      const frame = wait.win.get_frame_rect();
      console.debug(
        LOG_PREFIX,
        `drop-down: strip re-asserted at ${wait.target}px, window took ${frame.height}px`,
      );
    }
    this._endSizeWait();
  }

  // A look at the ladder: frame moved, wait over; else re-ask until the tries run
  // out, the warning is the answer to "the strip did not change height".
  _settleStrip() {
    const wait = this._sizeWait;
    const frame = wait.win.get_frame_rect();
    if (frame.height !== wait.from) {
      this._landedStrip(wait);
      return;
    }
    if (!wait.win.get_compositor_private()) {
      // The strip left the screen mid-request: no surface to configure, nothing to
      // warn about, the report after the next map sizes it.
      this._endSizeWait();
      return;
    }
    if (wait.nudge) {
      // A frame that has not moved says the minimum is already where it sits, poll
      // a few more times, then stop without a word.
      if (wait.tries++ >= SIZE_SETTLE_TRIES) {
        this._endSizeWait();
        return;
      }
      this._settleTimer.run(() => this._settleStrip());
      return;
    }
    if (wait.tries++ >= SIZE_SETTLE_TRIES) {
      console.warn(
        LOG_PREFIX,
        `drop-down: strip stayed at ${frame.height}, asked for ${wait.target}`,
      );
      this._endSizeWait();
      return;
    }
    this._askStripHeight(wait.win, wait.target, frame);
    this._settleTimer.run(() => this._settleStrip());
  }

  // End the wait for a height request, every way out goes through here, so no
  // request is re-asked after the strip was asked to leave and no handler outlives it.
  _endSizeWait() {
    this._settleTimer.cancel();
    const wait = this._sizeWait;
    if (!wait) return;
    try {
      wait.win.disconnect(wait.id);
    } catch (e) {
      // the window is already gone, its handler went with it
    }
    this._sizeWait = null;
  }
}
