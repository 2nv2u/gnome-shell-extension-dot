/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat header: title/search stack, sidebar toggle with the status popover
// beside it, workspace folder and new-chat buttons.

import Gtk from "gi://Gtk?version=4.0";
import Pango from "gi://Pango?version=1.0";
import Adw from "gi://Adw?version=1";

import { I18n } from "../../i18n.js";
import { StatusPanel } from "../status/panel.js";
import { IconName, SCHEDULED_ICONS } from "../iconName.js";

export class ChatHeader {
  // { window, split, sidebarBar, list, composer, onNewChat(), onOpenWorkspace(),
  //   onOpenScheduled(), onSearchChanged() }
  constructor({
    window,
    split,
    sidebarBar,
    list,
    composer,
    onNewChat,
    onOpenWorkspace,
    onOpenScheduled = () => {},
    onSearchChanged,
  }) {
    this._window = window;
    this._split = split;
    this._list = list;
    this._composer = composer;

    // One label rather than an Adw.WindowTitle: Pango markup is what gives the
    // assistant's name its own opacity.
    this._title = new Gtk.Label({
      halign: Gtk.Align.CENTER,
      ellipsize: Pango.EllipsizeMode.END,
      max_width_chars: 40,
      use_markup: true,
    });
    this._title.add_css_class("title");
    this._search = new Gtk.SearchEntry({
      hexpand: true,
      placeholder_text: I18n._("Search conversations…"),
    });
    this._search.connect("search-changed", () => onSearchChanged());
    this._search.connect("stop-search", () => this.closeSearch());
    this._stack = new Gtk.Stack({
      vhomogeneous: false,
      vexpand: false,
    });
    this._stack.add_named(this._title, "title");
    this._stack.add_named(this._search, "search");
    this._stack.set_visible_child_name("title");

    // AdwApplicationWindow forbids set_titlebar(); the header lives in the
    // ToolbarView as an Adw.HeaderBar.
    const bar = new Adw.HeaderBar();
    bar.set_title_widget(this._stack);
    this._bar = bar;

    // Search is a toggle in the sidebar header; the entry itself swaps into
    // the content header's title slot (nautilus-style), as in the reference.
    this._searchToggle = new Gtk.ToggleButton({
      icon_name: "system-search-symbolic",
      tooltip_text: I18n._("Search chats"),
    });
    this._searchToggle.connect("toggled", () => {
      if (this._searchToggle.get_active()) {
        // The search filters the sidebar, make sure it is visible.
        this._sidebarToggle.set_active(true);
        this._stack.set_visible_child_name("search");
        this._search.grab_focus();
      } else {
        this._search.set_text("");
        this._stack.set_visible_child_name("title");
      }
    });
    sidebarBar.pack_start(this._searchToggle);

    // Mirrors OverlaySplitView.show-sidebar rather than carrying its own state
    this._sidebarToggle = new Gtk.ToggleButton({
      icon_name: "sidebar-show-symbolic",
      active: split.show_sidebar,
      tooltip_text: I18n._("Chats"),
    });
    this._sidebarToggle.connect("toggled", () => {
      split.show_sidebar = this._sidebarToggle.get_active();
    });
    bar.pack_start(this._sidebarToggle);

    // Drawn only while the sidebar is closed, with the list open the window
    // would offer the same act twice.
    this._newChatButton = new Gtk.Button({ icon_name: "list-add-symbolic" });
    this._newChatButton.set_tooltip_text(I18n._("New chat"));
    this._newChatButton.set_visible(!split.show_sidebar);
    this._newChatButton.connect("clicked", () => onNewChat());
    bar.pack_end(this._newChatButton);

    // The workspace folder, drawn only while the family is on, with it off
    // the folder is always empty.
    this._workspaceButton = new Gtk.Button({
      icon_name: "folder-open-symbolic",
    });
    this._workspaceButton.set_tooltip_text(I18n._("Open this chat's workspace"));
    this._workspaceButton.set_visible(false);
    this._workspaceButton.connect("clicked", () => onOpenWorkspace());
    // pack_end prepends to the bar's end box, so this lands on the plus's left
    // and the plus keeps the corner nearest the window controls.
    bar.pack_end(this._workspaceButton);

    // MenuButton's icon-name property needs GTK 4.10, above what we target,
    // an image child flips pan-down/pan-up on active instead.
    this._statusArrow = new Gtk.Image({ icon_name: "pan-down-symbolic" });
    this._statusButton = new Gtk.MenuButton({
      tooltip_text: I18n._("Status"),
    });
    // Flat like the bar's other buttons, the arrow affords the state, it is
    // not an act the header asks for.
    this._statusButton.add_css_class("flat");
    this._statusButton.set_child(this._statusArrow);
    this._statusPanel = new StatusPanel(window);
    this._statusButton.set_popover(this._statusPanel.popover());
    // GtkPopover has no "opened" signal on the GTK we target, rebuild the
    // body each time the button opens it.
    this._statusButton.connect("notify::active", () => {
      this._statusArrow.set_from_icon_name(
        this._statusButton.get_active()
          ? "pan-up-symbolic"
          : "pan-down-symbolic",
      );
      if (this._statusButton.get_active()) {
        this._statusPanel.refresh();
      }
    });
    // Beside the sidebar toggle at the bar's start: the state it reports is the
    // window's, and here it is reachable with the list closed.
    bar.pack_start(this._statusButton);

    // The journal's only way in, no row in the list, drawn only while a
    // question is on the clock.
    this._scheduledButton = new Gtk.ToggleButton({
      icon_name: IconName.pick(
        SCHEDULED_ICONS,
        "the sidebar's scheduled-chat button",
      ),
      visible: false,
    });
    this._scheduledButton.set_tooltip_text(I18n._("What Dot noticed"));
    this._scheduledButton.connect("clicked", () => onOpenScheduled());
    sidebarBar.pack_end(this._scheduledButton);
  }

