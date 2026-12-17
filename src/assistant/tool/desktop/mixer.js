/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { Runner } from "./runner.js";
import { DesktopValues } from "./values.js";

// Sink volume + mute, wpctl first, then pactl.
export class Mixer {
  // (sink volume percent, muted), (null, false) when no mixer answers.
  static volume() {
    let [ok, out] = Runner.run(["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"]);
    if (ok) {
      const found = out.match(/Volume:\s*([0-9.]+)/);
      const percent = found ? Math.round(parseFloat(found[1]) * 100) : null;
      return [percent, out.includes("MUTED")];
    }
    [ok, out] = Runner.run(["pactl", "get-sink-volume", "@DEFAULT_SINK@"]);
    if (ok) {
      const found = out.match(/(\d+)%/);
      return [found ? parseInt(found[1], 10) : null, false];
    }
    return [null, false];
  }

  // Set sink volume (0-100) and/or mute state, at least one required.
  static set(level = null, mute = null) {
    if (level === null && mute === null) {
      return "Error: level (0-100) and/or mute (true/false) is required";
    }
    const parts = [];
    if (level !== null) {
      const parsed = parseInt(level, 10);
      if (Number.isNaN(parsed)) {
        return "Error: level must be a percentage, 0-100";
      }
      const clamped = Math.max(0, Math.min(100, parsed));
      let [ok, out, err] = Runner.run([
        "wpctl",
        "set-volume",
        "-l",
        "1.0",
        "@DEFAULT_AUDIO_SINK@",
        `${clamped}%`,
      ]);
      if (!ok) {
        [ok, out, err] = Runner.run([
          "pactl",
          "set-sink-volume",
          "@DEFAULT_SINK@",
          `${clamped}%`,
        ]);
      }
      if (!ok) {
        return `Error setting volume: ${err || out}`;
      }
      parts.push(`volume: ${clamped}%`);
    }
    if (mute !== null) {
      const enabled = DesktopValues.asBool(mute);
      let [ok, out, err] = Runner.run([
        "wpctl",
        "set-mute",
        "@DEFAULT_AUDIO_SINK@",
        enabled ? "1" : "0",
      ]);
      if (!ok) {
        [ok, out, err] = Runner.run([
          "pactl",
          "set-sink-mute",
          "@DEFAULT_SINK@",
          enabled ? "1" : "0",
        ]);
      }
      if (!ok) {
        return `Error setting mute: ${err || out}`;
      }
      parts.push(enabled ? "muted" : "unmuted");
    }
    return parts.join(", ");
  }
}
