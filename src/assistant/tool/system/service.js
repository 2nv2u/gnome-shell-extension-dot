/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import { Runner } from "../desktop/runner.js";

const LOG_PREFIX = "dot-tools-system:";

const ACTIONS = ["start", "stop", "restart", "enable", "disable"];

// systemd units, `systemctl`: what services run, one in detail, and the act. The
// user units need no elevation; a system unit's act rides polkit, the desktop's
// own prompt, and a refusal says so.
export class Service {
  static ACTIONS = ACTIONS;

  // [{unit, load, active, sub, description}], the service list, optional filter.
  static list(user = false, filter = "") {
    const argv = ["systemctl", "list-units", "--type=service", "--all", "--no-pager", "--plain"];
    if (user) {
      argv.push("--user");
    }
    const [ok, out, err] = Runner.run(argv);
    if (!ok) {
      return `Error: systemctl could not list units: ${err || "no output"}`;
    }
    const needle = String(filter || "").trim().toLowerCase();
    const rows = [];
    for (const line of out.split("\n")) {
      const fields = line.trim().split(/\s+/);
      // A unit row carries a dotted name; the header and the tally do not.
      if (fields.length < 5 || !fields[0].includes(".")) {
        continue;
      }
      const unit = fields[0];
      if (needle && !unit.toLowerCase().includes(needle)) {
        continue;
      }
      rows.push({
        unit,
        load: fields[1],
        active: fields[2],
        sub: fields[3],
        description: fields.slice(4).join(" "),
      });
    }
    if (!rows.length) {
      return needle
        ? `(no service unit matches '${filter}')`
        : "(no service units listed)";
    }
    return JSON.stringify(rows, null, 2);
  }

  // One unit's `systemctl status`, the readable detail an admin reads.
  static get(unit, user = false) {
    const name = String(unit || "").trim();
    if (!name) {
      return "Error: service_get needs a unit, the name from service_list";
    }
    const argv = ["systemctl", "status", name, "--no-pager", "--full"];
    if (user) {
      argv.push("--user");
    }
    const [ok, out, err] = Runner.run(argv);
    if (!ok) {
      // A non-zero exit is normal here: `status` exits 3 when the unit is dead.
      return out || `Error: systemctl could not read ${name}: ${err || "no output"}`;
    }
    return out || `(no status for ${name})`;
  }

  // Start, stop, restart, enable or disable one unit.
  static act(unit, action, user = false) {
    const name = String(unit || "").trim();
    const act = String(action || "").trim().toLowerCase();
    if (!name) {
      return "Error: service_act needs a unit, the name from service_list";
    }
    if (!ACTIONS.includes(act)) {
      return `Error: action must be one of ${ACTIONS.join(", ")}`;
    }
    const argv = ["systemctl"];
    if (user) {
      argv.push("--user");
    }
    argv.push(act, name);
    const [ok, out, err] = Runner.run(argv);
    if (!ok) {
      const why = err || "the system refused, a system unit may need polkit";
      console.warn(LOG_PREFIX, `systemctl ${act} ${name} refused: ${why}`);
      return `Error: systemctl could not ${act} ${name}: ${why}`;
    }
    return `ok: ${act} ${name}${out ? `\n${out}` : ""}`;
  }
}