/* =============================================================================================================
	Dot
=================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
================================================================================================================= */

// The a11y bus: its address is asked over the session bus before anything else
// (the catchable GetAddress; atspi_init's own failure aborts, but there is no
// atspi here), and the connection to it carries MESSAGE_BUS_CONNECTION, the
// flag that makes GDBus complete Hello — without it the bus refuses every
// message ("other than Hello without being registered").

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import * as Utils from "../../../extension/utils.js";

const LOG_PREFIX = "dot-tools-accessibility:";
const BUS_TIMEOUT = 3000;

export class AtspiBus {
  static NAME = "org.a11y.Bus";
  static PATH = "/org/a11y/bus";
  static INTERFACE = "org.a11y.Bus";

  static _address = null;
  static _connection = null;
  static _dead = false;

  // The bus address, "" when there is none, null until it has been asked for.
  // Probed once: a session either has an a11y bus or it does not.
  static async address() {
    if (AtspiBus._address !== null) {
      return AtspiBus._address;
    }
    try {
      Utils.Promisify.ensure([
        [Gio.DBusConnection.prototype, "call", "call_finish"],
      ]);
      const reply = await Gio.bus_get_sync(Gio.BusType.SESSION, null).call(
        AtspiBus.NAME,
        AtspiBus.PATH,
        AtspiBus.INTERFACE,
        "GetAddress",
        null,
        new GLib.VariantType("(s)"),
        Gio.DBusCallFlags.NONE,
        BUS_TIMEOUT,
        null,
      );
      // GetAddress replies (s): unpack() leaves the string a Variant,
      // deepUnpack, or the bus reads present and fails inside libatspi.
      AtspiBus._address = String((reply && reply.deepUnpack()[0]) || "");
    } catch (e) {
      console.debug(LOG_PREFIX, "no accessibility bus:", e.message);
      AtspiBus._address = "";
    }
    return AtspiBus._address;
  }

  // The connection to the a11y bus, made once from the resolved address.
  static connect() {
    if (AtspiBus._dead || !AtspiBus._address) {
      return null;
    }
    if (AtspiBus._connection) {
      return AtspiBus._connection;
    }
    try {
      AtspiBus._connection = Gio.DBusConnection.new_for_address_sync(
        AtspiBus._address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
          Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
        null,
        null,
      );
    } catch (e) {
      console.warn(LOG_PREFIX, "the a11y bus connection failed:", e.message);
      AtspiBus._dead = true;
    }
    return AtspiBus._connection;
  }

  static async available() {
    if (AtspiBus._dead) {
      return false;
    }
    if (!(await AtspiBus.address())) {
      return false;
    }
    return AtspiBus.connect() !== null;
  }
}
