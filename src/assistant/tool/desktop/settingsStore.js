/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";

import { DesktopValues } from "./values.js";

// GSettings reads and toggles for the quick settings.
export class SettingsStore {
  // setting name -> [schema, key, invert]; dnd is the inverse of the banners.
  static QUICK = {
    night_light: [
      "org.gnome.settings-daemon.plugins.color",
      "night-light-enabled",
      false,
    ],
    dnd: ["org.gnome.desktop.notifications", "show-banners", true],
  };

  // Gio.Settings for schemaId, or null when the schema is absent.
  static settings(schemaId) {
    const source = Gio.SettingsSchemaSource.get_default();
    if (source === null || source.lookup(schemaId, true) === null) {
      return null;
    }
    return Gio.Settings.new(schemaId);
  }

  // A schema can lack a key this desktop used to have, and GSettings answers a read
  // of a missing key with a GError, one setting must not take state_get down.
  static has(settings, key) {
    return settings.list_keys().includes(key);
  }

  static getBoolean(schemaId, key) {
    const settings = SettingsStore.settings(schemaId);
    if (settings === null || !SettingsStore.has(settings, key)) {
      return null;
    }
    return settings.get_boolean(key);
  }

  // A 0..1 double setting as a percentage, or null when absent.
  static getDouble(schemaId, key) {
    const settings = SettingsStore.settings(schemaId);
    if (settings === null || !SettingsStore.has(settings, key)) {
      return null;
    }
    return Math.round(settings.get_double(key) * 100);
  }

  static setBoolean(schemaId, key, value) {
    const settings = SettingsStore.settings(schemaId);
    if (settings === null) {
      return `Error: the settings schema ${schemaId} is not available`;
    }
    const enabled = DesktopValues.asBool(value);
    try {
      settings.set_boolean(key, enabled);
    } catch (e) {
      return `Error setting ${key}: ${e.message}`;
    }
    return `${key}: ${enabled ? "on" : "off"}`;
  }
}
