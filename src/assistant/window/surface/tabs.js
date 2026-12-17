/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The band's tab strip: one tab per standing surface, the dividers and frames,
// the hover fold and the centring scroll; SurfaceSection seats it on every show.

import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";

import { I18n } from "../../i18n.js";
import { IconName } from "../iconName.js";
import { WindowControls } from "../controls.js";

const LOG_PREFIX = "dot-window:";

// The action group's room, reserved beside the label so the title never runs under a glyph.
const ACTIONS_ROOM = 56;
const LABEL_PAD = 10;
const CLOSE_INSET = 4;
// The strip's scroll-on-press slide, the file manager's tab-scroll beat
// (adw-tab-box.c SCROLL_ANIMATION_DURATION), in milliseconds.
const SCROLL_MS = 200;
// The two frames that frame the group's outer ends, standing only while the whole
// framed group fits the strip (#fitFrames).
const FRAME_ROOM = 18;
// The window button's glyph, asked of the theme in a ladder (iconName.js), a touch
// under the theme's default; its size rides an Image's pixel_size.
const POP_OUT_ICONS = ["focus-windows-symbolic", "window-new-symbolic"];
const POP_OUT_GLYPH = 14;

export class SurfaceTabs {
  // The three presses the strip reports: activate (the host decides activation
  // from the chat's state), close and pop-out.
  constructor({ onActivateSurface, onCloseSurface, onPopOutSurface }) {
    this._onActivateSurface = onActivateSurface;
    this._onCloseSurface = onCloseSurface;
    this._onPopOutSurface = onPopOutSurface;

    // One tab per standing surface, a single one earns one too; hidden with none. The
    // scroller is the file manager's own, an `external` bar never drawn over the tabs.
    this._tabs = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 0,
      css_classes: ["surface-tabs"],
    });
    this._tabScroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.EXTERNAL,
      vscrollbar_policy: Gtk.PolicyType.NEVER,
      overlay_scrolling: false,
      propagate_natural_height: true,
      css_classes: ["surface-tabs-scroll"],
      visible: false,
    });
    this._tabScroll.set_child(this._tabs);
    // Scroll-to-focus off: a press's focus change would animate the strip back to the
    // focused tab (gtkviewport.c focus_change_handler), fighting the centre it sets.
    const viewport = this._tabScroll.get_child();
    if (viewport instanceof Gtk.Viewport) {
      viewport.set_scroll_to_focus(false);
    }

    // The last surfaces and active tab, kept so a decoration-layout change can
    // re-seat the strip without a surface rebuild.
    this._lastSurfaces = [];
    this._lastActiveId = "";
    // The frames' overflow watch (#fitFrames), re-decided on every resize and dropped
    // with the window; the frames themselves, kept so the group is measured without them.
    this._fitWatch = null;
    this._frameL = null;
    this._frameR = null;
    // The pressed tab's id, consumed by the next strip rebuild: the strip centres
    // that tab in what stands (#centerTab).
    this._centerTabId = null;
    // The slide in flight (#scrollTo): its tick id, 0 when none runs.
    this._scrollTick = 0;
    // The overflow decision rides the adjustment's page size, re-decided on every resize;
    // the frames' own toggling moves `upper`, never the page size, so it cannot re-trigger.
    const hadjustment = this._tabScroll.get_hadjustment();
    if (hadjustment) {
      this._fitWatch = hadjustment.connect("notify::page-size", () =>
        this.#fitFrames(),
      );
    }  }

  // The scroller the section appends to its box.
  get scroller() {
    return this._tabScroll;
  }

  hide() {
    this._tabScroll.set_visible(false);
  }

  // The strip's height for the section's floor report, 0 while hidden.
  height(width) {
    return this._tabScroll.get_visible()
      ? this._tabScroll.measure(Gtk.Orientation.VERTICAL, width)[1]
      : 0;
  }

  // The overflow watch, dropped with the window.
  dispose() {
    if (this._fitWatch) {
      this._fitWatch.disconnect();
      this._fitWatch = null;
    }
  }

  // Re-seat the drawn strip with the same surfaces and active tab, the close's side
  // re-read; nothing to do while hidden, a folded band still shows its strip.
  reseat(folded) {
    if (!this._tabScroll.get_visible()) {
      return;
    }
    this.seat(this._lastSurfaces, this._lastActiveId, folded);
    console.debug(
      LOG_PREFIX,
      "surface tabs re-seated for the decoration layout",
    );
  }

  // Rebuilt whole per show (no orphan tab); the open tab carries the selected seat, folded
  // every tab plain. Close and pop-out ride the close's side, overlay siblings, never children.
  seat(surfaces, activeId, folded) {
    this._lastSurfaces = surfaces;
    this._lastActiveId = activeId;
    for (let child = this._tabs.get_first_child(); child; ) {
      const next = child.get_next_sibling();
      this._tabs.remove(child);
      child = next;
    }
    if (!surfaces.length) {
      this._tabScroll.set_visible(false);
      return;
    }
    const closeOnStart = WindowControls.closeOnStart();
    // The open seat exists only while the band is open; folded, every tab is plain.
    const open = !folded;
    // The cells by surface id, so a press's centre request finds its seat after the
    // rebuild (#centerTab).
    const built = new Map();
    const isOpenAt = (i) =>
      open && Boolean(surfaces[i]) && surfaces[i].id === activeId;
    // The leading spacer and opening frame, taking half the surplus when the tabs fit so
    // the group reads centred, both collapsing when the tabs overflow and the strip scrolls.
    this._tabs.append(this.#spacer());
    this._frameL = this.#divider(isOpenAt(0));
    this._tabs.append(this._frameL);
    surfaces.forEach((one, index) => {
      const isOpen = isOpenAt(index);
      const label = one.title || one.id;
      const tab = new Gtk.Button({ label: label });
      tab.add_css_class("flat");
      tab.add_css_class("surface-tab-button");
      if (isOpen) {
        tab.add_css_class("surface-tab-active");
      }
      // The title keeps its full width, centred: both sides carry the padding plus the
      // action group's room, so it never runs under a glyph whatever side the group takes.
      const widget = tab.get_child();
      if (widget instanceof Gtk.Label) {
        widget.set_margin_start(LABEL_PAD + ACTIONS_ROOM);
        widget.set_margin_end(LABEL_PAD + ACTIONS_ROOM);
      }
      tab.set_tooltip_text(label);
      // One callback for every press, the host decides activation from collapse; the press
      // also asks for its tab's seat, the rebuild that follows centres it (#centerTab).
      tab.connect("clicked", () => {
        this._centerTabId = one.id;
        this._onActivateSurface(one.id);
      });
      // The close and the pop-out ride together on the close's side, one overlay group,
      // never children of the tab; the group's order flips with the side.
      const actions = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 3,
        css_classes: ["surface-tab-actions"],
        valign: Gtk.Align.CENTER,
        halign: closeOnStart ? Gtk.Align.START : Gtk.Align.END,
      });
      if (closeOnStart) {
        actions.set_margin_start(CLOSE_INSET);
      } else {
        actions.set_margin_end(CLOSE_INSET);
      }
      const close = new Gtk.Button({ icon_name: "window-close-symbolic" });
      close.add_css_class("flat");
      close.add_css_class("surface-tab-close");
      close.set_tooltip_text(I18n._("Close {label}", "{label}", label));
      close.connect("clicked", () => this._onCloseSurface(one.id));
      // Window button: pops the surface into a window whose close returns it as a tab
      // (window/window.js); the glyph rides an Image so its size is pinned.
      const pop = new Gtk.Button();
      pop.set_child(
        new Gtk.Image({
          icon_name: IconName.pick(
            POP_OUT_ICONS,
            `the ${label} tab's window button`,
          ),
          pixel_size: POP_OUT_GLYPH,
        }),
      );
      pop.add_css_class("flat");
      pop.add_css_class("surface-tab-pop");
      pop.set_tooltip_text(I18n._("Pop {label} out into a window", "{label}", label));
      pop.connect("clicked", () => this._onPopOutSurface(one.id));
      if (closeOnStart) {
        actions.append(close);
        actions.append(pop);
      } else {
        actions.append(pop);
        actions.append(close);
      }
      const cell = new Gtk.Overlay({ css_classes: ["surface-tab"] });
      cell.set_child(tab);
      cell.add_overlay(actions);
      // Hovering a tab folds the dividers touching it away and brings them back when the
      // pointer leaves, the hover the tab's own buttons ride.
      const motion = new Gtk.EventControllerMotion();
      // The hover is the cell's own class, not CSS `:hover`: over the overlay buttons the
      // cell keeps `contains_pointer`, so the highlight never drops mid-tab.
      motion.connect("enter", () => {
        cell.add_css_class("surface-tab-hovered");
        this.#dividerHover(cell, true);
      });
      motion.connect("leave", () => {
        cell.remove_css_class("surface-tab-hovered");
        this.#dividerHover(cell, false);
      });
      cell.add_controller(motion);
      this._tabs.append(cell);
      built.set(one.id, cell);
      // The divider after this tab, or the closing frame when it is the last; blank when
      // either neighbour is open, the seat is the distinction.
      const trailing = this.#divider(isOpen || isOpenAt(index + 1));
      if (index === surfaces.length - 1) {
        this._frameR = trailing;
      }
      this._tabs.append(trailing);
    });
    // The trailing spacer closes the strip: the second expanding seat, taking the other
    // half of the surplus so the group sits centred.
    this._tabs.append(this.#spacer());
    this._tabScroll.set_visible(true);
    // The frames stand only while the whole framed group fits (#fitFrames), settled
    // before the press's centring reads the strip's geometry.
    this.#fitFrames();
    // The press that asked for this rebuild gets its seat centred in the strip,
    // clamped to the edges for the first and last tab (#centerTab).
    if (this._centerTabId) {
      const cell = built.get(this._centerTabId);
      this._centerTabId = null;
      if (cell) {
        this.#centerTab(cell);
      }
    }
  }

  // The overflow state the frames step aside on, the strip's content wider than its page;
  // measured from the tabs alone, the frames' footprint a constant, never their visibility.
  #fitFrames() {
    const adjustment = this._tabScroll.get_hadjustment();
    if (!adjustment || !this._frameL || !this._frameR) {
      return;
    }
    const page = adjustment.get_page_size() || this._tabScroll.get_width();
    if (page <= 1) {
      return;
    }
    let group = 0;
    for (let c = this._tabs.get_first_child(); c; c = c.get_next_sibling()) {
      if (c !== this._frameL && c !== this._frameR) {
        group += c.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
      }
    }
    const stands = group + FRAME_ROOM <= page;
    this._frameL.set_visible(stands);
    this._frameR.set_visible(stands);
  }

  // A divider seating two neighbours apart, blank beside the open tab: no line, but the
  // room stays, so the open seat keeps the same breathing room as every other tab.
  #divider(blank) {
    const divider = new Gtk.Box({
      css_classes: ["surface-tab-divider"],
    });
    if (blank) {
      divider.add_css_class("surface-tab-divider-blank");
    }
    return divider;
  }

  // An expanding empty seat at either end, taking half the surplus when the tabs fit and
  // collapsing when they overflow; an explicitly set hexpand keeps the empty box expanding.
  #spacer() {
    return new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      hexpand: true,
      css_classes: ["surface-tab-spacer"],
    });
  }

  // The dividers touching a tab fold away while the pointer is on it and back when it
  // leaves; opacity, not visibility, so the strip keeps its width and does not reflow.
  #dividerHover(cell, hovered) {
    for (const sibling of [cell.get_prev_sibling(), cell.get_next_sibling()]) {
      if (sibling && sibling.has_css_class("surface-tab-divider")) {
        if (hovered) {
          sibling.add_css_class("surface-tab-divider-off");
        } else {
          sibling.remove_css_class("surface-tab-divider-off");
        }
      }
    }
  }

  // The strip's scroll on a press: the pressed tab to the middle of what stands, clamped,
  // the first tab on the left edge, the last on the right; seats from the children's measures.
  #centerTab(cell) {
    const adjustment = this._tabScroll.get_hadjustment();
    if (!adjustment) {
      return;
    }
    let x = 0;
    let center = 0;
    for (let c = this._tabs.get_first_child(); c; c = c.get_next_sibling()) {
      const width = c.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
      if (c === cell) {
        center = x + width / 2;
        break;
      }
      x += width;
    }
    const page = adjustment.get_page_size() || this._tabScroll.get_width();
    if (page <= 1) {
      return;
    }
    const max = Math.max(0, adjustment.get_upper() - page);
    const value = Math.min(Math.max(0, center - page / 2), max);
    this.#scrollTo(value);
    console.debug(
      LOG_PREFIX,
      `strip centred on the pressed tab at ${Math.round(value)} of ${Math.round(max)}`,
    );
  }

  // The slide: the value eases toward the seat over SCROLL_MS, a tick per frame, a new
  // press cancelling the run in flight; GTK's animated set is not introspected for GJS.
  #scrollTo(target) {
    const adjustment = this._tabScroll.get_hadjustment();
    if (!adjustment) {
      return;
    }
    if (this._scrollTick) {
      this._tabScroll.remove_tick_callback(this._scrollTick);
      this._scrollTick = 0;
    }
    const from = adjustment.get_value();
    if (Math.abs(target - from) < 1) {
      adjustment.set_value(target);
      return;
    }
    const start = GLib.get_monotonic_time();
    this._scrollTick = this._tabScroll.add_tick_callback(() => {
      const t = Math.min(
        1,
        (GLib.get_monotonic_time() - start) / (SCROLL_MS * 1000),
      );
      // Ease-out cubic: quick off the mark, settling onto the seat.
      adjustment.set_value(from + (target - from) * (1 - (1 - t) ** 3));
      if (t >= 1) {
        this._scrollTick = 0;
        return false;
      }
      return true;
    });
  }
}
