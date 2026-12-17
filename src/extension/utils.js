/* =============================================================================================================
	Dot
================================================================================================================

	GJS utilities - Timer, Emitter, Promisify, and i18n fallback
	translations.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Gdk from "gi://Gdk?version=4.0";
import Gtk from "gi://Gtk?version=4.0";

const Signals = imports.signals;

const LOG_PREFIX = "dot-utils:";

// I18N class with fallback translations when gettext returns the key
export class I18N {
  #data;
  #file;
  #gettext;

  constructor(extension, gettext) {
    if (I18N._instance) return I18N._instance;
    I18N._instance = this;

    this.#gettext = gettext;
    this.#file = Gio.File.new_for_path(
      extension.path + "/locale/fallback.json",
    );
  }

  gettext(str) {
    if (!this.#data) {
      // Optional fallback: gettext's answer stands without it, so a missing
      // file is not an error worth the journal.
      if (this.#file.query_exists(null)) {
        try {
          const stream = this.#file.read(null);
          const dataStream = Gio.DataInputStream.new(stream);
          const contents = dataStream.read_until("", null).toString();
          stream.close(null);
          this.#data = JSON.parse(contents);
        } catch (e) {
          console.error(
            LOG_PREFIX,
            "error loading fallback translations",
            e.message,
          );
        }
      }
      this.#data = this.#data || {};
    }
    return this.#data[str] || str;
  }

  // Request key and supply key, values pairs to be replaced in the translation
  _(str, ...args) {
    let translated = this.#gettext(str);
    if (translated === str) translated = this.gettext(str);
    for (let i = 0; i < args.length; i += 2) {
      translated = translated.replace(args[i], args[i + 1]);
    }
    return translated;
  }

  // Release the singleton resources when the window that holds it closes
  destroy() {
    if (I18N._instance === this) I18N._instance = null;
    this.#data = null;
    this.#file = null;
  }
}

// The theme is per-process and knows Dot's own glyphs only where this process
// registered the zip's icons/ directory.
export class Icons {
  // The prefs window hands over its own display, the app draws on the default.
  static register(dir, display = Gdk.Display.get_default()) {
    if (!display) {
      console.warn(
        LOG_PREFIX,
        "no display, the icons directory is not registered",
      );
      return;
    }
    Gtk.IconTheme.get_for_display(display).add_search_path(dir);
  }
}

export class Timer {
  static _timers = new Set();

  static run(
    timeout,
    callback,
    recurring = false,
    priority = GLib.PRIORITY_DEFAULT,
  ) {
    return new Timer(timeout, recurring, priority).run(callback);
  }

  static destroy() {
    for (let timer of Timer._timers) timer.destroy();
    Timer._timers.clear();
  }

  // Awaitable pause for async callers (tool sampling, stream backoff): a Timer
  // on the class, so `Timer.destroy()` still reaches it on teardown.
  static sleep(ms) {
    return new Promise((resolve) => Timer.run(ms, resolve));
  }

  #timeout;
  #recurring;
  #priority;
  #source;

  constructor(
    timeout,
    recurring = false,
    priority = GLib.PRIORITY_DEFAULT_IDLE,
  ) {
    Timer._timers.add(this);
    this.#timeout = timeout;
    this.#recurring = recurring;
    this.#priority = priority;
  }

  run(
    callback,
    timeout = this.#timeout,
    recurring = this.#recurring,
    priority = this.#priority,
  ) {
    this.cancel();
    this.#run(callback, timeout, recurring, priority);
  }

  #run(callback, timeout, recurring, priority) {
    if (this.#source) {
      this.#source.destroy();
    }
    this.#source = GLib.timeout_source_new(timeout);
    this.#source.set_priority(priority);
    this.#source.set_callback(() => {
      try {
        const ret = callback();
        if (ret instanceof Promise) {
          ret.catch((error) =>
            console.error(LOG_PREFIX, "timer callback error", error),
          );
        }
      } catch (error) {
        console.error(LOG_PREFIX, "timer callback error", error);
      }
      if (recurring) {
        this.#run(callback, timeout, recurring, priority);
      } else {
        return GLib.SOURCE_REMOVE;
      }
    });
    this.#source.attach(null);
  }

  cancel() {
    if (this.#source) {
      this.#source.destroy();
      this.#source = null;
    }
  }

  destroy() {
    if (Timer._timers.has(this)) {
      Timer._timers.delete(this);
      this.cancel();
    }
  }
}

export class Emitter {}
Signals.addSignalMethods(Emitter.prototype);

// GJS does not promisify introspected async methods, and the callback counts
// as a required C argument; ARMED records what is armed.
const ARMED = new Map();

export class Promisify {
  static ensure(entries) {
    for (const [proto, start, finish] of entries) {
      const armed = ARMED.get(proto) || new Set();
      if (armed.has(start)) {
        continue;
      }
      armed.add(start);
      ARMED.set(proto, armed);
      try {
        Gio._promisify(proto, start, finish);
      } catch (e) {
        console.warn(LOG_PREFIX, `could not promisify '${start}':`, e.message);
      }
    }
  }
}
