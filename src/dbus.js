/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GLib from "gi://GLib";

import * as Utils from "./utils.js";

const LOG_PREFIX = "ai-assistant-dbus:";

// BusType constants
export const BusType = {
    SESSION: Gio.BusType.SESSION,
    SYSTEM: Gio.BusType.SYSTEM,
};

// Signal constants
export const Signal = {
    NOTIFY_PROXY_INITIALIZED: "notify::proxyInitialized",
    NOTIFY_NAME_REGISTERED: "notify::nameRegistered",
    NOTIFY_OWNERSHIP_AQUIRED: "notify::ownershipAquired",
    NOTIFY_OWNERSHIP_LOST: "notify::ownershipLost",
    NOTIFY_OWNER_APPEARED: "notify::ownerAppeared",
    NOTIFY_OWNER_VANISHED: "notify::ownerVanished",
};

export class Client extends Utils.Emitter {
    constructor(
        applicationId,
        objectPath,
        interfaceSpec,
        busConnection = Gio.bus_get_sync(BusType.SESSION, null)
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
                if (error === null) {
                    proxy.connect(
                        "g-properties-changed",
                        (proxy, changed, invalidated) => {
                            const properties = changed.recursiveUnpack();
                            for (const [name, value] of Object.entries(
                                properties
                            )) {
                                this.emit("changed::" + name, value);
                            }
                        }
                    );
                    proxy.connect(
                        "g-signal",
                        (proxy, sender, signal, parameters) => {
                            this.emit(signal, parameters.recursiveUnpack());
                        }
                    );
                    proxy.connect("notify::g-name-owner", (proxy, pspec) => {
                        this.owner = proxy.g_name_owner;
                        if (this.owner === null) {
                            this.emit(Signal.NOTIFY_OWNER_VANISHED, proxy);
                        } else {
                            this.emit(
                                Signal.NOTIFY_OWNER_APPEARED,
                                proxy,
                                this.owner
                            );
                        }
                    });
                    this.emit(Signal.NOTIFY_PROXY_INITIALIZED, proxy);
                }
            },
            null,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START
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
            this.objectPath
        );
        this._bridge = Gio.DBusExportedObject.wrapJSObject(
            this.interfaceSpec,
            this
        );
        this._bridge.export(this.busConnection, this.objectPath);
        super.link();
    }

    _set_property(property, value) {
        this._bridge.emit_property_changed(property, value);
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
        this._emit_bridge(signal, GLib.Variant.new("(s)", [value]));
    }

    _emit_bridge_boolean(signal, value) {
        this._emit_bridge(signal, GLib.Variant.new("(b)", [value]));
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
            application.get_dbus_connection()
        );
        this.application = application;
    }
}

export class OwnerService extends Service {
    constructor(
        applicationId,
        objectPath,
        interfaceSpec,
        busType = BusType.SESSION
    ) {
        super(
            applicationId,
            objectPath,
            interfaceSpec,
            (busConnection = Gio.bus_get_sync(busType, null))
        );
        this.owner = false;
    }

    async link() {
        console.debug(
            LOG_PREFIX,
            "link and claim bus",
            this.applicationId,
            this.objectPath
        );
        this._ownerId = Gio.bus_own_name(
            this.busType,
            this.applicationId,
            Gio.BusNameOwnerFlags.NONE,
            (connection, name) => {
                this.emit(Signal.NOTIFY_NAME_REGISTERED);
            },
            (connection, name) => {
                super.link();
                this.owner = true;
                console.debug(LOG_PREFIX, name, "aquired");
                this.emit(Signal.NOTIFY_OWNERSHIP_AQUIRED);
            },
            (connection, name) => {
                this.owner = false;
                console.debug(LOG_PREFIX, name, "lost");
                this.emit(Signal.NOTIFY_OWNERSHIP_LOST);
            }
        );
    }

    destroy() {
        super.destroy();
        Gio.bus_unown_name(this._ownerId);
    }
}
