/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Clipboard tools, app-local via GDK, permission-gated; the handlers run on
// the main loop already, so the async read suffices.

import GLib from "gi://GLib";
import Gdk from "gi://Gdk?version=4.0";

import * as Utils from "../../extension/utils.js";
import { I18n } from "../i18n.js";
import { NO_ARGS } from "./schema.js";

const LOG_PREFIX = "dot-tools-clipboard:";

export class ClipboardTools {
  // [{name, description, parameters, handler}], the shape the tool table
  // consumes.
  definitions() {
    return [
      {
        name: "clipboard_get",
        description: "Read the current text content of the user's clipboard.",
        parameters: NO_ARGS,
        ask: [
          I18n._("Read the clipboard?"),
          I18n._("Dot wants to read what is copied."),
        ],
        handler: () => ClipboardTools.read(),
      },
      {
        name: "clipboard_set",
        description: "Replace the text content of the user's clipboard.",
        parameters: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "Text to put on the clipboard",
            },
          },
          required: ["text"],
        },
        ask: [
          I18n._("Change the clipboard?"),
          I18n._("Dot wants to replace what is copied."),
        ],
        handler: (args) => ClipboardTools.write(args.text),
      },
    ];
  }

  // The session clipboard, or null when there is no display.
  static clipboard() {
    ClipboardTools.#ensureAsync();
    const display = Gdk.Display.get_default();
    return display === null ? null : display.get_clipboard();
  }

  // Both clipboard calls are awaited, and GJS keeps the C callback required
  // until the method has been promisified.
  static #ensureAsync() {
    Utils.Promisify.ensure([
      [Gdk.Clipboard.prototype, "read_text_async", "read_text_finish"],
      [Gdk.Clipboard.prototype, "store_async", "store_finish"],
    ]);
  }

  static async read() {
    const clipboard = ClipboardTools.clipboard();
    if (clipboard === null) {
      return "Error: no display: the clipboard is unavailable";
    }
    try {
      const result = await clipboard.read_text_async(null);
      const text = Array.isArray(result) ? result[result.length - 1] : result;
      if (!text) {
        return "(clipboard has no text content)";
      }
      return text;
    } catch (e) {
      console.debug(LOG_PREFIX, "clipboard read failed:", e.message);
      return `Error: clipboard read failed: ${e.message}`;
    }
  }

  static write(text) {
    const clipboard = ClipboardTools.clipboard();
    if (clipboard === null) {
      return "Error: no display: the clipboard is unavailable";
    }
    // Gdk.Clipboard.set_text() is not introspectable (introspectable="0" in the
    // Gdk 4 GIR), so the text goes in as a content provider instead.
    clipboard.set_content(
      Gdk.ContentProvider.new_for_value(String(text ?? "")),
    );
    // Best effort: keep the content around after this process exits. Unlike the
    // read, this one takes an io priority before the cancellable.
    clipboard.store_async(GLib.PRIORITY_DEFAULT, null).catch(() => {});
    return "ok";
  }
}
