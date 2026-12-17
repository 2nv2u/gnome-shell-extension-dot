/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The band: the chat's A2UI surfaces, a measured pane child, never an overlay one;
// the strip is tabs.js, the verdicts and pop-outs are host.js.

import Gio from "gi://Gio";
import Gtk from "gi://Gtk?version=4.0";

import * as Utils from "../../../extension/utils.js";
import { A2View } from "../../a2ui/view.js";
import { SurfaceTabs } from "./tabs.js";

const LOG_PREFIX = "dot-window:";

// The band's ceiling is the composer's own, half the window, the same number,
// so a surface and a draft cannot fight over half the screen.
const CEILING_DIVISOR = 2;
// Below a window this short the ceiling stops shrinking, a form's one row of
// controls is the band, not a scrollbar standing in for a conversation.
const MIN_CEILING = 160;
// Where the drag edge stops shrinking the band: a sliver of the surface's own top,
// under which the band reads as a header over nothing.
const DRAG_FLOOR = 40;

export class SurfaceSection {
  // All lazy: floor report, media dir, tab acts, presses, the picker's pick, the drag pair.
  constructor({
    onFloor = () => {},
    mediaDir = () => null,
    onActivateSurface = () => {},
    onCloseSurface = () => {},
    onPopOutSurface = () => {},
    onAction = () => {},
    onLocalAction = () => {},
    onPickFile = () => {},
    onDragBegin = () => {},
    onDragEnd = () => {},
  } = {}) {
    this._onFloor = onFloor;
    this._mediaDir = mediaDir;
    this._onActivateSurface = onActivateSurface;
    this._onCloseSurface = onCloseSurface;
    this._onPopOutSurface = onPopOutSurface;
    this._onAction = onAction;
    this._onLocalAction = onLocalAction;
    this._onPickFile = onPickFile;
    this._onDragBegin = onDragBegin;
    this._onDragEnd = onDragEnd;

    this._box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      css_classes: ["surface-section"],
      visible: false,
    });

    // The strip is its own file: tabs, dividers, frames, the centring scroll;
    // the section seats it on every show and appends its scroller here.
    this.tabs = new SurfaceTabs({
      onActivateSurface: onActivateSurface,
      onCloseSurface: onCloseSurface,
      onPopOutSurface: onPopOutSurface,
    });
    this._box.append(this.tabs.scroller);

    // Vertical scrolling is the band's own, once: an inner scroll measured along
    // an axis whose other axis scrolls gets no cross size.
    this._scroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      propagate_natural_height: true,
      max_content_height: MIN_CEILING,
    });

    this._box.append(this._scroll);

    // The band's drag edge, not a `Gtk.Paned`: Paned's allocate does nothing unless
    // both children are visible (gtkpaned.c), and the band hides routinely (specs §7).
    this._handle = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      css_classes: ["surface-resize"],
    });
    this._handle.set_cursor_from_name("row-resize");
    this._box.append(this._handle);
    this._drag = new Gtk.GestureDrag();
    this._drag.connect("drag-begin", () => {
      this._dragFrom = this._userBody || this._scroll.get_height();
      // The anchor `#dragTo` corrects against: the handle's own travel since the
      // press, read from the allocation the gesture samples too.
      this._dragAnchor = this._scroll.get_height();
      this._onDragBegin();
    });
    this._drag.connect("drag-update", (_drag, _dx, dy) => this.#dragTo(dy));
    // drag-end covers the release and the cancel alike, the base gesture ends
    // the recognition either way (gtkgesture.c), or the stream stays held.
    this._drag.connect("drag-end", () => this._onDragEnd());
    this._handle.add_controller(this._drag);

    this._windowHeight = 0;
    this._floor = 0;
    // The band's body once dragged (0 = content-sized, the default), and the
    // body height the current drag started from.
    this._userBody = 0;
    this._dragFrom = 0;
    this._dragAnchor = 0;
    // One beat, re-armed by every change: GTK measures lazily, and the debounce
    // settles a burst into one report.
    this._fitTimer = new Utils.Timer(0);
    // The folded verdict: the bar stands, the pane is away
    this._lastClosed = false;
    this._collapsed = false;
    this._layoutWatch = null;
  }

  get widget() {
    return this._box;
  }

  // The canvas a surface draws into, for surface_assess: the band's width (the column's
  // while the band is hidden, it spans the same column) and the ceiling it grows to.
  size() {
    const box = this._box;
    const parent = box.get_parent();
    const width = box.get_width() || (parent ? parent.get_width() : 0);
    return { width, room: this._ceiling() };
  }

  // The band for this chat: the bar stands whenever a surface does, the pane folds away
  // while the chat's verdict is closed, the active tab the handle that brings it back.
  show(surface, surfaces = [], activeId = "", closed = false) {
    this._lastClosed = closed;
    // Folded: the pane is away and no tab is the open one, so the strip reads plain.
    const folded = closed || !surface;
    this.tabs.seat(surfaces, activeId, folded);
    if (!surfaces.length) {
      this.hide();
      return false;
    }
    // The bar stands either way; the closed verdict folds the pane away.
    if (folded) {
      return this.#collapse();
    }
    let built = null;
    // Interactive when the surface carries a control, presses back to the chat, the
    // call's own verdict, so band and call cannot disagree.
    const interactive = surface.interactive();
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
              // A one-press picker carries no action of its own, the surface
              // answers for it (its comment); the window answers the same way.
              this._onAction({
                ...(action || surface.pressAction(component)),
                surfaceId: surface.id,
                title: surface.title,
              });
            }
          : null,
        // A FilePicker hands its component to the window, which picks, copies and
        // writes the path back (the package stays function-agnostic).
        pickFile: (component) => this._onPickFile(component, surface),
        resolveUrl: (url) => this._resolveUrl(url),
      });
    } catch (e) {
      // The call validated this already; getting here means a surface that cannot
      // be drawn reached the band, and the band is not the place to crash.
      console.error(LOG_PREFIX, `the band could not be drawn: ${e.message}`);
      this.hide();
      return false;
    }
    // The pane's room rides the scroll's content, a padded wrapper (styles/surface.css
    // `.surface-pane`), not the scroll itself, so the drag measures the content's height.
    const pane = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      css_classes: ["surface-pane"],
    });
    pane.append(built.widget);
    this._scroll.set_child(pane);
    this._collapsed = false;
    this._scroll.set_visible(true);
    this._handle.set_visible(true);
    this._box.set_visible(true);
    console.info(
      LOG_PREFIX,
      `band: ${surface.components.size} component(s) drawn` +
        (surfaces.length > 1 ? `, ${surfaces.length} tabs` : ""),
    );
    this._reportSoon();
    return true;
  }

  // The shell writes the close's side live, so the strip
  // re-seats on the layout change, not only on the next show().
  watchDecorationLayout() {
    const gtkSettings = Gtk.Settings.get_default();
    if (!gtkSettings) {
      return;
    }
    this._layoutWatch = gtkSettings.connect(
      "notify::gtk-decoration-layout",
      () => this.tabs.reseat(this._collapsed),
    );
  }

  unwatchDecorationLayout() {
    if (this._layoutWatch) {
      this._layoutWatch.disconnect();
      this._layoutWatch = null;
    }
    this.tabs.dispose();
  }


  // Fold the pane away and keep the bar, the active tab the handle that re-opens it;
  // the dragged height survives, it is the band's room, not this fold's.
  #collapse() {
    this._collapsed = true;
    this._scroll.set_visible(false);
    this._handle.set_visible(false);
    this._box.set_visible(true);
    this._reportSoon();
    return true;
  }

  hide() {
    const wasShown = this._box.get_visible();
    this._collapsed = false;
    this._box.set_visible(false);
    this.tabs.hide();
    this._scroll.set_visible(true);
    this._handle.set_visible(true);
    if (!wasShown) {
      return;
    }
    this._floor = 0;
    this._scroll.min_content_height = 0;
    // The dragged height survives the close: it is the band's room, not this
    // show's, the next show re-measures under it.
    this._onFloor();
  }

  // The window's height from its allocation vfunc, the only place a GTK4 window
  // learns a size; every frame allocates, so compare.
  setWindowHeight(height) {
    if (!Number.isFinite(height) || height === this._windowHeight) {
      return;
    }
    this._windowHeight = height;
    this._reportSoon();
  }

  _ceiling() {
    if (!this._windowHeight) {
      return MIN_CEILING;
    }
    return Math.max(
      MIN_CEILING,
      Math.floor(this._windowHeight / CEILING_DIVISOR),
    );
  }

  _reportSoon() {
    this._fitTimer.run(() => this._report());
  }

  // The drag's height, clamped between floor and ceiling (a window shrunk under it
  // clamps in `_report`); applied at once, the floor report debounces behind it.
  #dragTo(dy) {
    // Correct the offset against the handle's own travel, it rides the band down,
    // and uncorrected the band oscillates instead of following.
    const travel = dy + (this._scroll.get_height() - this._dragAnchor);
    const next = Math.min(
      Math.max(this._dragFrom + travel, DRAG_FLOOR),
      this._ceiling(),
    );
    this._userBody = next;
    this._scroll.min_content_height = next;
    this._scroll.max_content_height = next;
    this._reportSoon();
  }

  // The band's floor, measured with its width in hand (a box's `size_allocate` vfunc
  // never runs); the strip and grip join it, a folded band reports the strip alone.
  _report() {
    if (!this._box.get_visible()) {
      return;
    }
    const ceiling = this._ceiling();
    // The drag's height lives under the ceiling like everything else: a window
    // shrunk under it clamps it here, the one place a size lands.
    if (this._userBody > ceiling) {
      this._userBody = ceiling;
    }
    const width = this._box.get_width();
    const w = width > 1 ? width : -1;
    const tabs = this.tabs.height(w);
    if (this._collapsed) {
      // Folded: the band is the strip alone, the pane and its grip are hidden.
      if (tabs === this._floor) {
        return;
      }
      this._floor = tabs;
      console.info(LOG_PREFIX, `band floor: ${tabs} (folded)`);
      this._onFloor();
      return;
    }
    this._scroll.max_content_height = this._userBody || ceiling;
    const [, natural] = this._scroll.measure(Gtk.Orientation.VERTICAL, w);
    const grip = this._handle.measure(Gtk.Orientation.VERTICAL, w)[1];
    const floor = Math.min(natural + tabs, ceiling + tabs) + grip;
    if (floor === this._floor) {
      return;
    }
    this._floor = floor;
    // The scroll keeps its own room, the ceiling, or the drag's height once one
    // is set, and the strip and the grip add to it.
    this._scroll.min_content_height = this._userBody
      ? Math.min(natural, this._userBody)
      : Math.min(natural, ceiling);
    // The line the strip's height is settled from when a band reads too short:
    // the window's report is what asks mutter for room the minimum needs.
    console.info(
      LOG_PREFIX,
      `band floor: ${floor} of ${ceiling + tabs + grip}` +
        (this._userBody ? ", dragged" : ""),
    );
    this._onFloor();
  }

  // Only pictures this chat holds in its `media/`, a named path or fetch URL is a
  // screen-scrape with no gate; static, as stream/stream.js.
  static resolveUrl(url, dir) {
    const asked = String(url || "").trim();
    if (!asked) {
      return null;
    }
    if (asked.startsWith("http://") || asked.startsWith("https://")) {
      console.warn(LOG_PREFIX, `an a2ui Image asks for the network: ${asked}`);
      return null;
    }
    if (!dir) {
      return null;
    }
    // A bare name lands in this chat's folder, an absolute path is checked against
    // it, `relative_to` null for anything outside.
    const askedHere = asked.startsWith("/")
      ? Gio.File.new_for_path(asked)
      : dir.get_child(asked);
    if (!askedHere.relative_to(dir) || !askedHere.query_exists(null)) {
      console.warn(
        LOG_PREFIX,
        `an a2ui Image is not a picture this chat holds: ${asked}`,
      );
      return null;
    }
    return askedHere.get_path();
  }

  _resolveUrl(url) {
    return SurfaceSection.resolveUrl(url, this._mediaDir());
  }
}
