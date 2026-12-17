/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The window's assembly: the split, the widgets and the callbacks wiring them to the
// window; the window is built once through this, the runtime behaviour stays its own.

import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";

import { I18n } from "../i18n.js";
import { StyleVars } from "./style.js";
import { SurfaceSection } from "./surface/section.js";
import { SurfaceHost } from "./surface/host.js";
import { ChatHeader } from "./chat/header.js";
import { ChatList } from "./chat/list.js";
import { ChatManager } from "../chat/manager.js";
import { ChatStore } from "../chat/store/store.js";
import { ChatStream } from "./stream/stream.js";
import { Composer } from "./composer/composer.js";
import { DropdownMode } from "./dropdownMode.js";
import { SplitLayout } from "./splitLayout.js";
import { WindowContract } from "./contract.js";

export class WindowAssembly {
  // { window }
  constructor(window) {
    this._window = window;
  }

  build() {
    const window = this._window;
    const split = new Adw.OverlaySplitView({
      // A fixed 320 sidebar pushes the split's minimum past the window in the
      // 600–726 px range (Adwaita warns per step); shrinkable keeps it below.
      min_sidebar_width: 240,
      max_sidebar_width: 320,
      show_sidebar: false,
    });
    window._split = split;

    // An `Image` in a surface may draw a picture this chat already holds, and nothing
    // else; the band and the stream read the folder off the chat.
    const mediaDir = () =>
      window.current ? ChatStore.mediaDir(window.current.chatId) : null;

    // The stream reaches the audio stack and the chat acts through callbacks; the
    // question's discs hand over the question they were drawn beside.
    window._stream = new ChatStream({
      speech: () => window._speechRow(),
      onSplit: () => window.splitChat(),
      onReask: (message) => window.acts.reaskFrom(message),
      onDelete: (message) => window.acts.deleteFrom(message),
      // The turn's circles read the extension's icon keys lazily here, so a
      // config re-push needs no stream rebuild.
      icons: () => window.config.icons || {},
      mediaDir: mediaDir,
    });
    window._composer = new Composer({
      onSubmit: () => window.acts._submit(),
      // Stop is the turn's state and the act Escape asks for: the session's
      // cancel, which settles the thinking line and the call circles.
      onStop: () => window.current?.cancel(),
      modelId: () => window._contract.modelId(),
      setModel: (id) => window._contract.setModel(id),
      models: () => (window.config.llm && window.config.llm.models) || [],
      // The journal's clear act: empty the whole scheduled chat from its slot.
      onClearJournal: () => window.acts.clearScheduled(),
      // The journal's ask-now: the clock's ask on demand, from its slot.
      onAskNow: () => window.acts.askNow(),
      // The journal's cadence: a pick moves the row, the clock and the
      // stored copy (the extension writes the key the app cannot).
      onInterval: (minutes) => window.acts.setJournalInterval(minutes),
      // The audio stack the corner's mic face is read off. One row for both
      // halves of the window, see `_speechRow`.
      speech: () => window._speechRow(),
      // A floor that moved must be announced, mutter applies the size hint to
      // a request, not the hint; forced for room.
      onFloor: () => window.announceState(true),
      // The pane's bottom is sized off the overlay bar's own height, published
      // through StyleVars.
      onBarHeight: (height) => StyleVars.setBar(height),
      // The plus button: the window opens the chooser and stages the pick, the
      // send copies it into the chat's workspace and puts its place in the input
      onAttach: () => window.files.attach(),
      // The plus's right-click drops a staged pick (the gesture is composer/composer.js's).
      onClearAttach: () => window.files.drop(),
    });
    // The band holding this chat's A2UI surfaces; its floor is announced like the
    // composer's, the active tab the switch that folds and re-opens the pane.
    window._section = new SurfaceSection({
      onFloor: () => window.announceState(true),
      mediaDir: mediaDir,
      onActivateSurface: (id) => window.surfaces.activateSurface(id),
      onCloseSurface: (id) => window.surfaces.removeSurface(id),
      onPopOutSurface: (id) => window.surfaces.popOutSurface(id),
      onAction: (action) => window.surfaces.actOnSurface(action),
      onLocalAction: (local, surfaceId) =>
        window.surfaces.localActionOnSurface(local, surfaceId),
      // A FilePicker's host pick: the window chooses, copies into the chat's
      // workspace and writes the path back.
      onPickFile: (component, surface) =>
        window.surfaces.pickFileOnSurface(component, surface),
      // The band's drag resizes the pane: the stream's view stands still until
      // the drag lets go.
      onDragBegin: () => window._stream.holdFollow(),
      onDragEnd: () => window._stream.releaseFollow(),
    });
    // The tab's close seats where the window's controls do, a side the shell moves live: re-seat
    // on the layout change, drop the watch with the window.
    window._section.watchDecorationLayout();
    window.connect("destroy", () => window._section.unwatchDecorationLayout());
    // The band and the pop-outs live in their own object (surface/host.js); the pop-out
    // windows go with the pane, a restart brings every surface back as a tab.
    window.surfaces = new SurfaceHost(window);
    window.connect("destroy", () => window.surfaces._closePopouts());

    window._list = new ChatList({
      chats: window.chats,
      // per chat: a row's split/delete are refused by the manager when **that**
      // chat is answering, and a row for another chat stays live while one runs
      isStreaming: (chat) => Boolean(chat) && chat.active,
      // Routed through the window, where a chat act counts as use.
      // The chat itself, not a position: a journal has no row in the list.
      onSwitch: (chat) => window.acts.switchChat(chat),
      onNewChat: () => window.acts.newChat(),
      onSplit: (chat) => window.splitChat(chat),
      onWorkspace: (chat) => window.acts.openWorkspace(chat),
      onDelete: (chat) => window.acts.closeChat(chat),
      // Clicking the row already in front means the keyboard, not a switch,
      // `row-selected` never re-emits for the selected row.
      onFocus: () => window._signals.focusComposer(),
    });

    // Adw.HeaderBar drops the controls facing the other pane inside a split,
    // keeping them at the window's edge.
    const sidebarBar = new Adw.HeaderBar();
    sidebarBar.set_title_widget(
      new Gtk.Label({ label: I18n._("Chats"), css_classes: ["title"] }),
    );
    // The sidebar's header: ChatHeader packs its buttons, and the drop-down
    // toggle joins them whenever the controls are drawn here.
    window._sidebarBar = sidebarBar;
    window._header = new ChatHeader({
      window: window,
      split: split,
      sidebarBar: sidebarBar,
      list: window._list,
      composer: window._composer,
      onNewChat: () => window.acts.newChat(),
      onOpenWorkspace: () => window.acts.openWorkspace(),
      onOpenScheduled: () => window.acts.openScheduled(),
      onSearchChanged: () => window._filterRows(),
    });

    window._layout = new SplitLayout({
      window: window,
      split: split,
      sidebarBar: sidebarBar,
      header: window._header,
      list: window._list,
      section: window._section,
      stream: window._stream,
      composer: window._composer,
    });
    window._layout.build();

    window._mode = new DropdownMode({
      window: window,
      split: split,
      sidebarBar: sidebarBar,
      header: window._header.bar,
    });
    // after build(): rooting makes the header bars subscribe to the split's
    // notifies, and handlers run in connection order.
    window._layout.wire(window._mode);

    window._chats = new ChatManager({
      window: window,
      list: window._list,
      stream: window._stream,
      header: window._header,
      composer: window._composer,
    });
    window._contract = new WindowContract(window);
    window.updateTitle();
    window.updateModelName();
  }
}
