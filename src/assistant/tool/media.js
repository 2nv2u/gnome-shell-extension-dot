/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat's own captures read back, a section cut at capture resolution,
// app-local so it works with the shell service off.

import GLib from "gi://GLib";

import { I18n } from "../i18n.js";
import { ToolImage } from "./image.js";

const LOG_PREFIX = "dot-tools-media:";

// How big a section may be, the point is a section the model can read;
// the whole picture again costs the same pixels and answers nothing.
const MAX_SECTION_PIXELS = 2000 * 2000;

export class MediaTools {
  // `media` is a getter, the table is built before the session exists, so a
  // handler reaches the session as it is when the call runs.
  constructor(media) {
    this._media = media;
  }

  // [{name, description, parameters, handler}], the shape the tool table
  // consumes.
  definitions() {
    return [
      {
        name: "screenshot_region",
        description:
          "Cut a section out of the screenshot this chat last captured and get " +
          "it back at the resolution it was captured at, use it when the " +
          "capture was too coarse to read. Ask in the screenshot's own pixel " +
          "coordinates; only the newest capture is stored.",
        parameters: {
          type: "object",
          properties: {
            x: {
              type: "number",
              description: "Left edge, in screenshot pixels",
            },
            y: {
              type: "number",
              description: "Top edge, in screenshot pixels",
            },
            width: {
              type: "number",
              description: "Width, in screenshot pixels",
            },
            height: {
              type: "number",
              description: "Height, in screenshot pixels",
            },
          },
          required: ["x", "y", "width", "height"],
        },
        ask: [
          I18n._("Look at part of the screenshot?"),
          I18n._(
            "Dot wants to cut a section out of the screenshot this chat " +
              "captured and read it at full size.",
          ),
        ],
        handler: (args) => this.region(args),
      },
    ];
  }

  async region(args = {}) {
    const chat = this._media ? this._media() : null;
    if (chat === null) {
      return {
        result: "Error: no chat to read a capture from",
        success: false,
      };
    }
    const shot = chat.original;
    if (!shot) {
      return {
        result:
          "Error: this chat has no stored screenshot, call gnome::screenshot " +
          "first, or attach one",
        success: false,
      };
    }
    const data = MediaTools._pixels(chat, shot);
    if (!data) {
      return {
        result:
          `Error: the stored screenshot could not be read` +
          `${shot.file ? ` from ${shot.file}` : ""}`,
        success: false,
      };
    }
    const wide = Number(args.width) || 0;
    const high = Number(args.height) || 0;
    if (wide <= 0 || high <= 0) {
      return {
        result: "Error: width and height have to be positive pixel counts",
        success: false,
      };
    }
    if (wide * high > MAX_SECTION_PIXELS) {
      return {
        result:
          `Error: ${wide}x${high} is the whole picture again, this tool is for ` +
          "a section small enough to read",
        success: false,
      };
    }
    const crop = ToolImage.crop(data, args.x, args.y, wide, high);
    if (!crop) {
      return {
        result:
          "Error: the capture could not be cropped, no GdkPixbuf typelib, or " +
          "the stored bytes do not decode",
        success: false,
      };
    }
    // The crop's place in the picture it came from, the model can ask for the
    // neighbouring part next instead of guessing.
    const meta = {
      x: crop.x,
      y: crop.y,
      width: crop.width,
      height: crop.height,
      of: { width: shot.width, height: shot.height },
    };
    return {
      result: JSON.stringify(meta, null, 2),
      images: [crop],
      success: true,
    };
  }

  // The capture's pixels, memory while the chat holds them, the folder after
  // a flush; read synchronously, the encode already runs on the main loop.
  static _pixels(chat, shot) {
    if (shot.data) {
      return shot.data;
    }
    if (!shot.file) {
      return null;
    }
    const file = chat.dir.resolve_relative_path(shot.file);
    try {
      const [, bytes] = file.load_contents(null);
      return bytes ? GLib.base64_encode(bytes) : null;
    } catch (e) {
      console.warn(LOG_PREFIX, `could not read ${file.get_path()}:`, e.message);
      return null;
    }
  }
}
