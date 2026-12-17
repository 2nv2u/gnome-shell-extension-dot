/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import * as Utils from "../../../extension/utils.js";
import { Runner } from "./runner.js";

// The Resources-app numbers, /proc + /sys reads, sampled twice.
export class Resources {
  // Counter reads are spaced by this so rates (CPU%, net and disk
  // throughput) are measured instead of cumulative since boot.
  static SAMPLE_WINDOW = 250; // ms
  static CLK_TCK = 100; // Linux USER_HZ; GLib has no sysconf
  static MB = 1024 * 1024;
  static DISK_KEEP = /^(sd[a-z]+|nvme\d+n\d+|mmcblk\d+|vd[a-z]+|xvd[a-z]+)$/;

  static readText(path) {
    try {
      const result = Gio.File.new_for_path(path).load_contents(null);
      const bytes = Array.isArray(result)
        ? typeof result[0] === "boolean"
          ? result[1]
          : result[0]
        : result;
      return new TextDecoder().decode(bytes);
    } catch (e) {
      return null;
    }
  }

  static readInt(path) {
    const text = Resources.readText(path);
    if (text === null) {
      return null;
    }
    const parsed = parseInt(text.trim(), 10);
    return Number.isNaN(parsed) ? null : parsed;
  }

  static listDir(path) {
    try {
      const enumerator = Gio.File.new_for_path(path).enumerate_children(
        "standard::name",
        Gio.FileQueryInfoFlags.NONE,
        null,
      );
      const names = [];
      let info = enumerator.next_file(null);
      while (info !== null) {
        names.push(info.get_name());
        info = enumerator.next_file(null);
      }
      return names;
    } catch (e) {
      return null;
    }
  }

  static mb(value) {
    return Math.round((value / Resources.MB) * 10) / 10;
  }

  static round(value, digits) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  static gb(value) {
    return Math.round((value / 1024 / 1024 / 1024) * 10) / 10;
  }

  // [(busy, total) per cpu line], aggregate first, /proc/stat jiffies.
  static cpuJiffies() {
    const lines = [];
    const text = Resources.readText("/proc/stat") || "";
    for (const line of text.split("\n")) {
      if (!line.startsWith("cpu")) {
        break;
      }
      const values = line
        .split(/\s+/)
        .slice(1)
        .map((v) => parseInt(v, 10));
      const idle = values.slice(3, 5).reduce((sum, v) => sum + (v || 0), 0);
      const total = values.reduce((sum, v) => sum + (v || 0), 0);
      lines.push([total - idle, total]);
    }
    return lines;
  }

  // Busy percent per cpu line from two jiffies samples.
  static percentages(before, after) {
    const percents = [];
    for (let i = 0; i < Math.min(before.length, after.length); i++) {
      const [busyA, totalA] = before[i];
      const [busyB, totalB] = after[i];
      const delta = totalB - totalA;
      const busy = delta > 0 ? (100.0 * (busyB - busyA)) / delta : 0.0;
      percents.push(Math.round(busy * 10) / 10);
    }
    return percents;
  }

  static loadAverage() {
    const text = Resources.readText("/proc/loadavg");
    if (text === null) {
      return [];
    }
    return text
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .map((value) => Math.round(parseFloat(value) * 100) / 100);
  }

  static meminfo() {
    const info = {};
    const text = Resources.readText("/proc/meminfo") || "";
    for (const line of text.split("\n")) {
      const colon = line.indexOf(":");
      if (colon < 0) {
        continue;
      }
      const key = line.slice(0, colon).trim();
      const number = line
        .slice(colon + 1)
        .trim()
        .split(/\s+/);
      if (number[0]) {
        info[key] = parseInt(number[0], 10) * 1024; // kB -> bytes
      }
    }
    return info;
  }

  // {interface: [rx_bytes, tx_bytes]}, loopback excluded.
  static netCounters() {
    const counters = {};
    const base = "/sys/class/net";
    const interfaces = Resources.listDir(base);
    if (interfaces === null) {
      return counters;
    }
    for (const iface of interfaces) {
      if (iface === "lo") {
        continue;
      }
      const rx = Resources.readInt(`${base}/${iface}/statistics/rx_bytes`);
      const tx = Resources.readInt(`${base}/${iface}/statistics/tx_bytes`);
      if (rx !== null && tx !== null) {
        counters[iface] = [rx, tx];
      }
    }
    return counters;
  }

  // {device: [read_bytes, write_bytes]}, whole disks, no partitions.
  static diskCounters() {
    const counters = {};
    const text = Resources.readText("/proc/diskstats");
    if (text === null) {
      return counters;
    }
    for (const line of text.split("\n")) {
      const fields = line.split(/\s+/).filter((f) => f);
      if (fields.length < 10 || !Resources.DISK_KEEP.test(fields[2])) {
        continue;
      }
      counters[fields[2]] = [
        parseInt(fields[5], 10) * 512,
        parseInt(fields[9], 10) * 512,
      ];
    }
    return counters;
  }

