/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The sidebar's chat list: one row per chat the user owns, most recently used
// first.

import Gio from "gi://Gio";
import Gtk from "gi://Gtk?version=4.0";
import Gdk from "gi://Gdk?version=4.0";
import Pango from "gi://Pango?version=1.0";

import { ChatPrompt } from "../../chat/prompt.js";
import { NEW_CHAT_TITLE } from "../../chat/manager.js";
import { I18n } from "../../i18n.js";

export class ChatList {
  // A row's chat travels as the object, not a position: the sidebar draws only
  // the conversations the user owns (manager.js `windowChats`).
  constructor({
    chats,
    isStreaming,
    onSwitch,
    onNewChat,
    onSplit,
    onWorkspace,
    onDelete,
    onFocus,
  }) {
    this._chats = chats;
    this._isStreaming = isStreaming;
    this._onSwitch = onSwitch;
    this._onNewChat = onNewChat;
    this._onSplit = onSplit;
    this._onWorkspace = onWorkspace;
    this._onDelete = onDelete;
    this._onFocus = onFocus;
    this._rows = new Map();
    this._hasEmptyChat = false;
    this.current = null;

    this.list = new Gtk.ListBox({
      selection_mode: Gtk.SelectionMode.SINGLE,
    });
    this.list.add_css_class("navigation-sidebar");
    // Most recently used at the top, ties by creation order; sort via
    // invalidate_sort, never a rebuild, that throws away a rename.
    this.list.set_sort_func((a, b) => {
      const at = a.chat ? a.chat.lastUsed : 0;
      const bt = b.chat ? b.chat.lastUsed : 0;
      if (at !== bt) {
        return at > bt ? -1 : 1;
      }
      return this._chats.indexOf(a.chat) - this._chats.indexOf(b.chat);
    });
    this.list.connect("row-selected", (list, row) => {
      if (row && row.chat && row.chat !== this.current) {
        this._onSwitch(row.chat);
      }
    });
    // A click on the row already in front means the keyboard, GtkListBox never
    // re-emits row-selected for the selected row.
    this.list.connect("row-activated", (list, row) => {
      if (row && row.chat === this.current) {
        this._onFocus();
      }
    });

    this.scrolledWindow = new Gtk.ScrolledWindow({
      hexpand: true,
      vexpand: true,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    });
    this.scrolledWindow.set_child(this.list);

    this.newChatButton = new Gtk.Button({ icon_name: "list-add-symbolic" });
    this.newChatButton.add_css_class("flat");
    this.newChatButton.add_css_class("new-chat-button");
    this.newChatButton.connect("clicked", () => this._onNewChat());
  }

  // Whether one of the chats is a fresh, unused one, the state that hides the
  // new-chat button (its row takes the button's place).
  get hasEmptyChat() {
    return this._hasEmptyChat;
  }

  invalidateSort() {
    this.list.invalidate_sort();
  }

  selectChat(chat) {
    this.current = chat;
    this.list.select_row(this._rows.get(chat.chatId) || null);
  }

  rebuild(current, filter = "") {
    this.current = current;
    // Collect first: removing rows while iterating the list invalidates the
    // widget iterator.
    const rows = [];
    for (const row of this.list) {
      rows.push(row);
    }
    for (const row of rows) {
      this.list.remove(row);
    }
    this._rows = new Map();
    const text = filter.trim().toLowerCase();
    // A fresh, unused chat replaces the new-chat button and carries no
    // dots menu, the first message ends that state.
    const hasEmpty = this._chats.some(
      (chat) => chat.isEmpty && !chat.scheduled,
    );
    this._hasEmptyChat = hasEmpty;
    this.newChatButton.set_visible(!hasEmpty);
    // The journal of a scheduled question gets **no row**, its one way in is
    // the header's disc.
    for (const chat of this._chats) {
      if (chat.scheduled) {
        continue;
      }
      const title = chat.title || I18n._(NEW_CHAT_TITLE);
      if (text && !title.toLowerCase().includes(text)) {
        continue;
      }
      this._appendRow(chat, title);
    }
    // Keep the current chat highlighted across a rebuild.
    if (current) {
      this.list.select_row(this._rows.get(current.chatId) || null);
    }
  }

