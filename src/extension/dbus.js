/* =============================================================================================================
	Dot
================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GLib from "gi://GLib";

import * as Utils from "./utils.js";

const LOG_PREFIX = "dot-dbus:";

export const BusType = {
  SESSION: Gio.BusType.SESSION,
};

// Signal constants, the ones with listeners: the proxy is up (assistant.js
// re-attaches there), the owner vanished, the name came up.
export const Signal = {
  NOTIFY_PROXY_INITIALIZED: "notify::proxyInitialized",
  NOTIFY_OWNER_VANISHED: "notify::ownerVanished",
  NOTIFY_OWNERSHIP_AQUIRED: "notify::ownershipAquired",
};

export class Client extends Utils.Emitter {
  constructor(
    applicationId,
    objectPath,
    interfaceSpec,
    busConnection = Gio.bus_get_sync(BusType.SESSION, null),
  ) {
    super();
    this.proxy = null;
    this.owner = null;
    this.applicationId = applicationId;
    this.objectPath = objectPath;
    this.interfaceSpec = interfaceSpec;
    this.busConnection = busConnection;
  }

  async link() {
    console.debug(LOG_PREFIX, "make proxy");
    let proxy = Gio.DBusProxy.makeProxyWrapper(this.interfaceSpec);
    console.debug(LOG_PREFIX, "link proxy");
    this.proxy = new proxy(
      this.busConnection,
      this.applicationId,
      this.objectPath,
      (proxy, error) => {
        // A failed init cannot be ignored, the proxy exists either way and never
        // seems to answer (not-exported-yet does NOT fail).
        if (error !== null) {
          console.warn(
            LOG_PREFIX,
            "proxy for",
            this.applicationId,
            this.objectPath,
            "failed to initialize:",
            error.message,
          );
          return;
        }
        proxy.connect("g-properties-changed", (proxy, changed, invalidated) => {
          const properties = changed.recursiveUnpack();
          for (const [name, value] of Object.entries(properties)) {
            this.emit("changed::" + name, value);
          }
        });
        proxy.connect("g-signal", (proxy, sender, signal, parameters) => {
          // A signal declared without arguments (the contract's `present`)
          // arrives with parameters == null; unpacking it is a TypeError.
          this.emit(signal, parameters ? parameters.recursiveUnpack() : null);
        });
        proxy.connect("notify::g-name-owner", (proxy, pspec) => {
          this.owner = proxy.g_name_owner;
          if (this.owner === null) {
            this.emit(Signal.NOTIFY_OWNER_VANISHED, proxy);
          }
        });
        // Seed the owner at init, the notify above was not connected yet, so
        // a surviving app would read as stopped; OwnerService tracks it itself.
        if (this.owner === null) {
          this.owner = proxy.g_name_owner;
        }
        this.emit(Signal.NOTIFY_PROXY_INITIALIZED, proxy);
      },
      // The wrapper's own order is (bus, name, path, callback, cancellable,
      // flags): a flags value in the 5th slot is read as the cancellable.
      null,
      Gio.DBusProxyFlags.DO_NOT_AUTO_START,
    );
  }

  destroy() {
    this.proxy = null;
  }
}

export class Service extends Client {
  constructor(...args) {
    super(...args);
    this._bridge = null;
  }

  async link() {
    console.debug(
      LOG_PREFIX,
      "link bridge service",
      this.applicationId,
      this.objectPath,
    );
    this._bridge = Gio.DBusExportedObject.wrapJSObject(
      this.interfaceSpec,
      this,
    );
    this._bridge.export(this.busConnection, this.objectPath);
    super.link();
  }

  _set_property(property, value) {
    this._bridge.emit_property_changed(property, value);
    // The service's own process is a client of its own property, so the local
    // `changed::name` fires alongside the D-Bus one.
    this.emit("changed::" + property, value.recursiveUnpack());
  }

  _set_property_string(property, value) {
    this._set_property(property, GLib.Variant.new_string(value));
  }

  _set_property_boolean(property, value) {
    this._set_property(property, GLib.Variant.new_boolean(value));
  }

  _emit_bridge(signal, value = null) {
    this._bridge.emit_signal(signal, value);
  }

  _emit_bridge_string(signal, value) {
    this._emit_bridge(signal, new GLib.Variant("(s)", [value]));
  }

  _emit_bridge_boolean(signal, value) {
    this._emit_bridge(signal, new GLib.Variant("(b)", [value]));
  }

  destroy() {
    super.destroy();
    if (this._bridge) {
      this._bridge.flush();
      this._bridge.unexport();
    }
  }
}

export class ApplicationService extends Service {
  constructor(application, interfaceSpec) {
    super(
      application.get_application_id(),
      application.get_dbus_object_path(),
      interfaceSpec,
      application.get_dbus_connection(),
    );
    this.application = application;
  }
}

export class OwnerService extends Service {
  constructor(
    applicationId,
    objectPath,
    interfaceSpec,
    busType = BusType.SESSION,
  ) {
    // The connection is an argument, not an assignment: a ReferenceError in
    // enable() marks the whole extension errored.
    super(
      applicationId,
      objectPath,
      interfaceSpec,
      Gio.bus_get_sync(busType, null),
    );
    // link() claims the name on this bus; the base class keeps the connection
    // but not the bus type, so keep it here.
    this.busType = busType;
    this.owner = false;
  }

  async link() {
    console.debug(
      LOG_PREFIX,
      "link and claim bus",
      this.applicationId,
      this.objectPath,
    );
    this._ownerId = Gio.bus_own_name(
      this.busType,
      this.applicationId,
      Gio.BusNameOwnerFlags.NONE,
      // bus_acquired: the name is not ours yet, link() waits for name_acquired.
      () => {},
      (connection, name) => {
        super.link();
        this.owner = true;
        console.debug(LOG_PREFIX, name, "aquired");
        this.emit(Signal.NOTIFY_OWNERSHIP_AQUIRED);
      },
      (connection, name) => {
        this.owner = false;
        console.debug(LOG_PREFIX, name, "lost");
      },
    );
  }

  destroy() {
    super.destroy();
    Gio.bus_unown_name(this._ownerId);
  }
}
