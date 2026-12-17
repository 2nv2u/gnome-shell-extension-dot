/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import GLib from "gi://GLib";

import { Resources } from "../desktop/resources.js";
import { Mixer } from "../desktop/mixer.js";
import { SessionBus } from "../desktop/sessionBus.js";
import { SettingsStore } from "../desktop/settingsStore.js";
import { Runner } from "../desktop/runner.js";

// The machine's state in one read: the Resources numbers, temperatures and fan
// speeds off sysfs, the system's own identity, beside the session settings and
// the shell extras the old `system_state` carried.
export class SystemState {
  // Thermal zones and hwmon sensors, millidegrees read as degrees Celsius.
  static temperatures() {
    const rows = [];
    for (const zone of Resources.listDir("/sys/class/thermal") || []) {
      if (!zone.startsWith("thermal_zone")) {
        continue;
      }
      const temp = Resources.readInt(`/sys/class/thermal/${zone}/temp`);
      if (temp === null) {
        continue;
      }
      const type = (
        Resources.readText(`/sys/class/thermal/${zone}/type`) || ""
      ).trim();
      rows.push({ zone, type, temp_c: SystemState.#celsius(temp) });
    }
    for (const chip of Resources.listDir("/sys/class/hwmon") || []) {
      if (!chip.startsWith("hwmon")) {
        continue;
      }
      const base = `/sys/class/hwmon/${chip}`;
      const name = (Resources.readText(`${base}/name`) || "").trim();
      for (const entry of Resources.listDir(base) || []) {
        if (!/^temp\d+_input$/.test(entry)) {
          continue;
        }
        const temp = Resources.readInt(`${base}/${entry}`);
        if (temp === null) {
          continue;
        }
        const label = (
          Resources.readText(`${base}/${entry.replace("_input", "_label")}`) ||
          ""
        ).trim();
        rows.push({
          chip: name || chip,
          sensor: label || entry,
          temp_c: SystemState.#celsius(temp),
        });
      }
    }
    return rows;
  }

  // Fan speeds off hwmon, where the machine exposes them; many do not, and an
  // absent fan is left out rather than guessed at.
  static fans() {
    const rows = [];
    for (const chip of Resources.listDir("/sys/class/hwmon") || []) {
      if (!chip.startsWith("hwmon")) {
        continue;
      }
      const base = `/sys/class/hwmon/${chip}`;
      const name = (Resources.readText(`${base}/name`) || "").trim();
      for (const entry of Resources.listDir(base) || []) {
        if (!/^fan\d+_input$/.test(entry)) {
          continue;
        }
        const rpm = Resources.readInt(`${base}/${entry}`);
        if (rpm === null) {
          continue;
        }
        rows.push({ chip: name || chip, fan: entry, rpm });
      }
    }
    return rows;
  }

  static systemInfo() {
    const info = {
      hostname: GLib.get_host_name(),
      kernel: (Resources.readText("/proc/sys/kernel/osrelease") || "").trim(),
    };
    for (const line of (Resources.readText("/etc/os-release") || "").split("\n")) {
      if (line.startsWith("PRETTY_NAME=")) {
        info.os = line.slice("PRETTY_NAME=".length).replace(/^"|"$/g, "");
      }
    }
    const [ok, arch] = Runner.run(["uname", "-m"]);
    if (ok) {
      info.arch = arch;
    }
    return info;
  }

  // The session settings half, read off the same daemons quick settings writes.
  static settingsSnapshot() {
    const [volume, muted] = Mixer.volume();
    const wifi = SessionBus.propGet(SessionBus.NM, "WirelessEnabled");
    const wwan = SessionBus.propGet(SessionBus.NM, "WwanEnabled");
    const bluetooth = SessionBus.propGet(SessionBus.BLUEZ, "Powered");
    const radios = [wifi, wwan].filter((value) => value !== null);
    return {
      volume,
      muted,
      brightness: SettingsStore.getDouble(
        "org.gnome.settings-daemon.plugins.power",
        "percentage-brightness",
      ),
      night_light: SettingsStore.getBoolean(
        "org.gnome.settings-daemon.plugins.color",
        "night-light-enabled",
      ),
      dnd: !SettingsStore.getBoolean(
        "org.gnome.desktop.notifications",
        "show-banners",
      ),
      wifi,
      bluetooth,
      // GNOME has no airplane-mode switch: it means "every radio off".
      airplane: radios.length > 0 && radios.every((value) => !value),
    };
  }

  // The full read, counters sampled twice, beside the identity and the session.
  static async snapshot() {
    const snapshot = {
      resources: await Resources.snapshot(),
      temperatures: SystemState.temperatures(),
      fans: SystemState.fans(),
      system: SystemState.systemInfo(),
      settings: SystemState.settingsSnapshot(),
    };
    const battery = SessionBus.battery();
    if (battery !== null) {
      snapshot.battery = battery;
    }
    // Shell-backed extras, only when the extension's shell control is up.
    const workspaces = await SessionBus.shellJson("workspace", {
      action: "list",
    });
    if (workspaces !== null) {
      snapshot.workspace = workspaces;
    }
    const active = await SessionBus.shellJson("active_window");
    if (active !== null) {
      snapshot.active_window = active;
    }
    return JSON.stringify(snapshot, null, 2);
  }

  static #celsius(milli) {
    return Math.round((milli / 1000) * 10) / 10;
  }
}