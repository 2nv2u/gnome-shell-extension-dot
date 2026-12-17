/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import { Runner } from "../desktop/runner.js";

// The storage devices, `lsblk`, and one device's capacity with `df`.
export class Storage {
  static COLUMNS = "NAME,SIZE,TYPE,MOUNTPOINT,FSTYPE,MODEL";

  // The flat device list, whole tree, children folded in beside their parent.
  static list() {
    const [ok, out, err] = Runner.run([
      "lsblk", "-J", "-b", "-o", Storage.COLUMNS,
    ]);
    if (!ok) {
      return `Error: lsblk could not run: ${err || "no output"}`;
    }
    let parsed;
    try {
      parsed = JSON.parse(out);
    } catch (e) {
      return `Error: lsblk answered nothing parseable: ${e.message}`;
    }
    const rows = [];
    for (const device of parsed.blockdevices || []) {
      Storage.#flatten(device, rows);
    }
    if (!rows.length) {
      return "(no storage devices listed)";
    }
    return JSON.stringify(rows, null, 2);
  }

  static #flatten(device, rows) {
    rows.push({
      name: device.name || "",
      size_bytes: device.size ?? null,
      type: device.type || "",
      mountpoint: device.mountpoint || "",
      fstype: device.fstype || "",
      model: device.model || "",
    });
    for (const child of device.children || []) {
      Storage.#flatten(child, rows);
    }
  }

  // One device's row and, when it is mounted, the filesystem's free space.
  static get(name) {
    const target = String(name || "").trim();
    if (!target) {
      return "Error: storage_get needs a device name, the one from storage_list";
    }
    const [ok, out, err] = Runner.run([
      "lsblk", "-J", "-b", "-o", Storage.COLUMNS, target,
    ]);
    if (!ok) {
      return `Error: lsblk could not read ${target}: ${err || "no output"}`;
    }
    let parsed;
    try {
      parsed = JSON.parse(out);
    } catch (e) {
      return `Error: lsblk answered nothing parseable: ${e.message}`;
    }
    const found = Storage.#find(parsed.blockdevices || [], target);
    if (!found) {
      return `(no storage device named '${target}')`;
    }
    const row = {
      name: found.name || "",
      size_bytes: found.size ?? null,
      type: found.type || "",
      mountpoint: found.mountpoint || "",
      fstype: found.fstype || "",
      model: found.model || "",
    };
    if (row.mountpoint) {
      const [dfOk, dfOut] = Runner.run(["df", "-h", row.mountpoint]);
      if (dfOk) {
        row.filesystem = dfOut;
      }
    }
    return JSON.stringify(row, null, 2);
  }

  static #find(devices, name) {
    for (const device of devices) {
      if ((device.name || "") === name) {
        return device;
      }
      const child = Storage.#find(device.children || [], name);
      if (child) {
        return child;
      }
    }
    return null;
  }
}