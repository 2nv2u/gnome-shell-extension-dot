/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Tool images, the app's one place that touches GdkPixbuf: the three capture
// tiers, all made here.

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { MimeType } from "../../interface.js";

const LOG_PREFIX = "dot-image:";

// The box the chat's copy fits in, aspect kept, 16:9 lands on exactly 160x90
// (twice the old box at half the enlargement).
const THUMB_WIDTH = 160;
const THUMB_HEIGHT = 90;

// JPEG over PNG at the top of the quality ladder, this image gets enlarged,
// and block artefacts are what the user sees.
const THUMB_QUALITY = "100";

// The one full capture a chat keeps on disk, the model crops sections at
// capture resolution, so text surviving the encode matters.
const ORIGINAL_QUALITY = "90";

// Loaded lazily via imports.gi: a missing typelib must not take the module down
// at import time.
class PixbufLoader {
  static load() {
    try {
      imports.gi.versions.GdkPixbuf = "2.0";
      return imports.gi.GdkPixbuf;
    } catch (e) {
      return null;
    }
  }
}

export class ToolImage {
  static #pixbuf = null;

  static pixbuf() {
    if (ToolImage.#pixbuf === null) {
      ToolImage.#pixbuf = PixbufLoader.load() || false;
    }
    return ToolImage.#pixbuf || null;
  }

  // Whether a capture carries more pixels than the user sees. The producer
  // knows its own scale factor, so the common case never opens GdkPixbuf.
  static shrinks(scale) {
    return Number(scale) > 1;
  }

  // base64 in, a Pixbuf out, null when the typelib is missing or the bytes do
  // not decode. Both the resize and the chat's copy of a capture start here.
  static decode(data) {
    const Pixbuf = ToolImage.pixbuf();
    if (Pixbuf === null || !data) {
      return null;
    }
    try {
      const stream = Gio.MemoryInputStream.new_from_bytes(
        GLib.Bytes.new(GLib.base64_decode(data)),
      );
      const image = Pixbuf.Pixbuf.new_from_stream(stream, null);
      stream.close(null);
      return image || null;
    } catch (e) {
      console.warn(LOG_PREFIX, "could not decode the image:", e.message);
      return null;
    }
  }

  // A Pixbuf out as base64, or null. `options` is [key, value] pairs,
  // save_to_bufferv takes **two parallel arrays**; one merged list segfaults.
  static encode(image, type, options = []) {
    const bytes = ToolImage.encodeBytes(image, type, options);
    return bytes ? GLib.base64_encode(bytes) : null;
  }

