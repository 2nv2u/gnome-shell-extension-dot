/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The window's contract half: what application.js reaches, applyConfig, the tool
// table, and the model, through the window to the widgets and chats.

import { ChatPrompt } from "../chat/prompt.js";
import { LLMModel } from "../../interface.js";

const LOG_PREFIX = "dot-window:";

export class WindowContract {
  // { window }, config, mode, chats, composer and title live on the window.
  constructor(window) {
    this._window = window;
  }

  applyConfig(config) {
    const window = this._window;
    window.config = config || window.config;
    this.applyDropdownMode();
    // The see-through look rides the same push: a settings change re-configures
    // this process rather than restarting it.
    this.applyTransparency();
    // …and so does the home-folder workspace link: what it *is* is re-decided by
    // the state report at the end of applyConfig().
    this.applyWorkspaceLink();
    // The same preference decides the header's workspace-folder button too,
    // applied before refreshHeader redraws.
    this.applyWorkspaceTools();
    // The picker's tooltip and the entry's hint follow the (possibly new) default,
    // and the picker is rebuilt so edited models show up.
    window.updateModelName();
    // The name is a preference too: the header keeps showing the current
    // chat's title next to it.
    window.updateTitle();
    window.tts?.configure(window.config.tts || {});
    // Which TTS engine is enabled decides whether the speaker and stop are drawn
    // at all; a settings change re-applies.
    window.refreshHeader();
    for (const chat of window.chats) {
      chat.tools.setConfig(this.toolConfig());
      // The name and the system prompt are preferences too, a chat that is
      // already open picks up the new instructions on the next turn.
      chat.systemPrompt = ChatPrompt.systemPrompt(window.config);
      // …and so is the client: a chat captures the one it was created with, so
      // every open chat re-takes the rebuilt app-level client (llm.js).
      chat.llm = window.application.llm();
    }
    window.startChats();
    // The scheduled questions ride the same push (chat/ambient.js), guarded
    // because a throw here turns `initialize`'s answer into a D-Bus error.
    try {
      window.syncScheduled();
    } catch (e) {
      console.error(
        LOG_PREFIX,
        `the scheduled questions could not start, ${e.message}`,
      );
    }
  }

  // -- applying the config to the widgets --

  // re-apply the drop-down mode to the widgets and the D-Bus property
  // (applyConfig runs this after a prefs push).
  applyDropdownMode() {
    this._window._mode.apply();
  }

  // The see-through look: the stylesheet keys off a `transparent` class here,
  // the class is the decision, the alpha lives beside the theme colors.
  applyTransparency() {
    const window = this._window;
    if (window.config && window.config.transparent) {
      window.add_css_class("transparent");
    } else {
      window.remove_css_class("transparent");
    }
  }

  // Records the workspace-link preference only; whether the link exists, where
  // it points and its mode are `announceState`'s verdict.
  applyWorkspaceLink() {
    this._window._workspaceLink.configure(this._window.config.workspace);
  }

  // The header's folder button and the composer's attach plus both follow the `workspace`
  // family, the tool table's own reading (`=== true`), kept in one place.
  applyWorkspaceTools() {
    const window = this._window;
    const tools = window.config.tools || {};
    const on = tools.workspace === true;
    // The whole answer to "no button, no plus", `undefined` reads like off.
    // A message, not INFO: a shell-started session runs with no log flags.
    console.log(
      LOG_PREFIX,
      `the workspace folder button and the attach plus: ${
        on ? "drawn" : "hidden"
      } (tools.workspace=${JSON.stringify(tools.workspace)})`,
    );
    window._header.setWorkspaceTools(on);
    window._composer.setWorkspaceTools(on);
  }

  // The tool table's config for a new chat, read off the window's config.
  toolConfig() {
    const config = this._window.config;
    return {
      permissions: config.permissions || {},
      // The families the user offers (absent means both on) and whether the
      // extension exported the shell service.
      tools: config.tools || {},
      shell: config.shell === true,
      // How long a question waits before it is taken away unanswered, one clock
      // covers both gates, which live in the table.
      popup_timeout: config.popup_timeout,
    };
  }

  // -- the tool table the app's own endpoint serves --

  // The current chat's table in the endpoint's flat form: the table served is the
  // table the chat is looking at, gate and all.
  endpointTools() {
    const current = this._window.current;
    const table = current ? current.tools : null;
    return table ? table.endpointTools() : [];
  }

  // A server connected, dropped or changed its list: every open chat rebuilds its
  // table, so the model is offered what the pool has now (signals.js).
  refreshTools() {
    for (const chat of this._window.chats) {
      chat.tools.setConfig(this.toolConfig());
    }
  }

  // Every tool the app implements, policy aside, the preferences page lists
  // these so each one gets its own allow/ask/deny choice.
  toolCatalog() {
    const current = this._window.current;
    const table = current ? current.tools : null;
    if (!table) {
      return "[]";
    }
    return JSON.stringify(table.catalog());
  }

  async callTool(name, args, origin) {
    const current = this._window.current;
    if (!current) {
      return {
        result: `Error: no chat, '${name}' cannot run`,
        success: false,
      };
    }
    return current.tools.call(name, args, origin);
  }

  // -- the chat's model --

  // The id the current chat answers with; before any chat exists, the model the
  // list puts first, `llm.model` only arrives from a standalone config.json.
  modelId() {
    const window = this._window;
    if (window.current) {
      return window.current.model;
    }
    const llm = window.config.llm || {};
    return llm.model || LLMModel.defaultId(llm.models);
  }

  setModel(id) {
    const window = this._window;
    if (!id) {
      return;
    }
    if (window.current) {
      window.current.model = id;
    } else {
      // Before the first chat exists the pick lands on the configured
      // default, so that chat starts on it too.
      window.config.llm = { ...(window.config.llm || {}), model: id };
    }
    window.updateModelName();
  }
}
