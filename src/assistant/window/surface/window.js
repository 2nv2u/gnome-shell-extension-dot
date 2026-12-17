/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// A surface popped out of its tab: the band's builder draws it, presses route to the
// popping chat, close returns it as a tab, runtime only.

import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";
import Pango from "gi://Pango?version=1.0";

import { A2View } from "../../a2ui/view.js";
import { I18n } from "../../i18n.js";
import { IconName } from "../iconName.js";
import { SurfaceSection } from "./section.js";

const LOG_PREFIX = "dot-window:";

// A popped-out surface is read beside the conversation, not under it: wider than
// the band's half-window ceiling gives, but still one window among many.
const POPOUT_WIDTH = 720;
const POPOUT_HEIGHT = 540;

export const SurfaceWindow = GObject.registerClass(
  class SurfaceWindow extends Adw.ApplicationWindow {
    // All lazy: the surface to draw, its chat's media dir, and the acts — close (the
    // surface is a tab again), presses, the picker's pick, opening the chat it belongs to.
    constructor(
      application,
      {
        record,
        chatTitle = () => "",
        mediaDir = () => null,
        onClose = () => {},
        onAction = () => {},
        onLocalAction = () => {},
        onPickFile = () => {},
        onOpenChat = () => {},
      },
    ) {
      super({
        application: application,
        default_width: POPOUT_WIDTH,
        default_height: POPOUT_HEIGHT,
      });
      this._surfaceId = record.id;
      this._chatTitle = chatTitle;
      this._mediaDir = mediaDir;
      this._onClose = onClose;
      this._onAction = onAction;
      this._onLocalAction = onLocalAction;
      this._onPickFile = onPickFile;
      this._onOpenChat = onOpenChat;
      // One label for the window's name, the chat header's own reading (chat/header.js):
      // centered, ellipsizing; Adw.HeaderBar draws no title, so the label rides the slot.
      this._title = new Gtk.Label({
        halign: Gtk.Align.CENTER,
        ellipsize: Pango.EllipsizeMode.END,
        max_width_chars: 40,
      });
      this._setTitle(record);
      // The name and the window's own controls, the close seated wherever
      // gtk-decoration-layout puts it, closing returns the surface.
      const bar = new Adw.HeaderBar();
      bar.set_title_widget(this._title);
      // The way back to the conversation: the pop-out belongs to one chat and this opens
      // the assistant on it, at the bar's end, the seat the chat controls take.
      const openChat = new Gtk.Button({
        icon_name: IconName.pick(
          ["chat-message-new-symbolic"],
          "the surface window's open-chat button",
        ),
      });
      openChat.set_tooltip_text(I18n._("Ask Dot on this chat"));
      openChat.connect("clicked", () => this._onOpenChat());
      bar.pack_end(openChat);
      this._scroll = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        propagate_natural_height: true,
      });
      // AdwApplicationWindow forbids set_titlebar(); the header lives in the
      // ToolbarView as a top bar.
      const toolbar = new Adw.ToolbarView();
      toolbar.add_top_bar(bar);
      toolbar.set_content(this._scroll);
      this.set_content(toolbar);
      // Close is the surface's way back to the band, it removes nothing and quits
      // nothing; the pane's hosted/standalone rule.
      this.connect("close-request", () => {
        console.info(
          LOG_PREFIX,
          `surface window for ${this._surfaceId} closed, the surface returns to the band`,
        );
        this._onClose(this._surfaceId);
        this.destroy();
        return true;
      });
      this._draw(record);
    }

    // The chat's surface moved under the window, an `surface_set`, or a show of the same
    // id: the window draws the new one and its name follows, title and header slot alike.
    redraw(record) {
      if (!record || record.id !== this._surfaceId) {
        return;
      }
      this._setTitle(record);
      this._draw(record);
    }

    // The window's name: `{chat} - {surface}` plain in the title, the header label bolding
    // the surface; read live, so a rename shows on the next redraw.
    _setTitle(record) {
      const surface = (record && record.title) || (record && record.id) || "";
      const chat = this._chatTitle();
      this.title = chat ? `${chat} - ${surface}` : surface;
      const name = GLib.markup_escape_text(surface, -1);
      this._title.set_markup(
        chat ? `${GLib.markup_escape_text(chat, -1)}   <b>${name}</b>` : name,
      );
    }

    // The band's own verdicts drawn the band's own way: interactive when the surface
    // carries a control, a local press running its tool with no turn (section.js show()).
    _draw(record) {
      const surface = record.surface;
      if (!surface) {
        return;
      }
      const interactive = surface.interactive();
      let built = null;
      try {
        built = A2View.build(surface, {
          inputs: interactive,
          commit: interactive
            ? (action, component) => {
                // A local-marked press runs its tool with no turn;
                // the rest return to the chat as its own turn.
                const local = surface.localAction(component);
                if (local) {
                  this._onLocalAction(local, surface.id);
                  return;
                }
                this._onAction({
                  ...(action || surface.pressAction(component)),
                  surfaceId: surface.id,
                  title: surface.title,
                });
              }
            : null,
          // A FilePicker hands its component to the window, which picks and copies
          // into the chat's workspace (the package stays function-agnostic).
          pickFile: (component) => this._onPickFile(component, surface),
          resolveUrl: (url) => SurfaceSection.resolveUrl(url, this._mediaDir()),
        });
      } catch (e) {
        // The call validated this already; a surface that cannot be drawn reaching here
        // means the window is not the place to crash, the band hides on the same verdict.
        console.error(
          LOG_PREFIX,
          `the surface window for ${this._surfaceId} could not be drawn: ${e.message}`,
        );
        return;
      }
      // The pane's room, the band's own wrapper (section.js `show`): padded
      // as the scroll's content, so the window's pane keeps it too.
      const pane = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        css_classes: ["surface-pane"],
      });
      pane.append(built.widget);
      this._scroll.set_child(pane);
      console.info(
        LOG_PREFIX,
        `surface window for ${this._surfaceId}: ${surface.components.size} component(s) drawn`,
      );
    }
  },
);