  // amdgpu-style sysfs sensors; other vendors need a vendor library.
  static gpus() {
    const gpus = [];
    const base = "/sys/class/drm";
    const cards = Resources.listDir(base);
    if (cards === null) {
      return gpus;
    }
    for (const card of cards.sort()) {
      if (!card.startsWith("card") || card.includes("-")) {
        continue;
      }
      const busy = Resources.readInt(`${base}/${card}/device/gpu_busy_percent`);
      if (busy === null) {
        continue;
      }
      const used = Resources.readInt(
        `${base}/${card}/device/mem_info_vram_used`,
      );
      const total = Resources.readInt(
        `${base}/${card}/device/mem_info_vram_total`,
      );
      const gpu = { device: card, busy_percent: busy };
      if (used !== null && total) {
        gpu.vram_used_mb = Resources.mb(used);
        gpu.vram_total_mb = Resources.mb(total);
      }
      gpus.push(gpu);
    }
    return gpus;
  }

  // Filesystem capacity for the mount points that matter to the user,
  // statvfs has no GJS binding, so `df` reports it.
  static storage() {
    const rows = [];
    for (const path of ["/", GLib.get_home_dir()]) {
      let [ok, out] = Runner.run(["df", "-B1", "--output=size,avail", path]);
      if (ok) {
        const lines = out.split("\n").filter((line) => line.trim());
        const fields = (lines[lines.length - 1] || "").split(/\s+/);
        if (fields.length >= 2) {
          const total = parseInt(fields[0], 10);
          const free = parseInt(fields[1], 10);
          if (total > 0) {
            rows.push({
              path,
              total_gb: Resources.gb(total),
              free_gb: Resources.gb(free),
            });
            continue;
          }
        }
      }
      // busybox/coreutils without --output: plain df, last line
      [ok, out] = Runner.run(["df", "-B1", path]);
      if (!ok) {
        continue;
      }
      const lines = out.split("\n").filter((line) => line.trim());
      const fields = (lines[lines.length - 1] || "").split(/\s+/);
      const total = parseInt(fields[1], 10);
      const free = parseInt(fields[3], 10);
      if (total > 0) {
        rows.push({
          path,
          total_gb: Resources.gb(total),
          free_gb: Resources.gb(free),
        });
      }
    }
    return rows;
  }

  // The full resources dict, counters sampled twice.
  static async snapshot() {
    const cpuBefore = Resources.cpuJiffies();
    const netBefore = Resources.netCounters();
    const diskBefore = Resources.diskCounters();
    await Utils.Timer.sleep(Resources.SAMPLE_WINDOW);
    const cpuAfter = Resources.cpuJiffies();
    const netAfter = Resources.netCounters();
    const diskAfter = Resources.diskCounters();

    const cpu = Resources.percentages(cpuBefore, cpuAfter);
    const mem = Resources.meminfo();
    const total = mem.MemTotal || 0;
    const available = mem.MemAvailable || 0;
    const swapTotal = mem.SwapTotal || 0;
    const swapUsed = swapTotal - (mem.SwapFree || 0);

    const resources = {
      cpu: {
        usage_percent: cpu.length ? cpu[0] : 0.0,
        cores: cpu.length ? cpu.length - 1 : 0,
        per_core_percent: cpu.slice(1),
        load_average: Resources.loadAverage(),
      },
      memory: {
        total_mb: Resources.mb(total),
        used_mb: Resources.mb(total - available),
        available_mb: Resources.mb(available),
        used_percent: total
          ? Resources.round((100.0 * (total - available)) / total, 1)
          : 0.0,
      },
      swap: {
        total_mb: Resources.mb(swapTotal),
        used_mb: Resources.mb(swapUsed),
      },
      uptime_seconds:
        parseInt(
          (Resources.readText("/proc/uptime") || "0").split(/\s+/)[0],
          10,
        ) || 0,
      filesystems: Resources.storage(),
      gpus: Resources.gpus(),
    };

    const seconds = Resources.SAMPLE_WINDOW / 1000;
    const interfaces = [];
    for (const iface of Object.keys(netAfter).sort()) {
      const [rx, tx] = netAfter[iface];
      const previous = netBefore[iface] || [rx, tx];
      interfaces.push({
        name: iface,
        received_mb: Resources.mb(rx),
        sent_mb: Resources.mb(tx),
        rx_kbps: Resources.round((rx - previous[0]) / seconds / 1024, 1),
        tx_kbps: Resources.round((tx - previous[1]) / seconds / 1024, 1),
      });
    }
    resources.network = interfaces;

    const disks = [];
    for (const device of Object.keys(diskAfter).sort()) {
      const [readBytes, writeBytes] = diskAfter[device];
      const previous = diskBefore[device] || [readBytes, writeBytes];
      disks.push({
        device,
        read_mb: Resources.mb(readBytes),
        written_mb: Resources.mb(writeBytes),
        read_mbps: Resources.round(
          (readBytes - previous[0]) / seconds / Resources.MB,
          2,
        ),
        written_mbps: Resources.round(
          (writeBytes - previous[1]) / seconds / Resources.MB,
          2,
        ),
      });
    }
    resources.disks = disks;
    return resources;
  }
}
