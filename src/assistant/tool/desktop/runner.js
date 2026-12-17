/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";

// Runs a helper binary to completion (the mixer probes, df, kill).
export class Runner {
  // [ok, stdout, stderr], ok is false when the binary is missing, could not
  // run, or exited non-zero (so the caller can fall through to the next tool).
  static run(argv) {
    try {
      const proc = Gio.Subprocess.new(
        argv,
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
      );
      // GJS hands back [ok, stdout, stderr] or just the out params when it
      // signalled failure by throwing instead.
      const result = proc.communicate_utf8(null, null);
      const hasFlag = Array.isArray(result) && typeof result[0] === "boolean";
      const ok = hasFlag ? result[0] : true;
      const stdout = (hasFlag ? result[1] : result[0]) || "";
      const stderr = (hasFlag ? result[2] : result[1]) || "";
      return [ok && proc.get_successful(), stdout.trim(), stderr.trim()];
    } catch (e) {
      return [false, "", e.message];
    }
  }
}
