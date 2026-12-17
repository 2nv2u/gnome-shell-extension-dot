/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import { Runner } from "../desktop/runner.js";

// The devices attached to the machine over four generic doors: USB (`lsusb`),
// Thunderbolt (`boltctl`, GNOME's own), Bluetooth (`bluetoothctl`) and printers
// (`lpstat`, CUPS). A section whose binary is absent is left out, never an error.
export class DeviceExternal {
  static KINDS = ["usb", "thunderbolt", "bluetooth", "printer"];

  static list() {
    const sections = {};
    const usb = Runner.run(["lsusb"]);
    if (usb[0]) {
      sections.usb = DeviceExternal.#usbRows(usb[1]);
    }
    const bolt = Runner.run(["boltctl", "list"]);
    if (bolt[0]) {
      sections.thunderbolt = bolt[1].trim();
    }
    const bt = Runner.run(["bluetoothctl", "devices"]);
    if (bt[0]) {
      sections.bluetooth = DeviceExternal.#btRows(bt[1]);
    }
    const lp = Runner.run(["lpstat", "-p"]);
    if (lp[0]) {
      sections.printers = DeviceExternal.#printerRows(lp[1]);
    }
    if (!Object.keys(sections).length) {
      return (
        "Error: no attached-device listing answered, lsusb, boltctl, " +
        "bluetoothctl and lpstat are all absent"
      );
    }
    return JSON.stringify(sections, null, 2);
  }

  static #usbRows(out) {
    const rows = [];
    for (const line of out.split("\n")) {
      const match = line
        .trim()
        .match(/^Bus\s+(\d+)\s+Device\s+(\d+):\s+ID\s+([\da-fA-F:]+)\s*(.*)$/);
      if (match) {
        rows.push({
          bus: Number(match[1]),
          device: Number(match[2]),
          id: match[3],
          description: match[4].trim(),
        });
      }
    }
    return rows;
  }

  static #btRows(out) {
    const rows = [];
    for (const line of out.split("\n")) {
      const match = line.trim().match(/^Device\s+([\da-fA-F:]+)\s+(.*)$/);
      if (match) {
        rows.push({ address: match[1], name: match[2].trim() });
      }
    }
    return rows;
  }

  static #printerRows(out) {
    const rows = [];
    for (const line of out.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("printer ")) {
        continue;
      }
      const fields = trimmed.split(/\s+/);
      rows.push({ name: fields[1] || "", status: fields.slice(2).join(" ") });
    }
    return rows;
  }

  // One device's detail. A `kind` picks the door; left out, the name is searched
  // across the listings and the matching rows answered.
  static get(name, kind = "") {
    const target = String(name || "").trim();
    if (!target) {
      return (
        "Error: device_external_get needs a device name, " +
        "the one from device_external_list"
      );
    }
    const k = String(kind || "").trim().toLowerCase();
    if (k) {
      if (!DeviceExternal.KINDS.includes(k)) {
        return `Error: kind must be one of ${DeviceExternal.KINDS.join(", ")}`;
      }
      return DeviceExternal.#detail(k, target);
    }
    const listing = JSON.parse(DeviceExternal.list());
    const hits = [];
    for (const [section, value] of Object.entries(listing)) {
      const kind = section === "printers" ? "printer" : section;
      for (const row of Array.isArray(value) ? value : []) {
        const text = JSON.stringify(row).toLowerCase();
        if (text.includes(target.toLowerCase())) {
          hits.push({ kind, ...row });
        }
      }
      if (typeof value === "string" && value.toLowerCase().includes(target.toLowerCase())) {
        hits.push({ kind, raw: value });
      }
    }
    if (!hits.length) {
      return `(no attached device matches '${name}')`;
    }
    return JSON.stringify(hits, null, 2);
  }

  static #detail(kind, target) {
    if (kind === "bluetooth") {
      return DeviceExternal.#run(["bluetoothctl", "info", target]);
    }
    if (kind === "printer") {
      return DeviceExternal.#run(["lpstat", "-p", target]);
    }
    if (kind === "thunderbolt") {
      return DeviceExternal.#run(["boltctl", "info", target]);
    }
    // USB: the listing row, full descriptors would need root.
    const [ok, out] = Runner.run(["lsusb"]);
    if (!ok) {
      return `Error: lsusb could not run`;
    }
    const rows = DeviceExternal.#usbRows(out).filter(
      (row) => row.id.toLowerCase().includes(target.toLowerCase()) ||
        row.description.toLowerCase().includes(target.toLowerCase()),
    );
    return rows.length
      ? JSON.stringify(rows, null, 2)
      : `(no USB device matches '${target}')`;
  }

  static #run(argv) {
    const [ok, out, err] = Runner.run(argv);
    if (!ok) {
      return `Error: ${argv[0]} could not run: ${err || "no output"}`;
    }
    return out || "(nothing answered)";
  }
}