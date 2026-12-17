/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Client for the engine daemon (src/engine): a child process, reused if already
// on the bus; no daemon means mock audio, never a crash.

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import * as Utils from "../extension/utils.js";

const LOG_PREFIX = "dot-engine:";

const ENGINE_NAME = "com._2nv2u.gnome.DotEngine";
const ENGINE_PATH = "/com/_2nv2u/gnome/DotEngine";
const AUDIO_INTERFACE = ENGINE_NAME + ".Audio";
const INFO_INTERFACE = ENGINE_NAME + ".Info";

// The daemon's signals, re-emitted here: audio-changed (payload: the whole
// audio status dict), transcribed (text), daemon-up, daemon-down.
export const EngineSignal = {
  AUDIO_CHANGED: "audio-changed",
  TRANSCRIBED: "transcribed",
  DAEMON_UP: "daemon-up",
  DAEMON_DOWN: "daemon-down",
};

// The startup watch and the two slow info calls share one budget; every
// other call is short.
const LONG_TIMEOUT = 10000;
const SHORT_TIMEOUT = 3000;

export class Engine extends Utils.Emitter {
  static #instance = null;

  // The daemon sits next to this app in the extension zip and the dev tree.
  static daemonMain() {
    const here = Gio.File.new_for_uri(import.meta.url);
    return here
      .get_parent()
      .get_parent()
      .get_child("engine")
      .get_child("main.py");
  }

  static get() {
    if (Engine.#instance === null) {
      Engine.#instance = new Engine();
    }
    return Engine.#instance;
  }

  static reset() {
    Engine.#instance = null;
  }

