/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The assistant window: what being opened means, the two state reports, the contract
// surface and the runtime the widgets call; the build is assembly.js's, the acts acts.js's.

import GLib from "gi://GLib";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import Adw from "gi://Adw?version=1";
import * as Utils from "../../extension/utils.js";

import {
  ASSISTANT_NAME,
  ChatState,
  WindowState,
  WINDOW_WIDTH,
  WINDOW_HEIGHT,
} from "../../interface.js";
import { AppStyle, StyleVars } from "./style.js";
import { A2Style } from "../a2ui/style.js";
import { WorkspaceFiles } from "./workspaceFiles.js";
import { WorkspaceLink } from "../chat/workspaceLink.js";
import { Engine } from "../engine.js";
import { IdleWatch } from "./idleWatch.js";
import { ServerPool } from "../mcp/pool.js";
import { WindowActs } from "./acts.js";
import { WindowAssembly } from "./assembly.js";
import { WindowSignals } from "./signals.js";

const LOG_PREFIX = "dot-window:";

export const AssistantWindow = GObject.registerClass(
  class AssistantWindow extends Adw.ApplicationWindow {
    constructor(application) {
      super({
        application: application,
        // a constant, not a preference, hosted and standalone runs match.
        title: ASSISTANT_NAME,
        default_width: WINDOW_WIDTH,
        default_height: WINDOW_HEIGHT,
        // no width_request: the layout's own minimum (content ~400, more with
        // the sidebar expanded), a smaller window is dragged past, with warnings.
      });
      this.application = application;
      this.engine = Engine.get();
      // external MCP servers, shared by every chat: one session per configured
      // server (mcp/pool.js), each chat's table lists what it has connected.
      this.mcp = ServerPool.get();
      this.config = application.config || {};
      this.chats = [];
      // The two reports (announceState()), seeded idle/closed: restored chats
      // are nobody using them, so the strip comes up at its minimum height.
      this._chatState = ChatState.IDLE;
      this._windowState = WindowState.CLOSED;
      // The session's idle clock: the window owns it, and when it runs out the
      // window reports `idle` in chat_state.
      this._idleWatch = new IdleWatch({
        minutes: this.config.idle_timeout,
        streamActive: () => this.streamActive,
        report: () => {
          // On screen with a conversation is being used: re-arm, don't report,
          // the strip's height follows `window_state`.
          if (this.visible && !this.pristine) {
            this._idleWatch.touch();
            return;
          }
          this.announceState();
        },
      });

      // The chat's workspace link (chat/workspaceLink.js), same verdict as
      // the panel icon: moves with the chat, read-only while idle.
      this._workspaceLink = new WorkspaceLink();
      this._workspaceLink.configure(this.config.workspace);
      // The composer's plus and the surface's FilePicker share one path (workspaceFiles.js):
      // the pick, the overwrite ask, the copy, the staged file the send reads.
      this.files = new WorkspaceFiles(this);
      // The chat acts — new/switch/close, re-ask and delete behind the confirm, the
      // journal's acts — live in their own object (acts.js); the wiring calls into it.
      this.acts = new WindowActs(this);

      AppStyle.ensure();
      // The A2UI widgets' own stylesheet, beside the window's, a2ui/style.js
      // (the widgets ride the band and the ask popup).
      A2Style.ensure();
      // The session's theme knows Dot's own glyphs once this process registered
      // the icons/ directory, three levels up from this module (utils.js Icons).
      Utils.Icons.register(
        Gio.File.new_for_uri(import.meta.url)
          .get_parent()
          .get_parent()
          .get_parent()
          .get_child("icons")
          .get_path(),
      );
      new WindowAssembly(this).build();
      this._mode.apply();
      // the header's folder button follows the `workspace` family; the config
      // here is the standalone one, a hosted run re-applies it on `initialize`.
      this._contract.applyWorkspaceTools();
      this._signals = new WindowSignals({
        window: this,
        header: this._header,
        composer: this._composer,
      });
      this._signals.connect();

      console.info(LOG_PREFIX, "window built");
    }

    // -- chats --

    // Service mode defers the chats until the config arrives.
    startChats() {
      this._chats.startChats();
    }

    // What being opened means is decided here, idle lands fresh, else as left;
    // a prompt mid-flight is never moved (ambient-advice §8).
    open() {
      if (
        !this._chats.promptPending &&
        this._reportedChat() === ChatState.IDLE
      ) {
        this.setPristine();
      }
      this.present();
    }

    // The landing page; answers with a verdict a caller in another process
    // cannot see otherwise.
    setPristine() {
      if (this.chatActive) {
        // refused, re-assert the real states so the shell sizes the strip off
        // what is true, not what was asked for.
        this.announceState(true);
        return false;
      }
      // Sidebar closed and a fresh chat; announced forced, the re-broadcast is
      // what shrinks a stretched strip.
      this._split.show_sidebar = false;
      this.acts.newChat();
      this.announceState(true);
      return true;
    }

    splitChat(chat = this.current) {
      this.activity();
      this._chats.splitChat(chat);
      this._signals.focusComposer();
    }

    // `chat_switch`'s index is a position in `toolChats()`; outside it, refused.
    // The keyboard follows only into a chat that can be typed in (journals can't).
    switchChatIndex(index) {
      this.activity();
      const switched = this._chats.switchChatIndex(index);
      if (switched && !this.current.scheduled) {
        this._signals.focusComposer();
      }
      return switched;
    }

    // The way back from outside: a clicked notification, a popped surface's
    // open-chat button; the chat resolved at the act, gone, the window just comes up.
    openChat(chatId) {
      const chat = this.chats.find((one) => one.chatId === chatId) || null;
      if (chat) {
        this.acts.switchChat(chat);
      }
      this.present();
    }

    chatList() {
      return this._chats.chatList();
    }

    // `chat_read`'s index is a position in the same list, read without moving.
    chatAt(index) {
      return this._chats.toolChat(index);
    }

    rebuildStream(chat) {
      this._stream.rebuild(chat);
      this.updateComposerPlacement();
      // A staged file belongs to the chat it was picked in: the move away from it
      // drops it, the plus's tooltip with it.
      if (this.files.staged && (!chat || this.files.staged.chatId !== chat.chatId)) {
        this.files.drop();
      }
    }

    // The band and the pop-outs live in their own object (surface/host.js),
    // the wiring calls into it; the chat and the tool table read these two.
    showSection(surface) {
      this.surfaces.showSection(surface);
    }

    // The band's canvas size, for surface_assess (tool/surface/form.js).
    canvasSize() {
      return this.surfaces.canvasSize();
    }

    // The window's word for the landing page, a property of the chat both
    // contract reports read off.
    get pristine() {
      return !this.current || this.current.isEmpty;
    }

    // Empty chat: the stream steps aside and the composer floats, landing state;
    // chat-manager's MESSAGE_CREATED handler calls this public.
    updateComposerPlacement() {
      const pristine = this.pristine;
      this._stream.setScrollVisible(!pristine);
      this._composer.setLanding(pristine);
      this._layout.setLandingMark(pristine);
    }

    _filterRows() {
      this._chats.rebuildRows();
    }

    // Any chat answering, panel `busy` and the idle clock read this; the
    // window's own acts read `chatActive`.
    get streamActive() {
      return this._chats.streamActive;
    }

    // The chat in front answering, composer, note row, refusals and plus all
    // follow it, so one chat's turn never freezes another.
    get chatActive() {
      return this._chats ? this._chats.chatActive : false;
    }

    // chats created yet? (service mode waits for the config; application.js
    // falls back after a timeout).
    get started() {
      return this._chats.started;
    }

    get current() {
      return this._chats ? this._chats.current : null;
    }

    // the shared TTS engine (manager.js): re-configured on daemon-up, and
    // the bubbles' speakers reach it through `_speechRow`, never this getter.
    get tts() {
      return this._chats ? this._chats.tts : null;
    }

    updateTitle() {
      // the conversation's own name; only a window with no chat falls back to
      // the assistant's, so the header is never empty.
      const chat = this._chats.chatName(this.current);
      this._header.updateTitle(
        GLib.markup_escape_text(chat || ASSISTANT_NAME, -1),
      );
    }

    // `chat_state`, derived not assigned; the window's visibility counts only for
    // a scheduled journal.
    _reportedChat() {
      if (this.streamActive) {
        return ChatState.BUSY;
      }
      if (this._idleWatch.idle) {
        return ChatState.IDLE;
      }
      if (this.pristine) {
        return ChatState.IDLE;
      }
      // A journal counts as worth continuing only on screen, no row to return
      // to.
      if (!this.visible && this.current.scheduled !== "") {
        return ChatState.IDLE;
      }
      return ChatState.ACTIVE;
    }

    // `window_state`, what the shell sizes a docked strip by; a different
    // question than the chat's, which is why there are two reports.
    _reportedWindow() {
      if (!this.visible) {
        return WindowState.CLOSED;
      }
      if (this._split && this._split.show_sidebar) {
        return WindowState.OPEN;
      }
      // A growing draft moves the window's minimum, not the three-value state,
      // mutter raises the shell's request to the minimum.
      return this.pristine ? WindowState.PRISTINE : WindowState.OPEN;
    }

    // Both reports leave here, read-only on the bus; `force` re-broadcasts,
    // GDBusProxy never re-reads its cache.
    announceState(force = false) {
      const chat = this._reportedChat();
      const windowState = this._reportedWindow();
      // The link reads this verdict before the dedupe, switching chats leaves
      // `chat_state` active and still moves the link.
      this._workspaceLink.sync(this.current ? this.current.chatId : null, chat);
      const chatChanged = force || chat !== this._chatState;
      const windowChanged = force || windowState !== this._windowState;
      if (!chatChanged && !windowChanged) {
        return;
      }
      this._chatState = chat;
      this._windowState = windowState;
      // the service is gone on the way out, shutdown destroys the window
      // before dropping the contract, and an unmap arrives through it.
      const service = this.application.service;
      if (chatChanged) {
        // console.log, not INFO: both sides of "the icon never took" must be in
        // the journal with no debug flag.
        console.log(LOG_PREFIX, `chat state: ${chat}`);
        if (service) {
          service.chat_state = chat;
        }
      }
      if (windowChanged) {
        // console.log, not INFO: both sides of "the strip did not change height"
        // must be in the journal with no debug flag.
        console.log(LOG_PREFIX, `window state: ${windowState}`);
        if (service) {
          service.window_state = windowState;
        }
      }
    }

    // Any use re-arms the clock; typing without sending is not use, a draft
    // nobody submits is not a conversation.
    activity() {
      this._idleWatch.touch();
      this.announceState();
    }

    // teardown: the clock's source is 30 minutes long, still in flight at exit,
    // and its callback reads the window it was built with.
    stopIdle() {
      this._idleWatch.stop();
    }

    // …and the scheduled questions' clocks are this window's chats' to run, so
    // they stop with it.
    stopScheduled() {
      this._chats.stopScheduled();
    }

    // The preferences may have added, edited or removed a question while the app
    // ran: the journals and the clocks are re-made from what arrived.
    syncScheduled() {
      this._chats.syncScheduled();
    }

    // …and the home-folder link is this process's, so it does not outlive it:
    // the link goes, the workspace goes back writable (chat/workspaceLink.js).
    closeWorkspaceLink() {
      this._workspaceLink.close();
    }

    // -- the extension's contract (contract.js) --

    applyConfig(config) {
      this._contract.applyConfig(config);
      // a settings change re-configures this app rather than restarting it, so
      // the clock is re-timed from here, opening prefs is using the assistant.
      this._idleWatch.configure(config.idle_timeout);
      // Both reports re-broadcast with the config: the extension re-pushes on
      // every return, and the proxy cache is all the shell has.
      this.announceState(true);
    }

    // the tool table's config for a chat being created (manager.js builds
    // each ToolTable with it), read off this window's config.
    toolConfig() {
      return this._contract.toolConfig();
    }

    // a prompt from the shell: text or a capture by its mime, instruction or
    // content half (manager.js).
    ask(input, type, execute, scale) {
      this._chats.ask(input, type, execute, scale);
    }

    send(text) {
      this._chats.send(text);
    }

    updateModelName() {
      this._composer.updateModelName();
    }

    // the endpoint's flat rows for the app's own /mcp server (mcp/endpoint.js
    // reads them through the source application.js hands it).
    endpointTools() {
      return this._contract.endpointTools();
    }

    // A server connected or dropped: rebuild every chat's table.
    refreshTools() {
      this._contract.refreshTools();
    }

    toolCatalog() {
      return this._contract.toolCatalog();
    }

    callTool(name, args, origin) {
      return this._contract.callTool(name, args, origin);
    }

    // -- header state --

    refreshHeader() {
      const active = this.chatActive;
      // The turn's two ends, CHANGED fires at both, so the report goes out
      // here; the note row retires and the header follows (stream/stream.js).
      this._stream.setTurnActive(active);
      this.announceState();
      this._header.refresh(active, this.current);
      // The two speech controls on the same beat, also where daemon up/down
      // and a re-pushed config land (window-signals calls nothing else).
      this._stream.refreshSpeech();
      this._composer.refreshAudio();
      this.syncScheduledMark();
      this.acts.syncJournalClear();
      this.acts.syncJournalCadence();
    }

    // The journal's disc carries "on screen", the pressed state lets go with
    // the window.
    syncScheduledMark() {
      this._header.setScheduledOpen(
        this.visible && Boolean(this.current) && this.current.scheduled !== "",
      );
    }

    // The audio stack as one row of verdicts and calls for the composer's corner
    // and the bubbles; neither widget reaches the window or the bus.
    _speechRow() {
      const config = this.config || {};
      const audio = (this.engine && this.engine.cachedAudioStatus()) || {};
      return {
        configured: (config.tts && config.tts.engine) || "mock",
        sttConfigured: (config.stt && config.stt.engine) || "mock",
        engine: this.engine || null,
        tts: this.tts,
        stt: audio.stt || null,
        playing: () => Boolean(this.tts && this.tts.isPlaying()),
        speak: (text) => this.tts?.speakSentence(text),
        stop: () => this.tts?.stopPlayback(),
      };
    }

    // The only place a GTK4 window learns its height; three readers, fed from no
    // signal.
    vfunc_size_allocate(width, height, baseline) {
      super.vfunc_size_allocate(width, height, baseline);
      StyleVars.setHeight(height);
      this._composer.setWindowHeight(height);
      // The band's ceiling is the same half the field lives under, so it reads
      // the same number from the same allocation.
      this._section.setWindowHeight(height);
      this._stream.reflowNotesSoon();
    }

    vfunc_close_request() {
      const service = this.application.service;
      if (service && service.hosted) {
        // Hosted: the extension keeps the app alive to answer the panel, so
        // closing the window hides it and the panel button brings it back.
        this.hide();
        service.display = false;
        return true;
      }
      // Standalone: nothing holds the process, so closing quits it, hiding
      // would leave a process with no window.
      console.info(
        LOG_PREFIX,
        "no extension hosting this app, closing quits it",
      );
      this.application.quit();
      return true;
    }
  },
);