  _appendRow(chat, title) {
    const row = new Gtk.ListBoxRow();
    row.chat = chat;
    // No spacing: the title/entry and the buttons sit flush against each
    // other (styles/sidebar.css puts the inset on the label, not the gaps).
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
    });
    const label = new Gtk.Label({
      label: title,
      ellipsize: Pango.EllipsizeMode.END,
      hexpand: true,
      xalign: 0,
    });
    // Inline rename: the title swaps for this entry, Enter or the checkmark
    // commits, Escape or clicking away cancels.
    const entry = new Gtk.Entry({
      hexpand: true,
      visible: false,
    });
    entry.connect("activate", () => this._commitRename(row, chat));
    const keys = new Gtk.EventControllerKey();
    keys.connect("key-pressed", (_controller, keyval) => {
      if (keyval === Gdk.KEY_Escape) {
        this._endRename(row);
        return true;
      }
      return false;
    });
    entry.add_controller(keys);
    const focus = new Gtk.EventControllerFocus();
    focus.connect("leave", () => {
      // Clicking outside cancels; the checkmark does not steal the focus, so
      // committing by click is not a leave.
      if (row._renaming) {
        this._endRename(row);
      }
    });
    entry.add_controller(focus);
    box.append(label);
    box.append(entry);
    // A fresh chat has no dots menu yet, rename/split/delete only apply
    // once it has been used.
    if (!chat.isEmpty) {
      box.append(this._rowMenu(row, chat));
      // The rename's committing checkmark: a plain Gtk.Button, MenuButton has
      // no "clicked" signal.
      const confirm = new Gtk.Button({
        icon_name: "object-select-symbolic",
        visible: false,
        // Clicking it must not move the focus: that would read as
        // "clicked outside" and cancel the rename before it commits.
        focus_on_click: false,
      });
      confirm.add_css_class("flat");
      confirm.add_css_class("chat-row-menu");
      confirm.add_css_class("rename-confirm");
      confirm.connect("clicked", () => this._commitRename(row, chat));
      box.append(confirm);
      row._confirmButton = confirm;
    }
    row._title = label;
    row._entry = entry;
    row.set_child(box);
    this.list.append(row);
    this._rows.set(chat.chatId, row);
  }

  // The row's three dots, one menu, the row has room for one; the actions sit
  // on the row so each item knows its chat.
  _rowMenu(row, chat) {
    const menu = new Gio.Menu();
    const actions = new Gio.SimpleActionGroup();
    const entries = [
      [
        "rename",
        I18n._("Rename"),
        "document-edit-symbolic",
        () => this._startRename(row, chat),
      ],
      ["split", I18n._("Split"), "edit-copy-symbolic", () => this._onSplit(chat)],
      // The workspace, not the chat's whole folder, the rest is the
      // conversation's plumbing.
      [
        "workspace",
        I18n._("Workspace"),
        "folder-open-symbolic",
        () => this._onWorkspace(chat),
      ],
      ["delete", I18n._("Delete"), "user-trash-symbolic", () => this._onDelete(chat)],
    ];
    row._chatActions = {};
    for (const [name, title, icon, run] of entries) {
      const item = new Gio.MenuItem();
      item.set_label(title);
      item.set_detailed_action(`chat.${name}`);
      item.set_icon(new Gio.ThemedIcon({ name: icon }));
      menu.append_item(item);

      const action = new Gio.SimpleAction({ name: name });
      action.connect("activate", () => run());
      actions.add_action(action);
      row._chatActions[name] = action;
    }
    row.insert_action_group("chat", actions);

    const button = new Gtk.MenuButton({ tooltip_text: I18n._("This chat") });
    button.add_css_class("flat");
    button.add_css_class("chat-row-menu");
    // MenuButton's icon-name property needs GTK 4.10, above what we target,
    // an image child, like the header's status button.
    button.set_child(new Gtk.Image({ icon_name: "view-more-symbolic" }));
    button.set_menu_model(menu);
    // The open menu mirrored onto a class: the `:checked` toggle is the
    // MenuButton's child, whose opacity cannot lift its parent's.
    button.connect("notify::active", () => {
      if (button.active) {
        button.add_css_class("menu-open");
      } else {
        button.remove_css_class("menu-open");
      }
    });
    row._menuButton = button;
    this.updateSensitivity(row);
    return button;
  }

  // A chat cannot be split or closed while **it** streams, the guards refuse,
  // this greys the menu items; another chat answering leaves the row live.
  updateSensitivity(row = null) {
    const rows = row ? [row] : this._rows.values();
    for (const entry of rows) {
      if (!entry._chatActions) {
        continue;
      }
      const active = this._isStreaming(entry.chat);
      entry._chatActions.split.set_enabled(!active && !entry.chat.isEmpty);
      entry._chatActions.delete.set_enabled(!active);
    }
  }

  // Inline rename: the title swaps for an entry, the dots become the
  // committing checkmark; the override to the model's own naming.
  _startRename(row, chat) {
    row._renaming = true;
    row._entry.set_text(chat.title || I18n._(NEW_CHAT_TITLE));
    row._title.set_visible(false);
    row._entry.set_visible(true);
    row._entry.grab_focus();
    // The three-dots button swaps for the checkmark that commits.
    row._menuButton.set_visible(false);
    row._confirmButton.set_visible(true);
  }

  _commitRename(row, chat) {
    const title = ChatPrompt.cleanTitle(row._entry.get_text());
    this._endRename(row);
    if (title && title !== chat.title) {
      chat.setChatTitle(title);
    }
  }

  _endRename(row) {
    row._renaming = false;
    row._entry.set_visible(false);
    row._title.set_visible(true);
    row._confirmButton.set_visible(false);
    row._menuButton.set_visible(true);
  }
}
