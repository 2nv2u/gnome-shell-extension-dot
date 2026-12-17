/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The shape this process's services share: the window, the table's chat link read
// at call time, the table is built before the session exists.

export class LocalService {
  constructor(window, table = null) {
    this._window = window;
    this._table = table;
  }

  // The owning chat, read at call time: the table outlives no session.
  chat() {
    return this._table ? this._table.media : null;
  }

  // The no-chat refusal, in the caller's log voice, the caller's `LOG_PREFIX`
  // rides through as the parameter so the journal line stays the service's own.
  noChat(LOG_PREFIX, name, verb) {
    console.warn(LOG_PREFIX, `${name}: no chat to ${verb} in`);
    return `Error: ${name} has no chat to ${verb} in.`;
  }
}
