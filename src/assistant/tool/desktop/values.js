/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The argument coercions every desktop tool reads through: arguments arrive as
// the wire carried them, one place decides what a boolean and a bounded count mean.

export class DesktopValues {
  static asBool(value) {
    if (typeof value === "boolean") {
      return value;
    }
    if (typeof value === "number") {
      return value !== 0;
    }
    return ["true", "1", "yes", "on"].includes(
      String(value ?? "")
        .trim()
        .toLowerCase(),
    );
  }

  static limit(value, defaultValue, maximum) {
    const parsed = parseInt(value, 10);
    if (Number.isNaN(parsed)) {
      return defaultValue;
    }
    return Math.max(1, Math.min(parsed, maximum));
  }
}
