/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// How a tool call arrives off the wire: the name cut and the arguments parsed
// however written, one owner, so the live turn, the rebuild and the record agree.

export class ToolCall {
  // The name cut into source and tool: `::` for the model, the **first** `.` for
  // the endpoint (names may hold a dot), or bare.
  static split(name) {
    const text = String(name || "");
    const pair = text.indexOf("::");
    if (pair > 0) {
      return { service: text.slice(0, pair), bare: text.slice(pair + 2) };
    }
    const dot = text.indexOf(".");
    if (dot > 0) {
      return { service: text.slice(0, dot), bare: text.slice(dot + 1) };
    }
    return { service: "", bare: text };
  }

  // The arguments, however the wire carries them. Unparseable reaches the tool as
  // `{_raw}`, the model sees what it asked, and a corrupt entry cannot break the rebuild.
  static args(raw) {
    try {
      return JSON.parse(raw || "{}");
    } catch (e) {
      return { _raw: raw };
    }
  }

  // The parse as a verdict, not a value: the caller answers a broken string itself,
  // for `{}` cannot tell missing from broken, a tool on it answers for arguments it never got.
  static parsed(raw) {
    if (raw && typeof raw === "object") {
      return { ok: true, value: raw };
    }
    if (typeof raw !== "string") {
      return { ok: false, value: null };
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        ok: Boolean(parsed) && typeof parsed === "object",
        value: parsed && typeof parsed === "object" ? parsed : null,
      };
    } catch (e) {
      return { ok: false, value: null };
    }
  }
}
