/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import * as Utils from "../../../extension/utils.js";
import { ToolResult } from "../result.js";
import { ShellTools } from "../shell.js";

// D-Bus reads/writes for the settings that are not GSettings: radios (NM +
// bluez), battery (UPower), brightness (the session's own power daemon).
export class SessionBus {
  // [bus, path, interface, bus type] rows, NM, bluez and UPower live on the
  // **system** bus; asked on the session bus they are simply not there.
  static NM = [
    "org.freedesktop.NetworkManager",
    "/org/freedesktop/NetworkManager",
    "org.freedesktop.NetworkManager",
    Gio.BusType.SYSTEM,
  ];
  static BLUEZ = [
    "org.bluez",
    "/org/bluez/hci0",
    "org.bluez.Adapter1",
    Gio.BusType.SYSTEM,
  ];
  static UP_DEVICE = [
    "org.freedesktop.UPower",
    "/org/freedesktop/UPower/devices/DisplayDevice",
    "org.freedesktop.UPower.Device",
    Gio.BusType.SYSTEM,
  ];
  static GSD_POWER = [
    "org.gnome.SettingsDaemon.Power",
    "/org/gnome/SettingsDaemon/Power",
    "org.gnome.SettingsDaemon.Power.Screen",
    Gio.BusType.SESSION,
  ];
  static UPOWER_STATES = {
    1: "charging",
    2: "discharging",
    3: "empty",
    4: "full",
    5: "near-full",
  };
  // Radios are not GSettings, they live on the system bus (NM and bluez).
  static RADIOS = ["wifi", "bluetooth", "airplane"];

  static _connections = new Map();

  static connection(busType) {
    if (!SessionBus._connections.has(busType)) {
      // The async call of a Gio.DBusConnection is `call` (the blocking one is
      // `call_sync`), and it only becomes awaitable once promisified.
      Utils.Promisify.ensure([
        [Gio.DBusConnection.prototype, "call", "call_finish"],
      ]);
      SessionBus._connections.set(busType, Gio.bus_get_sync(busType, null));
    }
    return SessionBus._connections.get(busType);
  }

  // One async D-Bus method call, writes can trigger a polkit prompt, so they
  // must not block the main loop. Interactive auth is left to polkit.
  static async call(bus, name, path, iface, method, parameter) {
    try {
      await SessionBus.connection(bus).call(
        name,
        path,
        iface,
        method,
        parameter,
        null, // reply_type, GJS keeps it, unlike DBusProxy.call
        Gio.DBusCallFlags.NONE,
        30000,
        null,
      );
      return "ok";
    } catch (e) {
      return `Error: ${e.message}`;
    }
  }

  // One property read, null when absent, `Get` answers `(v)` and only
  // recursiveUnpack() opens the box; unpack() and deepUnpack() leave a Variant.
  static propGet(target, prop) {
    const [name, path, iface, bus = Gio.BusType.SESSION] = target;
    try {
      const reply = SessionBus.connection(bus).call_sync(
        name,
        path,
        "org.freedesktop.DBus.Properties",
        "Get",
        new GLib.Variant("(ss)", [iface, prop]),
        null,
        Gio.DBusCallFlags.NONE,
        3000,
        null,
      );
      return reply.recursiveUnpack()[0];
    } catch (e) {
      return null;
    }
  }

  static propsGetAll(target) {
    const [name, path, iface, bus = Gio.BusType.SESSION] = target;
    try {
      const reply = SessionBus.connection(bus).call_sync(
        name,
        path,
        "org.freedesktop.DBus.Properties",
        "GetAll",
        new GLib.Variant("(s)", [iface]),
        null,
        Gio.DBusCallFlags.NONE,
        3000,
        null,
      );
      return reply.recursiveUnpack()[0] || {};
    } catch (e) {
      return {};
    }
  }

  static propSet(target, prop, value) {
    const [name, path, iface, bus = Gio.BusType.SESSION] = target;
    return SessionBus.call(
      bus,
      name,
      path,
      "org.freedesktop.DBus.Properties",
      "Set",
      new GLib.Variant("(ssv)", [
        iface,
        prop,
        new GLib.Variant("b", Boolean(value)),
      ]),
    );
  }

  // wifi/bluetooth/airplane via NetworkManager and bluez.
  static async setRadio(name, enabled) {
    if (name === "wifi") {
      return SessionBus.propSet(SessionBus.NM, "WirelessEnabled", enabled);
    }
    if (name === "bluetooth") {
      return SessionBus.propSet(SessionBus.BLUEZ, "Powered", enabled);
    }
    if (name === "airplane") {
      // No airplane-mode property exists: it means every radio off.
      const wifi = await SessionBus.propSet(
        SessionBus.NM,
        "WirelessEnabled",
        !enabled,
      );
      if (wifi.startsWith("Error")) {
        return wifi;
      }
      return SessionBus.propSet(SessionBus.NM, "WwanEnabled", !enabled);
    }
    return `${name}: unknown setting`;
  }

  // UPower's display-device summary, or null on desktops without one.
  static battery() {
    const props = SessionBus.propsGetAll(SessionBus.UP_DEVICE);
    if (!props || !props.IsPresent) {
      return null;
    }
    const battery = {
      percent: Math.round(parseFloat(props.Percentage || 0.0) * 10) / 10,
      state:
        SessionBus.UPOWER_STATES[parseInt(props.State || 0, 10)] || "unknown",
    };
    const empty = parseInt(props.TimeToEmpty || 0, 10);
    const full = parseInt(props.TimeToFull || 0, 10);
    if (empty) {
      battery.time_to_empty_minutes = Math.floor(empty / 60);
    }
    if (full) {
      battery.time_to_full_minutes = Math.floor(full / 60);
    }
    return battery;
  }

  // Screen brightness percentage via the session daemon's Screen iface.
  static async brightnessSet(level = null) {
    if (level === null) {
      return "Error: level (0-100) is required";
    }
    const parsed = parseInt(level, 10);
    if (Number.isNaN(parsed)) {
      return "Error: level must be a percentage, 0-100";
    }
    const clamped = Math.max(0, Math.min(100, parsed));
    const result = await SessionBus.call(
      Gio.BusType.SESSION,
      SessionBus.GSD_POWER[0],
      SessionBus.GSD_POWER[1],
      SessionBus.GSD_POWER[2],
      "SetPercentage",
      new GLib.Variant("(i)", [clamped]),
    );
    return result === "ok" ? `brightness: ${clamped}%` : result;
  }

  // One shell-service call, null when absent, the shell-backed extras are
  // opportunistic, skipped when the extension's shell control is off.
  static async shellJson(method, args = {}, timeoutMs = 2000) {
    const out = await ShellTools.call(method, args, timeoutMs);
    if (!out || ToolResult.isError(out)) {
      return null;
    }
    try {
      return JSON.parse(out);
    } catch (e) {
      return null;
    }
  }
}
