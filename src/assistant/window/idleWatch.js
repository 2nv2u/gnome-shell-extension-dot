/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The session's idle clock: when it runs out, `idle` in `chat_state`, no answer
// of its own, no widget, and idle until used.

import { IDLE_TIMEOUT_MINUTES } from "../../interface.js";
import * as Utils from "../../extension/utils.js";

const LOG_PREFIX = "dot-window:";

export class IdleWatch {
  // { minutes, streamActive, report }, the timeout (0 never times out), whether
  // a turn streams now, and the report that re-arms instead with a chat in front.
  constructor({ minutes, streamActive, report }) {
    this._streamActive = streamActive || (() => false);
    this._report = report || (() => {});
    this._minutes = 0;
    // A session never used is idle, so the clock does not run until the first
    // touch, and the window seeds the same state, keeping the first report honest.
    this._idle = true;
    this._timer = new Utils.Timer(0);
    this.configure(minutes);
  }

  get idle() {
    return this._idle;
  }

  get minutes() {
    return this._minutes;
  }

  // The timeout, from the extension's config, a settings change re-arms from now;
  // 0 only stops the clock, never waking a session already idle.
  configure(minutes) {
    const asked =
      minutes === undefined || minutes === null
        ? IDLE_TIMEOUT_MINUTES
        : minutes;
    const next = Math.max(0, Math.round(Number(asked) || 0));
    if (next !== this._minutes) {
      console.info(LOG_PREFIX, `idle timeout: ${next} minute(s)`);
      this._minutes = next;
    }
    // The clock runs only for a session that is live and has a timeout to reach.
    if (next > 0 && !this._idle) {
      this.#arm();
    } else {
      this._timer.cancel();
    }
  }

  // Any use: out of idle, clock from here, this only lifts the idle flag; the
  // window's report then reads off the chat the use left it with.
  touch() {
    this._idle = false;
    if (this._minutes > 0) {
      this.#arm();
    }
  }

  // Teardown: the window's destroy and the app's shutdown both reach this, and a
  // source left behind outlives the objects its callback reads.
  stop() {
    this._timer.cancel();
  }

  #arm() {
    this._timer.run(() => this.#fired(), this._minutes * 60 * 1000);
  }

  #fired() {
    // A turn still streaming is the assistant working: waiting is not a missed
    // timeout, the turn ending is a `touch`.
    if (this._streamActive()) {
      console.debug(
        LOG_PREFIX,
        "idle timeout reached mid-turn, waiting for the answer",
      );
      this.#arm();
      return;
    }
    if (this._idle) {
      return;
    }
    this._idle = true;
    console.info(LOG_PREFIX, "session idle, nothing to continue");
    this._report();
  }
}
