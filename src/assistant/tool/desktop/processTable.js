/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import * as Utils from "../../../extension/utils.js";
import { Resources } from "./resources.js";
import { Runner } from "./runner.js";
import { DesktopValues } from "./values.js";

const LOG_PREFIX = "dot-tools-desktop:";

// Per-process cpu/memory (like the Resources app) and signalling.
export class ProcessTable {
  static SIGNALS = ["TERM", "KILL", "HUP"];
  static _appByExec = null;
  static _userNames = null;
  static _selfPid = 0;

  // {executable basename: desktop id}, cached, best-effort app mapping.
  static appByExec() {
    if (ProcessTable._appByExec === null) {
      const mapping = {};
      try {
        for (const info of Gio.AppInfo.get_all()) {
          const executable = GLib.path_get_basename(
            info.get_executable() || "",
          );
          if (executable && !(executable in mapping)) {
            mapping[executable] = info.get_id() || "";
          }
        }
      } catch (e) {
        console.debug(LOG_PREFIX, "app mapping failed:", e.message);
      }
      ProcessTable._appByExec = mapping;
    }
    return ProcessTable._appByExec;
  }

  // uid -> login name, from /etc/passwd (pwd has no GJS binding).
  static userNames() {
    if (ProcessTable._userNames === null) {
      const names = new Map();
      const text = Resources.readText("/etc/passwd") || "";
      for (const line of text.split("\n")) {
        const fields = line.split(":");
        if (fields.length >= 3) {
          const uid = parseInt(fields[2], 10);
          if (!Number.isNaN(uid)) {
            names.set(uid, fields[0]);
          }
        }
      }
      ProcessTable._userNames = names;
    }
    return ProcessTable._userNames;
  }

  static selfPid() {
    if (ProcessTable._selfPid === 0) {
      const stat = Resources.readText("/proc/self/stat") || "";
      ProcessTable._selfPid = parseInt(stat.split(" ")[0], 10) || 0;
    }
    return ProcessTable._selfPid;
  }

  // pid -> row for every readable process (vanishing pids are skipped).
  static snapshot() {
    const rows = new Map();
    const entries = Resources.listDir("/proc");
    if (entries === null) {
      return rows;
    }
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) {
        continue;
      }
      const pid = parseInt(entry, 10);
      const comm = Resources.readText(`/proc/${pid}/comm`);
      const cmdline = Resources.readText(`/proc/${pid}/cmdline`);
      const status = Resources.readText(`/proc/${pid}/status`);
      const stat = Resources.readText(`/proc/${pid}/stat`);
      if (comm === null || status === null || stat === null) {
        continue;
      }
      // comm is parenthesised and may contain spaces, split after the last ')'.
      const fields = stat.slice(stat.lastIndexOf(")") + 1).split(/\s+/);
      let ticks = 0;
      if (fields.length > 12) {
        const utime = parseInt(fields[11], 10);
        const stime = parseInt(fields[12], 10);
        ticks =
          (Number.isNaN(utime) ? 0 : utime) + (Number.isNaN(stime) ? 0 : stime);
      }
      let uid = null;
      let state = "";
      let rssKb = 0;
      for (const line of status.split("\n")) {
        if (line.startsWith("Uid:")) {
          uid = parseInt(line.split(/\s+/)[1], 10);
        } else if (line.startsWith("State:")) {
          state = line.split(/\s+/)[1] || "";
        } else if (line.startsWith("VmRSS:")) {
          rssKb = parseInt(line.split(/\s+/)[1], 10) || 0;
        }
      }
      const command = (cmdline || "").replace(/\0/g, " ").trim();
      let user = "";
      if (uid !== null && !Number.isNaN(uid)) {
        user = ProcessTable.userNames().get(uid) || String(uid);
      }
      const name = comm.trim() || command.split(/\s+/)[0] || "";
      rows.set(pid, {
        pid,
        name,
        app: ProcessTable.appByExec()[name] || "",
        user,
        state,
        rss_mb: Resources.mb(rssKb * 1024),
        ticks,
        cmd: command.slice(0, 120),
      });
    }
    return rows;
  }

  // Processes with cpu% measured over the sample window.
  static async list(filter = "", limit = 30, sort = "cpu") {
    const before = new Map();
    for (const [pid, row] of ProcessTable.snapshot()) {
      before.set(pid, row.ticks);
    }
    await Utils.Timer.sleep(Resources.SAMPLE_WINDOW);
    const snapshot = ProcessTable.snapshot();
    const memTotal = Resources.meminfo().MemTotal || 0;

    const needle = String(filter || "")
      .trim()
      .toLowerCase();
    const rows = [];
    for (const row of snapshot.values()) {
      if (needle && !`${row.name} ${row.cmd}`.toLowerCase().includes(needle)) {
        continue;
      }
      const previous = before.has(row.pid) ? before.get(row.pid) : row.ticks;
      const delta = row.ticks - previous;
      const seconds = Resources.SAMPLE_WINDOW / 1000;
      row.cpu_percent = Resources.round(
        (100.0 * delta) / seconds / Resources.CLK_TCK,
        1,
      );
      row.mem_percent = memTotal
        ? Math.round(((100.0 * row.rss_mb * Resources.MB) / memTotal) * 10) / 10
        : 0.0;
      rows.push(row);
    }

    if (!rows.length) {
      return `(no process matches '${filter}')`;
    }
    const key =
      String(sort || "").toLowerCase() === "mem" ? "rss_mb" : "cpu_percent";
    rows.sort((a, b) => b[key] - a[key]);
    for (const row of rows) {
      delete row.ticks;
    }
    return JSON.stringify(
      rows.slice(0, DesktopValues.limit(limit, 30, 200)),
      null,
      2,
    );
  }

  static kill(pid = null, name = "", signal = "TERM") {
    const sig = String(signal || "TERM").toUpperCase();
    if (!ProcessTable.SIGNALS.includes(sig)) {
      return "Error: signal must be TERM, KILL or HUP";
    }
    let targets = [];
    if (pid !== null && pid !== undefined) {
      const parsed = parseInt(pid, 10);
      if (Number.isNaN(parsed)) {
        return "Error: pid must be an integer";
      }
      targets = [parsed];
    } else if (name) {
      const snapshot = ProcessTable.snapshot();
      const exact = [];
      const partial = [];
      for (const [target, row] of snapshot) {
        if (row.name === name) {
          exact.push(target);
        } else if (row.cmd.toLowerCase().includes(name.toLowerCase())) {
          partial.push(target);
        }
      }
      targets = exact.length ? exact : partial;
      if (!targets.length) {
        return `(no process named '${name}')`;
      }
      if (targets.length > 20) {
        return (
          `Refusing to signal ${targets.length} processes matching '${name}', ` +
          "pass a pid from process_list instead"
        );
      }
    } else {
      return "Error: pid or name is required";
    }

    const killed = [];
    const failed = [];
    for (const target of targets) {
      // Never touch init, or ourselves (the assistant would die mid-call).
      if (target === 0 || target === 1 || target === ProcessTable.selfPid()) {
        failed.push(`${target}: refused`);
        continue;
      }
      const [ok, , err] = Runner.run(["kill", `-${sig}`, String(target)]);
      if (ok) {
        killed.push(String(target));
      } else {
        failed.push(`${target}: ${err || "failed"}`);
      }
    }
    const parts = [];
    if (killed.length) {
      parts.push(`Sent ${sig} to ${killed.join(", ")}`);
    }
    if (failed.length) {
      parts.push(`failed: ${failed.join("; ")}`);
    }
    return parts.join("\n") || "ok";
  }
}
