#!/usr/bin/gjs -m

/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { exit, programArgs, programInvocationName } from "system";

import GObject from "gi://GObject";
import Gio from "gi://Gio";
import Adw from "gi://Adw?version=1";
import WebKit from "gi://WebKit";

import {
    APPLICATION_ID,
    RESOURCE_PATH,
    DBUS_INTERFACE,
    ServiceSignal,
    ApplicationService,
} from "./interface.js";
import * as DBus from "./dbus.js";
import * as MCP from "./mcp.js";

const LOG_PREFIX = "ai-assistant-application:";

export const AIAssistantApplication = GObject.registerClass(
    class AIAssistantApplication extends Adw.Application {
        constructor() {
            super({
                application_id: APPLICATION_ID,
                flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
                resource_base_path: RESOURCE_PATH,
            });
            this.connect("startup", () => {
                this.dbus = new ApplicationService(this, DBUS_INTERFACE);
                this.dbus.connect(
                    DBus.Signal.NOTIFY_PROXY_INITIALIZED,
                    (service) => {
                        console.debug(LOG_PREFIX, "running");
                        this.dbus.display = false;
                        this.dbus.running = true;
                    }
                );
                this.dbus.connect(
                    ServiceSignal.CHANGED_DISPLAY,
                    (service, value) => {
                        if (value) {
                            this.window.present();
                            // this.dbus.emit_present();
                        } else {
                            this.window.hide();
                        }
                    }
                );
                this.dbus.link();
                console.debug(LOG_PREFIX, "started");
            });

            this.connect("activate", () => {
                if (!this.window) {
                    this.setup();
                    console.debug(LOG_PREFIX, "activated");
                }
            });

            this.connect("shutdown", () => {
                if (this.window) this.window.destroy();
                if (this.dbus) {
                    this.dbus.running = false;
                    this.dbus.display = false;
                    this.dbus.destroy();
                }
                console.debug(LOG_PREFIX, "quit");
            });

            let quitAction = new Gio.SimpleAction({ name: "quit" });
            quitAction.connect("activate", (action) => {
                this.quit();
            });
            this.add_action(quitAction);
            this.set_accels_for_action("app.quit", ["<primary>q"]);
            console.debug(LOG_PREFIX, "init");

            this.register(null);
        }

        async initialize(config) {
            try {
                console.info(LOG_PREFIX, config);
                config = JSON.parse(config);
                let module = await import(
                    "./assistant/" + config["assistant"] + "/application.js"
                );
                this.window.set_title(config["title"]);
                this.webView.load_uri(config["uri"]);

                console.info(LOG_PREFIX, "mcp" in config);
                // if ("mcp" in config) {
                //     this.server = new MCP.Server(config["mcp"]);
                // }
                this.assistant = new module.Assistant(this);
            } catch (error) {
                console.error(LOG_PREFIX, error);
            }
        }

        reset() {
            if (this.window) this.window.destroy();
            this.setup();
        }

        setup() {
            this.window = new Adw.ApplicationWindow({
                application: this,
                defaultWidth: 1024,
                defaultHeight: 800,
            });
            this.webView = new WebKit.WebView();
            this.window.set_content(this.webView);
            if (this.dbus && this.dbus.display) {
                this.window.present();
            }
        }
    }
);

function main(argv) {
    const application = new AIAssistantApplication();
    return application.runAsync(argv);
}

const exit_code = await main([programInvocationName, ...programArgs]);
exit(exit_code);