  // The same encode as bytes, what the chat's media files are written from,
  // so a megabyte of capture is not base64 text on its way to disk.
  static encodeBytes(image, type, options = []) {
    if (!image) {
      return null;
    }
    try {
      const [ok, bytes] = image.save_to_bufferv(
        type,
        options.map((pair) => pair[0]),
        options.map((pair) => pair[1]),
      );
      if (!ok || !bytes) {
        return null;
      }
      return bytes.get_data ? bytes.get_data() : bytes;
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not encode the image as ${type}:`,
        e.message,
      );
      return null;
    }
  }

  // base64 in, JPEG bytes out, the chat's stored original; null costs the
  // stored copy and nothing else, the capture itself is in the turn.
  static toJpegBytes(data, quality = ORIGINAL_QUALITY) {
    const image = ToolImage.decode(data);
    return image
      ? ToolImage.encodeBytes(image, "jpeg", [["quality", String(quality)]])
      : null;
  }

  // A section at capture resolution, cut from the original's pixels; out of
  // bounds is clamped, not refused.
  static crop(data, x, y, width, height) {
    const Pixbuf = ToolImage.pixbuf();
    const image = ToolImage.decode(data);
    if (Pixbuf === null || !image) {
      return null;
    }
    const columns = image.get_width();
    const rows = image.get_height();
    const left = Math.max(0, Math.min(columns - 1, Math.round(Number(x) || 0)));
    const top = Math.max(0, Math.min(rows - 1, Math.round(Number(y) || 0)));
    const wide = Math.max(
      1,
      Math.min(columns - left, Math.round(Number(width) || 1)),
    );
    const high = Math.max(
      1,
      Math.min(rows - top, Math.round(Number(height) || 1)),
    );
    try {
      const part = image.new_subpixbuf(left, top, wide, high);
      // JPEG first, PNG as the fallback, a pixbuf build without the JPEG
      // module still has a PNG one; a bigger crop beats nothing.
      const jpeg = ToolImage.encode(part, "jpeg", [
        ["quality", ORIGINAL_QUALITY],
      ]);
      const encoded = jpeg || ToolImage.encode(part, "png", []);
      if (!encoded) {
        return null;
      }
      console.info(
        LOG_PREFIX,
        `crop ${wide}x${high} at ${left},${top} of a ${columns}x${rows} capture`,
      );
      return {
        data: encoded,
        mime: jpeg ? MimeType.JPEG : MimeType.PNG,
        width: wide,
        height: high,
        x: left,
        y: top,
      };
    } catch (e) {
      console.warn(LOG_PREFIX, "could not crop the capture:", e.message);
      return null;
    }
  }

  // Raw capture bytes into the chat's image row, divided by the scale factor
  // only the shell that drew the picture can state.
  static fromBytes(bytes, mime, scale = 1) {
    const out = { mime: mime || MimeType.PNG, data: "", width: 0, height: 0 };
    const raw =
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (!raw.length) {
      console.warn(LOG_PREFIX, "the shell's capture came back empty");
      return out;
    }
    out.data = GLib.base64_encode(raw);
    if (ToolImage.shrinks(scale)) {
      const small = ToolImage.toLogical(out.data, scale);
      out.data = small.data;
      out.width = small.width;
      out.height = small.height;
    }
    console.info(
      LOG_PREFIX,
      `capture from the shell: ${out.mime} ${raw.length} bytes` +
        `${out.width ? ` → ${out.width}x${out.height} (scale ${scale})` : ""}`,
    );
    return out;
  }

  // The copy the chat keeps and draws: the capture fitted into the thumbnail
  // box; null degrades to a chat that names the capture and shows no picture.
  static thumbnail(image) {
    const Pixbuf = ToolImage.pixbuf();
    const source = ToolImage.decode(image && image.data);
    if (Pixbuf === null || !source) {
      return null;
    }
    const fit = ToolImage.fit(source.get_width(), source.get_height());
    const small =
      fit.width === source.get_width() && fit.height === source.get_height()
        ? source
        : source.scale_simple(fit.width, fit.height, Pixbuf.InterpType.HYPER);
    // JPEG first, PNG as the fallback, a pixbuf build without the JPEG module
    // still has a PNG one; a slightly bigger copy beats nothing.
    const jpeg = ToolImage.encode(small, "jpeg", [["quality", THUMB_QUALITY]]);
    const data = jpeg || ToolImage.encode(small, "png", []);
    if (!data) {
      return null;
    }
    return {
      data: data,
      mime: jpeg ? MimeType.JPEG : MimeType.PNG,
      width: fit.width,
      height: fit.height,
    };
  }

  // Blown up for the screen with **no filtering**, nearest neighbour, so the
  // texture draws 1:1 instead of resampling to a blur.
  static enlarge(pixbuf, scale) {
    const Pixbuf = ToolImage.pixbuf();
    if (Pixbuf === null || !pixbuf || !(scale > 1)) {
      return pixbuf || null;
    }
    return (
      pixbuf.scale_simple(
        pixbuf.get_width() * scale,
        pixbuf.get_height() * scale,
        Pixbuf.InterpType.NEAREST,
      ) || pixbuf
    );
  }

  // Fitted into the box with the aspect kept and never upscaled: a capture
  // smaller than the thumbnail stays the size it is.
  static fit(width, height) {
    const scale = Math.min(
      THUMB_WIDTH / Math.max(1, Number(width) || 1),
      THUMB_HEIGHT / Math.max(1, Number(height) || 1),
      1,
    );
    return {
      width: Math.max(1, Math.round((Number(width) || 1) * scale)),
      height: Math.max(1, Math.round((Number(height) || 1) * scale)),
    };
  }

  // base64 PNG in, base64 PNG out at 1/scale, never upscaled, a failed resize
  // returns the input unchanged; it must not cost the model its screenshot.
  static toLogical(data, scale) {
    const out = { data: data, width: 0, height: 0, scaled: false };
    const factor = 1 / Math.max(1, Number(scale) || 1);
    const Pixbuf = ToolImage.pixbuf();
    if (Pixbuf === null) {
      console.warn(
        LOG_PREFIX,
        "no GdkPixbuf typelib, the image goes to the model as captured",
      );
      return out;
    }
    try {
      const image = ToolImage.decode(data);
      if (!image) {
        return out;
      }
      out.width = image.get_width();
      out.height = image.get_height();
      const to = {
        width: Math.round(image.get_width() * factor),
        height: Math.round(image.get_height() * factor),
      };
      if (to.width === out.width || to.height === out.height) {
        return out;
      }
      const small = image.scale_simple(
        to.width,
        to.height,
        Pixbuf.InterpType.HYPER,
      );
      const png = ToolImage.encode(small, "png", []);
      if (!png) {
        console.warn(
          LOG_PREFIX,
          "the resized PNG came back empty, sending the capture as is",
        );
        return out;
      }
      console.info(
        LOG_PREFIX,
        `image ${out.width}x${out.height} → ${to.width}x${to.height} (scale ${scale})`,
      );
      out.data = png;
      out.width = to.width;
      out.height = to.height;
      out.scaled = true;
      return out;
    } catch (e) {
      console.warn(LOG_PREFIX, "could not resize the tool image:", e.message);
      return out;
    }
  }
}
