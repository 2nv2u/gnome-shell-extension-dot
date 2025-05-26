/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as DBus from "./dbus.js";

export const APPLICATION_NAME = "AIAssistant";
export const APPLICATION_ID = "com._2nv2u.gnome." + APPLICATION_NAME;
export const RESOURCE_PATH = "/com/_2nv2u/gnome/" + APPLICATION_NAME;
export const DBUS_INTERFACE = `
<node>
  <interface name="com._2nv2u.gnome.${APPLICATION_NAME}">
    <property name="display" type="b" access="readwrite"/>
    <property name="running" type="b" access="readwrite"/>
    <property name="active" type="b" access="readwrite"/>
    <signal name="present"/>
    <method name="quit"/>
    <method name="reset"/>
    <method name="initialize">
        <arg type="s" direction="in" name="assistant"/>
        <arg type="s" direction="in" name="title"/>
        <arg type="s" direction="in" name="uri"/>
    </method>
    <method name="ask">
        <arg type="ay" direction="in" name="input"/>
        <arg type="s" direction="in" name="type"/>
        <arg type="b" direction="in" name="execute"/>
    </method>
  </interface>
</node>`;

// Signal constants
export const ServiceSignal = {
    CHANGED_DISPLAY: "changed::display",
    CHANGED_RUNNING: "changed::running",
    CHANGED_ACTIVE: "changed::active",
    PRESENT: "present",
};

export class ApplicationService extends DBus.ApplicationService {
    set display(value) {
        if (this._display === value) return;
        this._display = value;
        this._set_property_boolean("display", this.display);
    }

    get display() {
        return this._display;
    }

    set running(value) {
        if (this._running === value) return;
        this._running = value;
        this._set_property_boolean("running", this.running);
    }

    get running() {
        return this._running;
    }

    set active(value) {
        if (this._active === value) return;
        this._active = value;
        this._set_property_boolean("active", this.active);
    }

    get active() {
        return this._active;
    }

    initialize(assistant, title, uri) {
        this.application.initialize(assistant, title, uri);
    }

    quit() {
        this.application.quit();
    }

    reset() {
        this.application.reset();
    }

    ask(input, type, execute) {
        this.application.assistant.ask(input, type, execute);
    }

    emit_present() {
        this._emit_bridge(ServiceSignal.PRESENT);
    }
}
