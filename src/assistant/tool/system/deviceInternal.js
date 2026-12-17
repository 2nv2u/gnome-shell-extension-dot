/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import { Runner } from "../desktop/runner.js";

// The hardware installed inside the machine, read off the internal bus: `lspci`
// lists the PCI devices — graphics, controllers, bridges — and one slot in detail.
export class DeviceInternal {
  // [{slot, class, description}], the plain `lspci` lines parsed.
  static list() {
    const [ok, out, err] = Runner.run(["lspci"]);
    if (!ok) {
      return `Error: lspci could not run: ${err || "no PCI listing"}`;
    }
    const rows = [];
    for (const line of out.split("\n")) {
      // `00:1f.3 Audio device: Intel …` — the class is what precedes the colon.
      const match = line.trim().match(/^(\S+)\s+([^:]+):\s*(.*)$/);
      if (!match) {
        continue;
      }
      rows.push({
        slot: match[1],
        class: match[2].trim(),
        description: match[3].trim(),
      });
    }
    if (!rows.length) {
      return "(no internal PCI devices listed)";
    }
    return JSON.stringify(rows, null, 2);
  }

  // One slot's full detail and the kernel driver behind it, `lspci -v -k -s`.
  static get(slot) {
    const name = String(slot || "").trim();
    if (!name) {
      return (
        "Error: device_internal_get needs a slot, " +
        "the address from device_internal_list"
      );
    }
    const [ok, out, err] = Runner.run(["lspci", "-v", "-k", "-s", name]);
    if (!ok) {
      return `Error: lspci could not read slot ${name}: ${err || "no detail"}`;
    }
    return out || `(no detail for ${name})`;
  }
}