  constructor() {
    super();
    this._connection = null;
    this._child = null;
    this._audio = {};
    this._lastSpawn = 0;
    this._up = false;
    this._lastPollError = "";

    try {
      this._connection = Gio.bus_get_sync(Gio.BusType.SESSION, null);
    } catch (e) {
      console.warn(LOG_PREFIX, "no session bus:", e.message);
      return;
    }
    this.#subscribe(
      AUDIO_INTERFACE,
      "AudioChanged",
      EngineSignal.AUDIO_CHANGED,
    );
    this.#subscribe(AUDIO_INTERFACE, "Transcribed", EngineSignal.TRANSCRIBED);
    this.#watchName();
  }

  // The bus's NameOwnerChanged (arg0 narrowed to our name) is the authoritative
  // report; the startup poll is the fallback.
  #watchName() {
    this._connection.signal_subscribe(
      "org.freedesktop.DBus",
      "org.freedesktop.DBus",
      "NameOwnerChanged",
      "/org/freedesktop/DBus",
      ENGINE_NAME,
      Gio.DBusSignalFlags.NONE,
      (connection, sender, path, iface, name, parameters) => {
        const [, , newOwner] = parameters.deepUnpack();
        this.#announce(newOwner !== null && newOwner !== "");
      },
    );
  }

  // One edge per change: DAEMON_UP/DAEMON_DOWN never fire twice in a row.
  #announce(up) {
    if (this._up === up) {
      return;
    }
    this._up = up;
    if (up) {
      console.info(LOG_PREFIX, "daemon up");
      this.emit(EngineSignal.DAEMON_UP);
    } else {
      console.debug(LOG_PREFIX, "daemon gone");
      this.emit(EngineSignal.DAEMON_DOWN);
    }
  }

  #subscribe(interfaceName, member, signal) {
    try {
      // sender, interface, member, object path, arg0, flags, callback, GJS
      // hides user_data and its destroy-notify closure.
      this._connection.signal_subscribe(
        null,
        interfaceName,
        member,
        ENGINE_PATH,
        null,
        Gio.DBusSignalFlags.NONE,
        (connection, sender, path, iface, name, parameters) => {
          let payload = [];
          try {
            // deepUnpack(): unpack() leaves every argument as a GLib.Variant,
            // and the JSON payload then reads as "[object variant of type "s"]".
            payload = parameters ? parameters.deepUnpack() : [];
          } catch (e) {
            payload = [];
          }
          if (name === "AudioChanged" && payload.length) {
            this.#cacheAudio(payload[0]);
          }
          this.emit(signal, payload);
        },
      );
    } catch (e) {
      console.warn(LOG_PREFIX, `${member} subscribe failed:`, e.message);
    }
  }

  // The header polls whether TTS is playing; the pushed state keeps that off the
  // bus (audioStatus() refreshes the same cache).
  #cacheAudio(raw) {
    try {
      const status = JSON.parse(raw);
      if (status && typeof status === "object") {
        this._audio = status;
      }
    } catch (e) {
      // a payload we cannot read is simply not a state update
    }
  }

  // -- lifecycle --

  available() {
    return this.nameOwner() !== null;
  }

  // Last reported by the watch and spawn path, free, where `available()` pays
  // a GetNameOwner call for the same answer.
  get up() {
    return this._up;
  }

  nameOwner() {
    if (this._connection === null) {
      return null;
    }
    try {
      const reply = this._connection.call_sync(
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "GetNameOwner",
        new GLib.Variant("(s)", [ENGINE_NAME]),
        null, // reply_type, GJS keeps it, unlike DBusProxy.call
        Gio.DBusCallFlags.NONE,
        SHORT_TIMEOUT,
        null,
      );
      return reply ? reply.deepUnpack()[0] : null;
    } catch (e) {
      if (this._lastPollError !== e.message) {
        this._lastPollError = e.message;
        console.debug(LOG_PREFIX, "GetNameOwner failed:", e.message);
      }
      return null;
    }
  }

  // Start the daemon (reusing one already on the bus) and watch for it, never
  // blocking the UI, so up/down arrive as signals.
  spawn() {
    if (this._connection === null) {
      return false;
    }
    if (this.available()) {
      this.#announce(true);
      return false;
    }
    const main = Engine.daemonMain();
    if (!main.query_exists(null)) {
      console.warn(LOG_PREFIX, `no daemon at ${main.get_path()}, audio off`);
      return false;
    }
    const now = GLib.get_monotonic_time();
    if (now - this._lastSpawn < 2 * GLib.TIME_SPAN_SECOND) {
      return false; // a respawn storm helps nobody
    }
    this._lastSpawn = now;

    // Bare: engine knowledge is pushed over Configure once held, so the daemon
    // is never built on a stale engine choice.
    const python = GLib.getenv("DOT_ENGINE_PYTHON") || "python3";
    const argv = [python, main.get_path()];
    try {
      this._child = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
    } catch (e) {
      console.error(LOG_PREFIX, "could not start the daemon:", e.message);
      return false;
    }
    this.#watchStartup(LONG_TIMEOUT);
    this.#watchExit();
    return true;
  }

  #watchStartup(remainingMs) {
    Utils.Timer.run(100, () => {
      if (this.available()) {
        this.#announce(true);
        return;
      }
      if (this._child === null) {
        return; // #watchExit already reported it
      }
      if (remainingMs <= 100) {
        console.warn(LOG_PREFIX, "daemon did not answer in time");
        this.#announce(false);
        return;
      }
      this.#watchStartup(remainingMs - 100);
    });
  }

  // One wait rather than a poll: GSubprocess reaps the child, and asking
  // get_if_exited() about a reaped one trips a GLib critical.
  #watchExit() {
    const child = this._child;
    child.wait_async(null, (proc, res) => {
      let status = "unknown";
      try {
        proc.wait_finish(res);
        status = proc.get_if_exited() ? proc.get_exit_status() : "signalled";
      } catch (e) {
        console.debug(LOG_PREFIX, "waiting for the daemon failed:", e.message);
      }
      if (this._child !== child) {
        return; // replaced, or this process is shutting down
      }
      this._child = null;
      console.warn(LOG_PREFIX, `daemon exited (${status}), audio off`);
      this.#announce(false);
    });
  }

  quit() {
    this.#call(INFO_INTERFACE, "Quit", null, SHORT_TIMEOUT);
  }

  destroy() {
    this._child = null;
    Engine.reset();
  }

  // -- calls --

  #call(interfaceName, method, parameters, timeout = SHORT_TIMEOUT) {
    if (this._connection === null) {
      return null;
    }
    try {
      const reply = this._connection.call_sync(
        ENGINE_NAME,
        ENGINE_PATH,
        interfaceName,
        method,
        parameters,
        null, // reply_type, GJS keeps it, unlike DBusProxy.call
        Gio.DBusCallFlags.NONE,
        timeout,
        null,
      );
      // deepUnpack(): every caller here wants the out-args as JS values (a JSON
      // string, a name owner); unpack() would hand back Variants instead.
      return reply ? reply.deepUnpack() : null;
    } catch (e) {
      console.debug(LOG_PREFIX, `${method} failed:`, e.message);
      return null;
    }
  }

  // A call whose reply is one JSON string, parsed, or the fallback.
  #jsonCall(
    interfaceName,
    method,
    parameters,
    fallback,
    timeout = SHORT_TIMEOUT,
  ) {
    const reply = this.#call(interfaceName, method, parameters, timeout);
    if (!reply || reply.length === 0) {
      return fallback;
    }
    try {
      return JSON.parse(reply[0]);
    } catch (e) {
      return fallback;
    }
  }

  // -- audio --

  configure(config) {
    const payload = new GLib.Variant("(s)", [JSON.stringify(config)]);
    this.#call(AUDIO_INTERFACE, "Configure", payload);
  }

  speak(text) {
    this.#call(AUDIO_INTERFACE, "Speak", new GLib.Variant("(s)", [text]));
  }

  stopPlayback() {
    this.#call(AUDIO_INTERFACE, "StopPlayback", null);
  }

  // The capture seam, not yet wired, kept because the contract exports them and
  // the mock probe drives them.
  startRecording() {
    this.#call(AUDIO_INTERFACE, "StartRecording", null);
  }

  stopRecording() {
    this.#call(AUDIO_INTERFACE, "StopRecording", null);
  }

  audioStatus() {
    const status = this.#jsonCall(AUDIO_INTERFACE, "AudioStatus", null, {});
    if (status && Object.keys(status).length) {
      this._audio = status;
    }
    return this._audio;
  }

  cachedAudioStatus() {
    return this._audio;
  }

  // -- info --

  engines() {
    return this.#jsonCall(INFO_INTERFACE, "Engines", null, [], LONG_TIMEOUT);
  }

  status() {
    return this.#jsonCall(INFO_INTERFACE, "Status", null, {}, LONG_TIMEOUT);
  }
}
