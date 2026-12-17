/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

// The band's surfaces: one tab each, windowed ones runtime only, the closed verdict stored.

import { A2Surface } from "../a2ui/surface.js";
import { A2Values } from "../a2ui/values.js";
import { SurfaceForm } from "../tool/surface/form.js";

import { ChatSignal } from "./message.js";
import { ChatPrompt } from "./prompt.js";

const LOG_PREFIX = "dot-chat:";

export class SurfaceSet {
  constructor(session) {
    this.session = session;
    // One surface per tab, keyed by surfaceId, in tab order; one file per tab under
    // surfaces/, rebuilt from history when files are absent (tool/surface/form.js).
    this.entries = [];
    // Which tab the band draws, an id inside `entries`, never a widget.
    this.activeId = "";
    // Popped into a window: runtime only, never the record, a restart brings them back as tabs.
    this.windowed = new Set();
    // Whether the user closed the section, the verdict rides the manifest, and
    // the restore must not put back what the user took away.
    this.closed = false;
  }

  // The surfaces that stand as tabs: not in a window of their own. The one filter
  // the band's strip, the front tab and the header's button all read.
  tabs() {
    return this.entries.filter((one) => !this.windowed.has(one.id));
  }

  // Window rows, one per standing tab, a surface in a window of its own is not a tab
  // and is not here.
  rows() {
    return this.tabs().map((one) => ({
      id: one.id,
      title: one.surface.title || "",
      surface: one.surface,
    }));
  }

  // The windowed surfaces, `{id, title, surface}`, mirroring `rows` for the window layer.
  popouts() {
    return this.entries
      .filter((one) => this.windowed.has(one.id))
      .map((one) => ({
        id: one.id,
        title: one.surface.title || "",
        surface: one.surface,
      }));
  }

  // The band's surface, or null when closed or every surface is windowed, the window never
  // keeps one of its own, so a chat switch cannot leave a band over another's chat.
  current() {
    if (this.closed) {
      return null;
    }
    const active = this.active();
    return active ? active.surface : null;
  }

  // The active tab's entry, falling back to the first standing one when the stored id is
  // gone (a cut back, a windowed surface), so the band draws what the chat holds.
  active() {
    const standing = this.tabs();
    return (
      standing.find((one) => one.id === this.activeId) || standing[0] || null
    );
  }

  // Any surface standing as a tab can be drawn by the band; one whose surfaces are all
  // windowed leaves it nothing to draw.
  hasTabs() {
    return this.tabs().length > 0;
  }

  // surfaceId is the tab's key: a new id opens a tab, the same replaces it, either way the
  // tab fronts and the closed verdict clears.
  show(surface) {
    if (!surface) {
      return false;
    }
    const id = SurfaceForm.tabId(surface);
    const entry = this.entries.find((one) => one.id === id);
    if (entry) {
      entry.surface = surface;
    } else {
      this.entries.push({ id: id, surface: surface });
    }
    this.activeId = id;
    this.closed = false;
    // The surfaces and the verdict both ride the chat folder, the tab files and
    // the manifest, so an act that changes either is a change to the chat.
    this.session._dirty = true;
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} shows surface ${id}: ${
        surface.components.size
      } component(s), ${this.entries.length} in the panel`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // An update merges into the held entry, the same act show performs: place kept,
  // tab fronted, closed verdict cleared.
  update(id, surface) {
    const entry = this.entries.find((one) => one.id === id);
    if (!entry || !surface) {
      return false;
    }
    entry.surface = surface;
    this.activeId = id;
    this.closed = false;
    this.session._dirty = true;
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} updates surface ${id}: ${
        surface.components.size
      } component(s)`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // Local press: tool runs through the table, gate as for a turn call; args resolve against the
  // model as it stands; the result lands in the surface's model, no turn.
  async runLocalAction(surfaceId, local) {
    const entry = this.entries.find((one) => one.id === surfaceId);
    if (!entry || !local || !local.tool) {
      return false;
    }
    const surface = A2Surface.fromStored(entry.surface.toStored());
    const args = {};
    for (const [key, value] of Object.entries(local.args || {})) {
      args[key] = A2Values.resolve(value, surface.model, null);
    }
    let answer = null;
    try {
      answer = await this.session.tools.call(local.tool, args, null);
    } catch (e) {
      console.error(
        LOG_PREFIX,
        `local action ${local.tool} threw: ${e.message}`,
      );
      return false;
    }
    if (!answer || answer.success === false) {
      console.warn(
        LOG_PREFIX,
        `local action ${local.tool} for surface ${surfaceId} did not run: ` +
          `${answer ? answer.result : "no answer"}`,
      );
      return false;
    }
    surface.apply({
      updateDataModel: {
        path: local.into || "/",
        value: ChatPrompt.decode(answer.result),
      },
    });
    this.update(surfaceId, surface);
    this.session.save();
    return true;
  }

