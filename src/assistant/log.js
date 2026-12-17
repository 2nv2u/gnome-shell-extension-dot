/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The app's own log writer: MESSAGE/WARN/ERROR always, INFO with -v, DEBUG with
// -vv, GLib's default drops them for a shell-launched app.

import GLib from "gi://GLib";

export class Log {
  // -v / -vv on the command line, taken out of argv by Launch.popFlags. The
  // ladder: nothing adds WARN/ERROR/MESSAGE only, -v adds INFO, -vv adds DEBUG.
  static verbose = 0;

  static shows(level) {
    const flags = GLib.LogLevelFlags;
    if ((level & flags.LEVEL_DEBUG) !== 0) {
      return Log.verbose > 1;
    }
    if ((level & flags.LEVEL_INFO) !== 0) {
      return Log.verbose > 0;
    }
    // MESSAGE joins the always-on levels: the one level the extension has
    // without G_MESSAGES_DEBUG, so both processes report on one channel.
    return true; // MESSAGE, WARNING, CRITICAL, ERROR: always
  }

  // Called from the entry point, before anything else gets to log.
  static install() {
    if (typeof GLib.log_set_writer_func !== "function") {
      return; // older GJS: the default writer, and G_MESSAGES_DEBUG, it is
    }
    GLib.log_set_writer_func((level, fields) => {
      if (Log.shows(level)) {
        // print, not console.*: the console is what runs through this writer.
        // A writer that throws is a GLib recursion, and recursion is an abort.
        try {
          print(
            `${Log.#stamp()} ${Log.#level(level)} ${Log.#text(fields, "MESSAGE")}`,
          );
        } catch (e) {
          // the line is lost, the process is not
        }
      }
      // A GLib-level error still aborts the way GLib expects.
      return (level & GLib.LogLevelFlags.LEVEL_ERROR) !== 0
        ? GLib.LogWriterOutput.UNHANDLED
        : GLib.LogWriterOutput.HANDLED;
    });
  }

  // A log field is a string, or the bytes of one, GJS hands over both.
  static #text(fields, key) {
    const value = fields ? fields[key] : null;
    if (value === null || value === undefined) {
      return "";
    }
    if (value instanceof Uint8Array) {
      return new TextDecoder().decode(value);
    }
    return `${value}`;
  }

  static #level(level) {
    const flags = GLib.LogLevelFlags;
    if ((level & (flags.LEVEL_ERROR | flags.LEVEL_CRITICAL)) !== 0) {
      return "ERROR";
    }
    if ((level & flags.LEVEL_WARNING) !== 0) {
      return "WARN ";
    }
    if ((level & flags.LEVEL_DEBUG) !== 0) {
      return "DEBUG";
    }
    if ((level & flags.LEVEL_MESSAGE) !== 0) {
      return "MSG  ";
    }
    return "INFO ";
  }

  static #stamp() {
    const now = GLib.DateTime.new_now_local();
    const millis = `${now.get_microsecond()}`.padStart(6, "0").slice(0, 3);
    return `${now.format("%H:%M:%S")}.${millis}`;
  }
}
