/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Who asked for a tool call, a chat turn needs no label, a call over the
// `/mcp` endpoint does.

import { I18n } from "../i18n.js";

export class ToolOrigin {
  static MCP = "mcp";

  // The one line the form, confirmation and announcement show, or "", the
  // chat's own turn is the conversation the user is already looking at.
  static text(origin) {
    if (!origin || origin.via !== ToolOrigin.MCP) {
      return "";
    }
    const client = String(origin.client || "").trim();
    return client
      ? I18n._("asked by an MCP client, {client}", "{client}", client)
      : I18n._("asked by an MCP client on this machine");
  }
}
