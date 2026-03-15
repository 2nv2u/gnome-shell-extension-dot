/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import St from "gi://St";
import GObject from "gi://GObject";
import Shell from "gi://Shell";
import Meta from "gi://Meta";

import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

import {
    APPLICATION_NAME,
    APPLICATION_ID,
    RESOURCE_PATH,
    DBUS_INTERFACE,
    ServiceSignal,
} from "../interface.js";
import * as DBus from "../dbus.js";

const LOG_PREFIX = "ai-assistant-extension:";
const DESKTOP_FILE =
    GLib.get_user_data_dir() + "/applications/AIAssistant.desktop";

export const MimeType = {
    PNG: "image/png",
    HTML: "text/html",
    PLAIN: "text/plain",
};

const AssistantIcon = GObject.registerClass(
    class AssistantIcon extends St.Icon {
        _init(extension, name) {
            super._init({
                icon_size: 18,
            });
            let iconPath = extension.metadata.path + "/icons";
            if (extension.settings.get_boolean("assistant-branding"))
                iconPath += "/" + name;
            this._runningGIcon = Gio.icon_new_for_string(
                iconPath + "/running-symbolic.svg"
            );
            this._closedGIcon = Gio.icon_new_for_string(
                iconPath + "/closed-symbolic.svg"
            );
            this.gicon = this._closedGIcon;
        }
        setRunning(state) {
            if (state) {
                this.gicon = this._runningGIcon;
            } else {
                this.gicon = this._closedGIcon;
            }
        }
    }
);

export class Assistant {
    constructor(extension, assistant, uri) {
        this.extension = extension;
        this.settings = extension.settings;
        this.icon = new AssistantIcon(extension, assistant);
        this.name = "ai-assistant";
        let title = _(this.name);
        if (this.settings.get_boolean("assistant-branding")) {
            this.name = assistant;
            title = _(assistant) + " - " + title;
        }
        this.starting = false;
        this.dbus = new DBus.Client(
            APPLICATION_ID,
            RESOURCE_PATH,
            DBUS_INTERFACE
        );
        this.dbus.connect(ServiceSignal.CHANGED_RUNNING, (service, value) => {
            console.debug(LOG_PREFIX, "initialize");
            this.starting = false;
            this.icon.setRunning(value);
            if (value) {
                let config = {
                    assistant: assistant,
                    title: title,
                    uri: uri,
                };
                if (this.settings.get_boolean("mcp-server")) {
                    config["mcp"] = {
                        port: this.settings.get_int("mcp-server-port"),
                        key: this.settings.get_string("mcp-server-key"),
                    };
                }
                this.dbus.proxy.initializeRemote(JSON.stringify(config));
            }
        });
        // this.dbus.connect(
        //     DBus.Signal.NOTIFY_OWNER_APPEARED,
        //     (service, proxy) => {}
        // );
        // this.dbus.connect(ServiceSignal.PRESENT, (service) => {
        // });
        // this.dbus.connect(ServiceSignal.CHANGED_DISPLAY, (service, value) => {
        // });
        this.dbus.connect(
            DBus.Signal.NOTIFY_OWNER_VANISHED,
            (service, proxy) => {
                this.icon.setRunning(false);
            }
        );
        this.dbus.link();
        if (this.settings.get_boolean("auto-start")) this.run();
    }

    set display(value) {
        if (this.dbus.owner != null) this.dbus.proxy.display = value;
    }

    get display() {
        return this.dbus.owner != null && this.dbus.proxy.display;
    }

    get running() {
        return this.dbus.owner != null && this.dbus.proxy.running;
    }

    async ask(bytes, mimetype, prompt = null) {
        if (prompt) {
            this.dbus.proxy.askRemote(
                GLib.Bytes.new(this.settings.get_string(prompt) + ": "),
                MimeType.PLAIN,
                false
            );
        }
        if (!prompt || this.settings.get_boolean("assistant-popup"))
            this.display = true;
        this.dbus.proxy.askRemote(bytes, mimetype, prompt != null);
    }

    async reset() {
        this.dbus.proxy.resetRemote();
    }

    async quit() {
        this.dbus.proxy.quitRemote();
    }

    async run() {
        this.starting = true;
        let appInfo = Gio.DesktopAppInfo.new_from_filename(DESKTOP_FILE);
        let name = _(this.name);
        if (!appInfo || appInfo.get_name() != name) {
            let keyFile = GLib.KeyFile.new();
            keyFile.set_string("Desktop Entry", "Name", name);
            keyFile.set_string("Desktop Entry", "Type", "Application");
            keyFile.set_string(
                "Desktop Entry",
                "Exec",
                this.extension.metadata.path + "/application.js"
            );
            if (this.settings.get_boolean("assistant-branding")) {
                keyFile.set_string(
                    "Desktop Entry",
                    "Icon",
                    this.extension.metadata.path +
                        "/icons/" +
                        this.name +
                        "/application.svg"
                );
            } else {
                keyFile.set_string(
                    "Desktop Entry",
                    "Icon",
                    this.extension.metadata.path + "/icons/application.svg"
                );
            }
            keyFile.set_string(
                "Desktop Entry",
                "StartupWMClass",
                APPLICATION_ID
            );
            keyFile.set_boolean("Desktop Entry", "NoDisplay", true);
            keyFile.set_boolean("Desktop Entry", "Terminal", false);
            keyFile.set_boolean("Desktop Entry", "StartupNotify", false);
            keyFile.set_boolean("Desktop Entry", "SingleMainWindow", true);
            keyFile.set_boolean("Desktop Entry", "DBusActivatable", true);
            appInfo = Gio.DesktopAppInfo.new_from_keyfile(keyFile);
            LOG_PREFIX, keyFile.save_to_file(DESKTOP_FILE);
        }
        let context = Gio.AppLaunchContext.new();
        context.setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        appInfo.launch([], context);
        this.application = Shell.AppSystem.get_default().lookup_app(
            `${APPLICATION_NAME}.desktop`
        );
    }

    async toggle() {
        if (this.running) {
            this.display = !this.display;
            // TODO: Window placement needs to be on top
            // let windows = global.get_window_actors();
            // for (let i = 0; i < windows.length; i++) {
            //     let window = windows[i];
            //     let metaWindow = window.get_meta_window();
            //     if (metaWindow.get_gtk_application_id() == APPLICATION_ID) {
            //         if (metaWindow.is_hidden()) {
            //             // this.add_style_pseudo_class("active");
            //             // window.present();
            //             // let monitor =
            //             //     Main.layoutManager.monitors[
            //             //         Main.layoutManager.primaryIndex
            //             //     ];

            //             // let width = 800;
            //             // let height = monitor.height - 500;
            //             // metaWindow.move_resize_frame(
            //             //     false,
            //             //     monitor.x + (monitor.width / 2 - width / 2),
            //             //     monitor.y + 40,
            //             //     width,
            //             //     height
            //             // );
            //             // window.show_all();
            //             // window.unminimize();
            //             // window.set_demands_attention();
            //             metaWindow.make_above();
            //             metaWindow.focus(0);
            //             break;
            //         } else {
            //             // this.remove_style_pseudo_class("active");
            //             // window.hide();
            //         }
            //     }
            // }
        }
    }

    destroy() {
        this.dbus.proxy.quitRemote();
        this.dbus.destroy();
    }
}
