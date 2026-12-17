/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";

import { DesktopValues } from "./values.js";

// Installed applications and URIs (Gio.AppInfo).
export class AppCatalog {
  // Visible desktop applications: [{id, name, description}, ...].
  static rows() {
    const rows = [];
    for (const info of Gio.AppInfo.get_all()) {
      if (!info.should_show()) {
        continue;
      }
      const appId = info.get_id() || "";
      const name = info.get_display_name() || appId;
      if (!appId && !name) {
        continue;
      }
      rows.push({
        id: appId,
        name,
        description: info.get_description() || "",
      });
    }
    rows.sort((a, b) =>
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    );
    return rows;
  }

  static find(key) {
    key = String(key || "").trim();
    if (!key) {
      return null;
    }
    // Gio.AppInfo has no find_by_id, the id is looked up in the app list.
    const all = Gio.AppInfo.get_all();
    const wanted = key.toLowerCase();
    const asId = wanted.endsWith(".desktop") ? wanted : `${wanted}.desktop`;
    for (const candidate of all) {
      if ((candidate.get_id() || "").toLowerCase() === asId) {
        return candidate;
      }
    }
    for (const candidate of all) {
      if ((candidate.get_display_name() || "").toLowerCase() === wanted) {
        return candidate;
      }
    }
    return null;
  }

  static search(query = "", limit = 15) {
    let rows = AppCatalog.rows();
    const needle = String(query || "")
      .trim()
      .toLowerCase();
    if (needle) {
      rows = rows.filter((row) =>
        `${row.id} ${row.name} ${row.description}`
          .toLowerCase()
          .includes(needle),
      );
    }
    if (!rows.length) {
      return `(no application matches '${query}')`;
    }
    return JSON.stringify(
      rows.slice(0, DesktopValues.limit(limit, 15, 50)),
      null,
      2,
    );
  }

  // Reap a spawned child so it does not linger as a zombie.
  static #reap(proc, result) {
    try {
      proc.wait_finish(result);
    } catch (e) {
      // the exit status is not interesting here
    }
  }

  // A wrong desktop id is the most common failure, naming what is installed
  // turns the next round into the right call instead of another guess.
  static #near(key) {
    const parts = String(key)
      .toLowerCase()
      .replace(/\.desktop$/, "")
      .split(/[._\-\s]/)
      .filter((part) => part.length > 2);
    const hits = [];
    for (const row of AppCatalog.rows()) {
      const text = `${row.id} ${row.name}`.toLowerCase();
      if (parts.some((part) => text.includes(part)) && !hits.includes(row.id)) {
        hits.push(row.id);
      }
    }
    return hits.slice(0, 3);
  }

  static launch(desktopId = "", app = "", args = null) {
    const key = desktopId || app;
    const info = AppCatalog.find(key);
    if (info === null) {
      const near = AppCatalog.#near(key);
      return near.length
        ? `Error: no application '${key}': did you mean ${near.join(", ")}?`
        : `Error: no application '${key}': app_search lists the names`;
    }
    try {
      if (args && args.length) {
        const executable = info.get_executable();
        if (executable) {
          const proc = Gio.Subprocess.new(
            [executable, ...args.map(String)],
            Gio.SubprocessFlags.NONE, // inherit the descriptors, no pipes
          );
          proc.wait_async(null, (p, res) => AppCatalog.#reap(p, res));
        } else if (!info.launch([], null)) {
          return `Error: ${info.get_display_name()} did not start`;
        }
      } else if (!info.launch([], null)) {
        return `Error: ${info.get_display_name()} did not start`;
      }
      return `Launched ${info.get_display_name()}`;
    } catch (e) {
      return `Error launching '${key}': ${e.message}`;
    }
  }

  static openUri(uri = "") {
    const target = String(uri || "").trim();
    if (!target) {
      return "Error: uri is required";
    }
    try {
      Gio.AppInfo.launch_default_for_uri(target, null);
      return `Opened ${target}`;
    } catch (e) {
      return `Error opening '${target}': ${e.message}`;
    }
  }
}
