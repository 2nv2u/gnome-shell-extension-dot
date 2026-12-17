/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import { Runner } from "../desktop/runner.js";

const LOG_PREFIX = "dot-tools-system:";

// The journal, `journalctl`: the machine's own log, read back.
export class Logs {
  static MAX_LINES = 500;

  // The last `lines` entries, a `unit` filter and/or the `--user` journal. The
  // user journal reads without elevation; the system one needs the adm group, and
  // a refusal says so rather than answering empty.
  static async get(lines = 50, unit = "", user = false) {
    const wanted = Number(lines);
    const count =
      Number.isFinite(wanted) && wanted > 0 ? Math.min(wanted, Logs.MAX_LINES) : 50;
    const argv = ["journalctl", "-n", String(count), "--no-pager"];
    if (user) {
      argv.push("--user");
    }
    const name = String(unit || "").trim();
    if (name) {
      argv.push("-u", name);
    }
    const [ok, out, err] = Runner.run(argv);
    if (!ok) {
      console.warn(LOG_PREFIX, `journalctl refused: ${err || "no output"}`);
      const why = user
        ? "the user journal could not be read"
        : "the system journal needs the adm or systemd-journal group, or pass user";
      return `Error: journalctl could not run: ${err || why}`;
    }
    return out || "(the journal holds no matching entries)";
  }
}