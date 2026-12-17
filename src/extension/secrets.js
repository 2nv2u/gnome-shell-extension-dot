/* =============================================================================================================
	Dot
=================================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
================================================================================================================= */

// The model API keys: the GNOME keyring (libsecret), a 0600 file when its
// typelib is missing. dconf holds no key at rest — `llm-models` rows go out
// empty, the push fills them from here (settingsBridge.js).

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { APPLICATION_ID } from "../interface.js";

const LOG_PREFIX = "dot-extension:";

export class Secrets {
  // Loaded once, the typelib is a hard import failure, so the dynamic import
  // inside a guard is the only way a machine without libsecret keeps working.
  static #secret = null;
  static #tried = false;
  static #schema = null;

  // The keyring when it loaded, else the file: which half answers is worth one
  // line, and the probe reads it to know what to pin.
  static async backend() {
    return (await Secrets.#load()) ? "keyring" : "file";
  }

  // The key for one model row, "" when none is stored.
  static async get(modelId) {
    const id = String(modelId || "");
    if (!id) {
      return "";
    }
    if (await Secrets.#load()) {
      const value = await new Promise((resolve) => {
        Secrets.#secret.password_lookup(
          Secrets.#schema,
          { model: id },
          null,
          (_source, result) => {
            try {
              resolve(Secrets.#secret.password_lookup_finish(result) ?? "");
            } catch (e) {
              console.warn(
                LOG_PREFIX,
                `the keyring could not answer for '${id}':`,
                e.message,
              );
              resolve(null);
            }
          },
        );
      });
      // A refusal is the keyring's own (locked, unreachable), the file answers
      // instead; an empty answer is a row with no key, and is final.
      if (value !== null) {
        return value;
      }
    }
    const data = await Secrets.#readFile();
    return data[id] ?? "";
  }

  // Whether a row has a key, the page's "set"/"not set" detail asks with.
  static async has(modelId) {
    return (await Secrets.get(modelId)) !== "";
  }

  // Store one key, an empty value clears it. True when the key landed in one
  // of the two homes, false when neither took it — the dialog keeps itself open
  // on a false, the migration leaves the plaintext row alone.
  static async set(modelId, value) {
    const id = String(modelId || "");
    if (!id) {
      return false;
    }
    const key = String(value ?? "");
    if (await Secrets.#load()) {
      const stored = await new Promise((resolve) => {
        const done = (_source, result) => {
          try {
            resolve(
              key
                ? Secrets.#secret.password_store_finish(result)
                : (Secrets.#secret.password_clear_finish(result), true),
            );
          } catch (e) {
            console.warn(
              LOG_PREFIX,
              `the keyring could not store '${id}':`,
              e.message,
            );
            resolve(false);
          }
        };
        if (key) {
          Secrets.#secret.password_store(
            Secrets.#schema,
            { model: id },
            Secrets.#secret.COLLECTION_DEFAULT,
            `Dot: ${id} API key`,
            key,
            null,
            done,
          );
        } else {
          Secrets.#secret.password_clear(
            Secrets.#schema,
            { model: id },
            null,
            done,
          );
        }
      });
      if (stored) {
        return true;
      }
    }
    try {
      const data = await Secrets.#readFile();
      if (key) {
        data[id] = key;
      } else {
        delete data[id];
      }
      await Secrets.#writeFile(data);
      return true;
    } catch (e) {
      console.error(
        LOG_PREFIX,
        `the key for '${id}' could not be stored:`,
        e.message,
      );
      return false;
    }
  }

  // The rows as the push sends them: each one's key read from the store, a
  // legacy plaintext key (the migration's store having failed) riding as it
  // came, so the wire works either way and dconf keeps its copy to retry.
  static async fill(models) {
    const filled = [];
    for (const row of models) {
      filled.push({
        ...row,
        apiKey: (await Secrets.get(row.id)) || row.apiKey || "",
      });
    }
    return filled;
  }

  static async #load() {
    if (Secrets.#tried) {
      return Secrets.#secret;
    }
    Secrets.#tried = true;
    try {
      Secrets.#secret = (await import("gi://Secret")).default;
      Secrets.#schema = new Secrets.#secret.Schema(
        APPLICATION_ID,
        Secrets.#secret.SchemaFlags.NONE,
        { model: Secrets.#secret.SchemaAttributeType.STRING },
      );
    } catch (e) {
      Secrets.#secret = null;
      console.warn(
        LOG_PREFIX,
        "libsecret is not available, the API keys go to the file:",
        e.message,
      );
    }
    return Secrets.#secret;
  }

  // The fallback's home, beside the app's own data dir.
  static #file() {
    return Gio.File.new_for_path(
      GLib.build_filenamev([GLib.get_user_data_dir(), "dot", "keys.json"]),
    );
  }

  // Async file IO throughout: this also runs inside GNOME Shell.
  static #readFile() {
    return new Promise((resolve) => {
      const file = Secrets.#file();
      file.load_contents_async(null, (source, result) => {
        try {
          const [, bytes] = source.load_contents_finish(result);
          resolve(JSON.parse(new TextDecoder().decode(bytes)));
        } catch (e) {
          // Missing or unreadable reads as no keys, the write reports a real
          // failure.
          resolve({});
        }
      });
    });
  }

  // Like `mkdir -p`, without blocking.
  static #makeDirs(dir) {
    return new Promise((resolve) => {
      dir.make_directory_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
        try {
          dir.make_directory_finish(result);
          resolve();
        } catch (e) {
          const parent = dir.get_parent();
          if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) && parent) {
            Secrets.#makeDirs(parent).then(() => Secrets.#makeDirs(dir)).then(resolve);
          } else {
            // Exists already, or the write below reports it.
            resolve();
          }
        }
      });
    });
  }

  // PRIVATE: only the user can read the file (0600), the keyring's own rule
  // for a machine without it.
  static async #writeFile(data) {
    await Secrets.#makeDirs(Secrets.#file().get_parent());
    const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(data)));
    await new Promise((resolve, reject) => {
      const file = Secrets.#file();
      file.replace_contents_bytes_async(
        bytes,
        null,
        false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        null,
        (source, result) => {
          try {
            source.replace_contents_finish(result);
            resolve();
          } catch (e) {
            reject(e);
          }
        },
      );
    });
  }
}