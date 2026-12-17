/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The strip's sliding: the way in and the way out are one ease, translation_y only, which is why
// they cannot fight; the shell's map effect is killed first, an actor eases one set of properties.

import Clutter from "gi://Clutter";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

import { DROPDOWN_ANIM } from "../../interface.js";
import * as Utils from "../utils.js";
import { SIZE_SETTLE_POLL, SIZE_SETTLE_TRIES } from "./size.js";

const LOG_PREFIX = "dot-extension:";

export class StripSlide {
  constructor(strip) {
    this.strip = strip;
    // The actor easing a slide (null when none). An actor eases one set of
    // properties at a time, so a height landing mid-slide simply arrives.
    this._sliding = null;
    // Its own timer, not the re-pin one: the map's pin fires the drag watch's
    // re-pin, which would replace what the map scheduled.
    this._slideTimer = new Utils.Timer(SIZE_SETTLE_POLL);
    this._slideWait = null;
  }

  // Hold the slide until the asked height lands, bounded, because a configure can
  // be dropped and a strip that never arrives is worse than one that snaps.
  _slideWhenSettled(win, mapped) {
    const actor = win.get_compositor_private();
    if (!actor) return;
    Main.wm.skipNextEffect(actor);
    actor.set_translation(0, -mapped, 0);
    actor.opacity = 0;
    this._slideWait = { win, mapped, tries: 0 };
    this._slideTimer.run(() => this._settleSlide());
  }

  _settleSlide() {
    const wait = this._slideWait;
    if (!wait) return;
    const frame = wait.win.get_frame_rect();
    if (frame.height === wait.mapped && wait.tries++ < SIZE_SETTLE_TRIES) {
      this._slideTimer.run(() => this._settleSlide());
      return;
    }
    this._endSlideWait();
    this._slideDropdown(wait.win, -frame.height, 0, 255);
  }

  // Every way out of the pre-slide wait, the pending slide must not run against a
  // window that is no longer the strip; a parked actor goes with its window.
  _endSlideWait() {
    this._slideTimer.cancel();
    this._slideWait = null;
  }

  // Slide the strip's actor, `skipNextEffect` keeps the shell from animating it
  // afterwards, for the unmap the app is about to do.
  _slideDropdown(win, from, to, opacity) {
    const actor = win.get_compositor_private();
    if (!actor) {
      console.debug(LOG_PREFIX, "drop-down: no window actor to slide");
      return;
    }
    Main.wm.skipNextEffect(actor);
    this._easeStrip(actor, from, to, opacity);
  }

  // The ease, translation_y only, which is why the way in and the way out cannot
  // fight; `_sliding` stops a slide stacking on itself.
  _easeStrip(actor, from, to, opacity) {
    this._sliding = actor;
    actor.set_translation(0, from, 0);
    actor.ease({
      translation_y: to,
      opacity,
      duration: DROPDOWN_ANIM,
      mode: Clutter.AnimationMode.EASE_OUT_QUART,
      onComplete: () => {
        if (this._sliding === actor) this._sliding = null;
        // Leave the actor clean at rest; on the way out the window unmaps.
        if (to === 0) actor.set_translation(0, 0, 0);
      },
    });
  }
}