  // One surface leaves, the tab's close or `deleteSurface`, the next tab comes to the front.
  remove(id) {
    const at = this.entries.findIndex((one) => one.id === id);
    if (at < 0) {
      return false;
    }
    this.entries.splice(at, 1);
    this.windowed.delete(id);
    if (this.activeId === id) {
      const next = this.entries[Math.min(at, this.entries.length - 1)];
      this.activeId = next ? next.id : "";
    }
    this.session._dirty = true;
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} removes surface ${id}: ${this.entries.length} left`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // The tab switch: which surface the band draws; a windowed surface has no tab to switch to.
  activate(id) {
    if (
      this.windowed.has(id) ||
      !this.entries.some((one) => one.id === id) ||
      this.activeId === id
    ) {
      return false;
    }
    this.activeId = id;
    this.session._dirty = true;
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} switches to surface ${id}`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // Windowing is runtime state only, the record never learns it, and a restart brings
  // the surface back as a tab.
  window(id) {
    if (!this.entries.some((one) => one.id === id) || this.windowed.has(id)) {
      return false;
    }
    this.windowed.add(id);
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} pops surface ${id} into a window`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // The window closed: the surface is a tab again, nothing else about the record
  // moved, so the store never sees the difference.
  unwindow(id) {
    if (!this.windowed.has(id)) {
      return false;
    }
    this.windowed.delete(id);
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} returns surface ${id} to the band`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // Closing is not deleting: the drawing call stays in history, so a reopened chat gets its band
  // back; the band's active tab is its handle.
  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    // The restore has to respect it: neither the record nor the rebuild puts
    // the band back.
    this.session._dirty = true;
    this.session.emit(ChatSignal.SURFACE, null);
  }

  // The band's way back: opening clears the closed flag the same way `surface_set` does.
  open() {
    if (!this.closed) {
      return false;
    }
    this.closed = false;
    this.session._dirty = true;
    console.info(
      LOG_PREFIX,
      `chat ${this.session.chatId} reopens its applications`,
    );
    this.session.emit(ChatSignal.SURFACE, this.current());
    return true;
  }

  // Surfaces for a wholesale history change: the caller's stored record when held, else a rebuild
  // from the kept history, a split carries the panel, a cut back past the call drops it.
  restore(stored = null) {
    if (stored && stored.surfaces && stored.surfaces.length) {
      this.entries = stored.surfaces;
      this.activeId = stored.active || "";
    } else {
      const surface = SurfaceForm.restore(this.session._messages, {
        workspace: this.session.tools
          ? this.session.tools.familyOn("workspace")
          : false,
      });
      this.entries = surface
        ? [{ id: SurfaceForm.tabId(surface), surface }]
        : [];
      this.activeId = this.entries.length ? this.entries[0].id : "";
    }
    // A stored id that no surface answers for falls to the first tab, so the band
    // always draws what the chat holds.
    if (!this.entries.some((one) => one.id === this.activeId)) {
      this.activeId = this.entries.length ? this.entries[0].id : "";
    }
    this.session.emit(ChatSignal.SURFACE, this.current());
  }

  // The stored record as surfaces, or null when it holds nothing drawable.
  static fromRecord(record) {
    if (!record || !Array.isArray(record.surfaces) || !record.surfaces.length) {
      return null;
    }
    const surfaces = [];
    for (const one of record.surfaces) {
      const surface = A2Surface.fromStored(one && one.surface);
      // The band's own verdict: read-only would refuse every interactive surface
      // the record holds, the very ones the band draws live (surface.js).
      if (
        !surface.components.size ||
        surface.problems({ inputs: surface.interactive() }).length
      ) {
        continue;
      }
      surfaces.push({
        id: SurfaceForm.tabId(surface, one && one.id),
        surface,
      });
    }
    if (!surfaces.length) {
      return null;
    }
    return { surfaces: surfaces, active: record.active || "" };
  }
}