  get bar() {
    return this._bar;
  }

  updateTitle(escapedMarkup) {
    this._title.set_markup(escapedMarkup);
  }

  searchText() {
    return this._search.get_text();
  }

  searchOpen() {
    return this._stack.get_visible_child_name() === "search";
  }

  openSearch() {
    this._searchToggle.set_active(true);
  }

  closeSearch() {
    this._searchToggle.set_active(false);
  }

  // The split writes show-sidebar behind our back (collapse for a narrow
  // window, the overlay shield, Escape), the toggle mirrors it.
  setSidebarActive(show) {
    if (this._sidebarToggle.get_active() !== show) {
      this._sidebarToggle.set_active(show);
    }
    // The header's plus belongs to the closed-list case only, open the list
    // and its own button is right there.
    this._newChatButton.set_visible(!show);
  }

  // Greyed out for a fresh chat and while an answer streams, the same rule
  // the sidebar's plus follows.
  setNewChatSensitive(sensitive) {
    this._newChatButton.set_sensitive(sensitive);
  }

  // The family is the folder's only writer, so the button goes away when it
  // does, a settings change re-configures, so the switch lands live.
  setWorkspaceTools(on) {
    this._workspaceButton.set_visible(on);
  }

  // Whether a scheduled question is on the clock: with the family off there is
  // nothing to open, so the button is not drawn at all.
  setScheduledChat(on) {
    this._scheduledButton.set_visible(on);
  }

  // With no row to light up, the disc carries "the journal is on screen", the
  // window decides, it knows the window state.
  setScheduledOpen(on) {
    this._scheduledButton.set_active(on);
  }

  // What the chat's controls follow at a turn's ends; `active` is the chat
  // **in front**, so another chat's turn freezes nothing else.
  refresh(active, current) {
    this._composer.setStreaming(active);
    this.setNewChatSensitive(
      !(current && current.isEmpty && !current.scheduled),
    );
    // Waits for no turn, but needs a chat that made something, a fresh
    // chat's folder is empty by definition.
    this._workspaceButton.set_sensitive(Boolean(current) && !current.isEmpty);
    this._list.updateSensitivity();
  }
}
