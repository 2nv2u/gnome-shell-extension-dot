/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { SessionBus } from "./sessionBus.js";

// lock/suspend/reboot via login1 (system bus), logout via gnome-session.
export class PowerActions {
  // The two session managers as [bus, name, path, interface] rows; login1 is a
  // **system** bus service, logout goes through gnome-session so apps can save.
  static BUSES = {
    login1: [
      Gio.BusType.SYSTEM,
      "org.freedesktop.login1",
      "/org/freedesktop/login1",
      "org.freedesktop.login1.Manager",
    ],
    session: [
      Gio.BusType.SESSION,
      "org.gnome.SessionManager",
      "/org/gnome/SessionManager",
      "org.gnome.SessionManager",
    ],
  };

  // action -> [bus row, method, in-signature], login1's Lock takes **no** argument,
  // one with it answers InvalidArgs; Logout's 0 lets apps confirm.
  static METHODS = {
    lock: ["login1", "Lock", null],
    suspend: ["login1", "Suspend", "b"],
    hibernate: ["login1", "Hibernate", "b"],
    reboot: ["login1", "Reboot", "b"],
    shutdown: ["login1", "PowerOff", "b"],
    logout: ["session", "Logout", "u"],
  };

  static async perform(action = "") {
    const target =
      PowerActions.METHODS[
        String(action || "")
          .trim()
          .toLowerCase()
      ];
    if (target === undefined) {
      return `Error: action must be one of ${Object.keys(PowerActions.METHODS).sort().join(", ")}`;
    }
    const [where, method, signature] = target;
    let parameter = null;
    if (signature !== null) {
      parameter = new GLib.Variant(`(${signature})`, [
        signature === "u" ? 0 : true,
      ]);
    }
    const result = await SessionBus.call(
      ...PowerActions.BUSES[where],
      method,
      parameter,
    );
    return result === "ok" ? `Power action: ${action}` : result;
  }
}
