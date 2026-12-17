/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The split view's wiring: the two ToolbarViews, the breakpoint, the layout audit, the
// sidebar mirror, the header's toggle follows the split's show-sidebar, not its own.

import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";

const LOG_PREFIX = "dot-window:";

export class SplitLayout {
  // { window, split, sidebarBar, header, list, section, stream, composer }, header is
  // the ChatHeader; the rest are the widgets the split packs.
  constructor({
    window,
    split,
    sidebarBar,
    header,
    list,
    section,
    stream,
    composer,
  }) {
    this._window = window;
    this._split = split;
    this._sidebarBar = sidebarBar;
    this._header = header;
    this._list = list;
    this._section = section;
    this._stream = stream;
    this._composer = composer;
  }

  // Pack both panes and root the split in the window.
  build() {
    const sidebarView = new Adw.ToolbarView();
    sidebarView.add_top_bar(this._sidebarBar);
    const sidebarBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    // New chat is the sidebar's first action: the plus sits above the list,
    // and new chats join that list at the top.
    sidebarBox.append(this._list.newChatButton);
    sidebarBox.append(this._list.scrolledWindow);
    sidebarView.set_content(sidebarBox);

    const contentView = new Adw.ToolbarView();
    contentView.add_top_bar(this._header.bar);

    // The chat pane's overlay: the stream is its main child, so the conversation gets
    // the whole pane, the bar's room rides re-published rules.
    const content = new Gtk.Overlay();
    content.add_css_class("chat-pane");
    content.set_child(this._stream.scrolledWindow);
    // Tree order is paint order: the bar in first, the disc in front of everything at
    // the bottom; both are placed by their own alignment.
    content.add_overlay(this._composer.widget);
    content.add_overlay(this._stream.scrollBackButton);
    // The bar is measured (its floor is how a draft reaches the strip's height) and the
    // disc is not, a measured disc would jump the window's minimum.
    content.set_measure_overlay(this._composer.widget, true);

    // The surface band is a measured child of the pane, not an overlay child: the strip's
    // minimum has to learn the band exists.
    const column = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    column.append(this._section.widget);
    column.append(content);
    content.set_vexpand(true);

    // The mark takes the main-child slot: tree order is paint order, no z-index in GTK,
    // and the other way round draws the face across the text.
    const pane = new Gtk.Overlay();
    this._landingMark = new Gtk.Box({
      css_classes: ["landing-mark"],
      can_target: false,
      hexpand: true,
      vexpand: true,
      visible: false,
    });
    pane.set_child(this._landingMark);
    pane.add_overlay(column);
    pane.set_measure_overlay(column, true);
    contentView.set_content(pane);

    // The wheel belongs to the chat, not the message list: the pointer rests over the
    // composer while an answer is read, forwarded to the stream.
    const wheel = new Gtk.EventControllerScroll({
      flags: Gtk.EventControllerScrollFlags.VERTICAL,
    });
    wheel.connect("scroll", (_controller, _dx, dy) =>
      this._stream.scrollBy(dy),
    );
    this._composer.widget.add_controller(wheel);

    this._split.set_sidebar(sidebarView);
    this._split.set_content(contentView);
    this._window.set_content(this._split);

    // Narrow window: the sidebar overlays the chat. apply/unapply, never add_setter,
    // the value argument changed type across Adwaita versions.
    const narrow = new Adw.Breakpoint({
      condition: Adw.BreakpointCondition.parse("max-width: 700sp"),
    });
    narrow.connect("apply", () => {
      this._split.collapsed = true;
    });
    narrow.connect("unapply", () => {
      this._split.collapsed = false;
    });
    this._window.add_breakpoint(narrow);

    // One-shot layout audit: the split's minimum must stay under Adwaita's 360 px
    // window minimum, or the breakpoint bin warns on every resize step.
    this._window.connect("map", () => {
      const h = Gtk.Orientation.HORIZONTAL;
      const [splitMin] = this._split.measure(h, -1);
      const [sideMin] = sidebarView.measure(h, -1);
      const [contMin] = contentView.measure(h, -1);
      console.debug(
        LOG_PREFIX,
        `min widths: split=${splitMin} sidebar=${sideMin} content=${contMin}`,
      );
    });

    // Coming back to a hidden window re-measures: land on the newest message, and a row
    // drawn while hidden packed its circles with no width (turn/notes.js `#flow`).
    this._window.connect("map", () => {
      this._stream.scrollToBottomSoon();
      this._stream.reflowNotesSoon();
    });
  }

  // Show/hide is `set_visible`, not CSS, GTK registers no `display`, and an invisible
  // mark stays out of measurement, allocation and paint.
  setLandingMark(visible) {
    this._landingMark.set_visible(visible);
  }

  // Run after build(): handlers run in connection order, and a header bar subscribes
  // to the same notifies when it is rooted.
  wire(mode) {
    // The split writes show-sidebar behind our back, so the button mirrors it, a toggle
    // with its own state reads as on while nothing shows.
    this._split.connect("notify::show-sidebar", () => {
      const show = this._split.show_sidebar;
      this._header.setSidebarActive(show);
      mode.place();
      // Shown or hidden the list changes the chat's width, and a turn's circle lines
      // are packed at that width (turn/notes.js `#flow`).
      this._stream.reflowNotesSoon();
      // The report changes either way; only showing the list
      // counts as use, the clock is a session timeout, closing it is not a conversation.
      if (show) {
        this._window.activity();
      } else {
        this._window.announceState();
      }
    });
    this._split.connect("notify::collapsed", () => {
      mode.place();
      // The breakpoint's own switch: overlaying the chat or squeezing it, and the
      // chat's width differs either way.
      this._stream.reflowNotesSoon();
    });

    // Last, once both header bars exist: the toggle rides beside the window controls,
    // in the chat header while the sidebar is closed.
    mode.place();
    mode.watchDecorationLayout();
  }
}
