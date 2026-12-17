/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The marker a failed call answers with, the family's convention, and the one
// test the gate, the record's tint and the copy disc all read

export class ToolResult {
  // Whether an answer reads as a failure: the `Error:` prefix, the same word the
  // note row tints red and a reopened chat re-decides from the stored text.
  static isError(text) {
    return String(text || "").startsWith("Error:");
  }
}
