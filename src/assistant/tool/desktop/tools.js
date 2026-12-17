/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Desktop tools, the app-local half of the `gnome` tool service: everything a
// session process can do on its own.

import { I18n } from "../../i18n.js";

import { LocalService } from "../base.js";
import { AppCatalog } from "./appCatalog.js";
import { Mixer } from "./mixer.js";
import { Notifier } from "./notifier.js";
import { PowerActions } from "./powerActions.js";
import { SessionBus } from "./sessionBus.js";
import { SettingsStore } from "./settingsStore.js";
import { DesktopValues } from "./values.js";

export class DesktopTools extends LocalService {

  // Toggle quick settings; only the provided fields change.
  static async quickSettings(wanted) {
    const names = Object.keys(wanted || {});
    if (!names.length) {
      const known = [
        ...Object.keys(SettingsStore.QUICK),
        ...SessionBus.RADIOS,
      ].sort();
      return `Error: set at least one of ${known.join(", ")}`;
    }
    const results = [];
    for (const name of names) {
      const value = wanted[name];
      if (SessionBus.RADIOS.includes(name)) {
        const outcome = await SessionBus.setRadio(
          name,
          DesktopValues.asBool(value),
        );
        if (outcome.startsWith("Error")) {
          results.push(outcome);
        } else {
          results.push(`${name}: ${DesktopValues.asBool(value) ? "on" : "off"}`);
        }
        continue;
      }
      const setting = SettingsStore.QUICK[name];
      if (setting === undefined) {
        results.push(`${name}: unknown setting`);
        continue;
      }
      const [schemaId, key, invert] = setting;
      const outcome = SettingsStore.setBoolean(
        schemaId,
        key,
        invert ? !DesktopValues.asBool(value) : value,
      );
      if (outcome.startsWith("Error")) {
        results.push(outcome);
      } else {
        results.push(`${name}: ${DesktopValues.asBool(value) ? "on" : "off"}`);
      }
    }
    return results.join("\n");
  }

  // [{name, description, parameters, handler}], the shape the tool table
  // consumes; the same names/parameters the Python original used.
  definitions() {
    return [
      {
        name: "app_search",
        description:
          "Search the installed applications by name or description; returns " +
          "desktop ids to pass to app_launch.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Name or keyword" },
            limit: { type: "integer", description: "Max results" },
          },
        },
        handler: (args) => AppCatalog.search(args.query || "", args.limit),
      },
      {
        name: "app_launch",
        description:
          "Launch an installed application by desktop id (e.g. " +
          "'org.gnome.Nautilus.desktop') or by its display name.",
        parameters: {
          type: "object",
          properties: {
            desktop_id: { type: "string" },
            app: {
              type: "string",
              description: "Display name, used when desktop_id is not known",
            },
            args: {
              type: "array",
              items: { type: "string" },
              description: "Optional command line arguments",
            },
          },
        },
        ask: [
          I18n._("Launch an application?"),
          I18n._("Dot wants to start a program."),
        ],
        handler: (args) =>
          AppCatalog.launch(args.desktop_id || "", args.app || "", args.args),
      },
      {
        name: "desktop_open",
        description:
          "Hand a URL, file path or mail address to the desktop's default app: " +
          "it opens in a window on the user's screen and nothing comes back. " +
          "This does not read a file or fetch a page, so it is not how to find " +
          "out what a file holds, for that, workspace_read answers with its " +
          "contents.",
        parameters: {
          type: "object",
          properties: { uri: { type: "string" } },
          required: ["uri"],
        },
        ask: [
          I18n._("Open this on the desktop?"),
          I18n._(
            "Dot wants the desktop's default app to open a file, " +
              "folder or address. It opens on your screen, Dot does " +
              "not read it.",
          ),
        ],
        handler: (args) => AppCatalog.openUri(args.uri),
      },
      {
        name: "volume_set",
        description:
          "Set the output (sink) volume to a percentage (0 silences) and/or " +
          "mute/unmute it.",
        parameters: {
          type: "object",
          properties: {
            level: { type: "integer", description: "0-100" },
            mute: { type: "boolean" },
          },
        },
        handler: (args) => Mixer.set(args.level ?? null, args.mute ?? null),
      },
      {
        name: "brightness_set",
        description:
          "Set the screen brightness to a percentage (0-100). Needs a " +
          "backlight the session daemon can control.",
        parameters: {
          type: "object",
          properties: { level: { type: "integer", description: "0-100" } },
          required: ["level"],
        },
        handler: (args) => SessionBus.brightnessSet(args.level ?? null),
      },
      {
        name: "quick_settings_set",
        description:
          "Turn quick settings on or off, only the provided fields change: " +
          "night_light (blue light filter), dnd (hides notification banners), " +
          "wifi, bluetooth, and airplane (all radios off).",
        parameters: {
          type: "object",
          properties: {
            night_light: { type: "boolean" },
            dnd: { type: "boolean" },
            wifi: { type: "boolean" },
            bluetooth: { type: "boolean" },
            airplane: { type: "boolean" },
          },
        },
        handler: (args) => DesktopTools.quickSettings(args || {}),
      },
      {
        name: "power_action",
        description:
          "Lock the screen, log the user out, or suspend, hibernate, reboot " +
          "or shut down the machine. The user may be asked to confirm by the " +
          "system.",
        parameters: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: [
                "lock",
                "logout",
                "suspend",
                "hibernate",
                "reboot",
                "shutdown",
              ],
            },
          },
          required: ["action"],
        },
        ask: [
          I18n._("Use a power action?"),
          I18n._("Dot wants to lock, log out, or power off."),
        ],
        handler: (args) => PowerActions.perform(args.action || ""),
      },
      {
        // Direct by definition, an ambient round posts it with no `list` round in
        // front; it still passes the gate like every other tool.
        name: "notification_post",
        direct: true,
        description:
          "Post a notification into the desktop's own list, no window opens " +
          "and nothing waits for an answer. Use it when something is worth " +
          "saying and the chat is not on screen.",
        parameters: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: "A headline, a few words, not the sentence",
            },
            body: {
              type: "string",
              description:
                "Plain text, short lines or a short list, no markdown; the " +
                "banner draws only its first lines",
            },
            urgency: { type: "string", enum: ["low", "normal", "critical"] },
            seconds: {
              type: "integer",
              description:
                "How long the banner stays, 0 until dismissed, at most two " +
                "minutes; left out is the desktop's own",
            },
          },
          required: ["title"],
        },
        handler: (args) => {
          // `seconds` → ms, capped; a non-number or a negative is the desktop's own
          // default, `-1` must not land on `0`, the documented "keep until dismissed".
          const asked = Number(args?.seconds);
          const seconds =
            !Number.isFinite(asked) || asked < 0
              ? -1
              : Math.min(asked, Notifier.MAX_SECONDS);
          // The chat the call runs in: a click on the banner opens it back — the
          // id resolved at the click, a chat gone by then opens nothing.
          const chat = this.chat();
          return Notifier.send({
            title: args?.title,
            body: args?.body,
            urgency: args?.urgency,
            timeout: seconds < 0 ? -1 : seconds * 1000,
            onActivate: chat
              ? () => this._window.openChat(chat.chatId)
              : null,
          });
        },
      },
    ];
  }
}
