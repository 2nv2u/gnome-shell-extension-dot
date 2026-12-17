/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// TTS client: cuts the LLM stream into sentences and sends each to the engine
// daemon (`Speak`); the audio pipeline itself lives there.

import { Markdown } from "./markdown.js";

export class TTSEngine {
  constructor(link, config = {}) {
    this._link = link;
    this._buffer = "";
    this._config = config || {};
    // The daemon picks the implementation (and falls back to mock), this side
    // only pushes text and reads state back.
    this._link.configure({ tts: this._config });
  }

  configure(config) {
    this._config = config || {};
    this._link.configure({ tts: this._config });
  }

  speakSentence(text) {
    const clean = Markdown.strip((text || "").trim());
    if (clean) {
      this._link.speak(clean);
    }
  }

  // Feed the stream as it arrives; every sentence-ending mark speaks one part.
  feed(text, finished = false) {
    this._buffer += text || "";
    for (const pattern of [".", "!", "?", "\n"]) {
      const index = this._buffer.indexOf(pattern);
      if (index < 0) {
        continue;
      }
      const sentence = this._buffer.slice(0, index + pattern.length);
      if (sentence.trim()) {
        this.speakSentence(sentence);
      }
      this._buffer = this._buffer.slice(index + pattern.length);
      break;
    }
    if (finished) {
      if (this._buffer.trim()) {
        this.speakSentence(this._buffer);
      }
      this._buffer = "";
    }
  }

  // Stop the current audio and drop queued sentences; the pipeline stays alive,
  // so a running stream keeps speaking.
  stopPlayback() {
    this._buffer = "";
    this._link.stopPlayback();
  }

  isPlaying() {
    return Boolean(this._pipeline().playing);
  }

  // Name of the implementation the daemon actually picked, differs from the
  // configured engine when its library or model files are missing.
  implName() {
    return this._pipeline().impl || "";
  }

  // The daemon's TTS section from pushed state: the header polls isPlaying()
  // every 200 ms, so this reads what AudioChanged cached, not a call per tick.
  _pipeline() {
    const status = this._link.cachedAudioStatus() || this._link.audioStatus();
    return (status && status.tts) || {};
  }
}
