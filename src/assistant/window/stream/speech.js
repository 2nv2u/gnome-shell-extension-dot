/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat stream's read-aloud: the speaker on each answer's row and the poll that learns the
// daemon finished; the engine state is the daemon's, the buttons learn it only by asking.

import GLib from "gi://GLib";

import * as Utils from "../../../extension/utils.js";
import { I18n } from "../../i18n.js";

const LOG_PREFIX = "dot-window:";

// How many 200 ms polls a speaker waits for the engine to admit it started, the daemon
// queues the sentence inside `Speak` and pushes its state after.
const SPEECH_START_GRACE = 10;

export class StreamSpeech {
  // { stream } — the speech hook lives on the stream, the disc maps and the reading
  // attribution on the bubbles; this holds the playback state and the poll.
  constructor(stream) {
    this._stream = stream;
    this._speaking = null;
    this._speechWait = 0;
    this._speechTimer = null;
  }

  // A rebuild drops the reading attribution: no answer is "being read" across it.
  reset() {
    this._speaking = null;
  }

  // Read this answer out, or stop the one already playing. Stop comes first in both branches: the
  // daemon queues what it is handed, so asking for an older answer mid-sentence would append it.
  _speak(message) {
    const speech = this._stream._speech();
    const reading = message === this._speaking && speech.playing();
    speech.stop();
    if (reading) {
      this._speaking = null;
      this._speechWait = 0;
    } else {
      speech.speak(message.content || "");
      this._speaking = message;
      this._speechWait = SPEECH_START_GRACE;
    }
    this._updateSpeech();
    this._armSpeechPoll();
  }

  // `mock` is the preference's name for "no engine"; the daemon counts it twice: no bus name,
  // missing files. An empty impl only means "not reported yet": DAEMON_UP/DAEMON_DOWN re-ask.
  _ttsAvailable() {
    const speech = this._stream._speech();
    if ((speech.configured || "mock") === "mock") {
      return false;
    }
    if (speech.engine && !speech.engine.up) {
      return false;
    }
    const impl = speech.tts ? speech.tts.implName() : "";
    return impl !== "mock";
  }

  // Two reasons draw a bubble's discs: the pointer over its band, and this being the answer read
  // out, a stop button you must hover at is a sentence you cannot interrupt.
  _reveal(message, playing) {
    const band = this._stream._bubbles._bubbleActions.get(message);
    if (!band) {
      return;
    }
    const reading = playing && message === this._speaking;
    const shown = band.hovered || reading;
    band.actions.set_opacity(shown ? 1 : 0);
    band.actions.set_sensitive(shown);
  }

  // The engine's state, written onto every bubble's speaker: one says "stop speaking", the rest
  // "read this one". Nothing playing clears the attribution, except while waiting on the engine.
  _updateSpeech() {
    const available = this._ttsAvailable();
    const playing = available && this._stream._speech().playing();
    if (playing) {
      this._speechWait = 0;
      if (!this._speaking) {
        this._speaking = this._stream._bubbles._lastAssistant;
      }
    } else if (this._speechWait === 0) {
      this._speaking = null;
    }
    for (const [message, button] of this._stream._bubbles._speechButtons) {
      const reading = playing && message === this._speaking;
      button.set_visible(available);
      button.set_sensitive(available);
      // audio-speakers-crossed-symbolic is too new for some themes; the muted
      // speaker says the same thing and is widely available.
      button.set_icon_name(
        reading ? "audio-volume-muted-symbolic" : "audio-speakers-symbolic",
      );
      button.set_tooltip_text(
        reading ? I18n._("Stop speaking") : I18n._("Read this answer out"),
      );
      this._reveal(message, playing);
    }
  }

  // Playback is the daemon's, so the buttons can only learn it ended by asking. The poll runs while
  // a turn streams, an answer is read after the turn ended, or a press waits for its start.
  _armSpeechPoll() {
    if (this._speechTimer) {
      this._speechTimer.cancel();
      this._speechTimer = null;
    }
    if (!this._ttsAvailable() || (!this._stream._wasActive && !this._speaking)) {
      return;
    }
    this._speechTimer = new Utils.Timer(200, true, GLib.PRIORITY_DEFAULT);
    this._speechTimer.run(() => {
      // The tick is the only 200 ms clock, so the press's grace is spent here,
      // not in `_updateSpeech`, which other callers reach on their own beat.
      if (this._speechWait > 0 && !this._stream._speech().playing()) {
        this._speechWait -= 1;
      }
      this._updateSpeech();
      if (!this._stream._wasActive && !this._speaking) {
        this._speechTimer.cancel();
        this._speechTimer = null;
      }
    });
  }

  // The audio stack moved (daemon up/down, engines re-pushed), every bubble's
  // speaker asks again whether it has a job.
  refreshSpeech() {
    this._updateSpeech();
    this._armSpeechPoll();
  }

  // The answer the engine is reading out. The window asks after erasing messages: a sentence whose
  // answer was just deleted has to stop, or the daemon talks over a chat that no longer holds it.
  get speakingMessage() {
    return this._speaking;
  }
}
