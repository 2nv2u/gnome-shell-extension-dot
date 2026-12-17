/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The `surface` service: `surface_set` (draw or merge), `surface_list` (what the band
// holds) and `surface_assess` (the room before drawing); the payload's wire is form.js.

import { A2Surface } from "../../a2ui/surface.js";
import { LocalService } from "../base.js";
import { NO_ARGS } from "../schema.js";
import { SurfaceForm } from "./form.js";

const LOG_PREFIX = "dot-tools-surface:";

export class SurfaceTools extends LocalService {
  static TITLE = "Surfaces tools";

  // The table's own verdict on the workspace family, read at call time: FilePicker is
  // gated on it, a config re-push reaches a chat already open; no table, no family.
  _workspaceOn() {
    return this._table ? this._table.familyOn("workspace") : false;
  }

  // [{name, description, parameters, handler}], the shape the tool table
  // consumes; a ported tool family returns exactly the same thing.
  definitions() {
    return [
      {
        // Staged, not direct: surface_assess's briefing carries this tool's description and
        // the vocabulary, the model learns to draw from assess, the definition need not ride.
        name: "surface_set",
        description:
          "Present structured information as a surface in the band above the " +
          "conversation, a card, list, checklist or comparison that reads " +
          "badly as plain text: drawn in place, it stays in the chat and is " +
          "updated as it changes, not rewritten as words. Use A2UI, " +
          "`messages`, a createSurface to open one. Name a surface with " +
          "`createSurface`'s `metadata.title`; that name labels its tab and " +
          "window. A failed call answers with the payload's shape.",
        parameters: SurfaceForm.PARAMETERS,
        handler: (args) => {
          const surface = SurfaceForm.read(args);
          if (!surface) {
            return SurfaceForm.missing("surface_set");
          }
          const chat = this.chat();
          if (!chat) {
            return this.noChat(LOG_PREFIX, "surface_set", "draw");
          }
          const messages = SurfaceForm.messageList(args);
          const deletes = messages.some((one) => one && one.deleteSurface);
          const deleteOnly =
            deletes && messages.every((one) => one && one.deleteSurface);
          // A deleteSurface is the lifecycle's act, one per call: alone it removes
          // a surface, mixed with updates it is refused.
          if (deletes && !deleteOnly) {
            return (
              "Error: surface_set cannot delete with updates, send a " +
              "deleteSurface alone to remove a surface."
            );
          }
          if (deleteOnly) {
            const id = SurfaceForm.tabId(surface);
            if (!chat.removeSurface(id)) {
              return `Error: no surface named ${id} to delete.`;
            }
            return `Deleted surface ${id}.`;
          }
          // Creating draws or replaces; update-only merges. A surface carrying a
          // control is drawn with the input half so presses answer.
          if (surface.created) {
            const refusal = SurfaceForm.refusal(surface, "surface_set", {
              inputs: surface.interactive(),
              existed: new Set(),
              workspace: this._workspaceOn(),
            });
            if (refusal) {
              return refusal;
            }
            chat.showSurface(surface);
            return SurfaceForm.summary(surface);
          }
          const id = surface.id;
          if (!id) {
            return (
              "Error: surface_set needs the surface the updates name, every " +
              "updateComponents or updateDataModel carries a surfaceId."
            );
          }
          const entry = chat.storedSurfaces.find((one) => one.id === id);
          if (!entry) {
            return SurfaceForm.unknown(id, "update", chat);
          }
          // The merge: the updates over the surface as it stands, validated before it replaces
          // the entry, a bad update is a failed call (§4); `existed` gates the orphan check.
          const merged = A2Surface.fromStored(entry.surface.toStored());
          for (const message of messages) {
            merged.apply(message);
          }
          const refusal = SurfaceForm.refusal(merged, "surface_set", {
            inputs: merged.interactive(),
            existed: new Set(entry.surface.components.keys()),
            workspace: this._workspaceOn(),
          });
          if (refusal) {
            return refusal;
          }
          chat.updateSurface(id, merged);
          return SurfaceForm.updated(id, merged);
        },
      },
      {
        // Staged like the family: the source's list answer
        // names it in the round it names the doors it reports on, the band's blind spot, closed.
        name: "surface_list",
        description:
          "List the chat's surfaces, the tabs in the band above the " +
          "conversation: each one's id, title and component count, and which " +
          "tab is in front. The id is the key surface_set names. " +
          "Surfaces the user popped into a window of their own are listed apart.",
        parameters: NO_ARGS,
        handler: () => {
          const chat = this.chat();
          if (!chat) {
            return this.noChat(LOG_PREFIX, "surface_list", "list");
          }
          const surfaces = chat.surfaces || [];
          const windowed = chat.popouts || [];
          if (!surfaces.length && !windowed.length) {
            return (
              "The chat holds no surfaces, the band stays empty until " +
              "surface_set draws one."
            );
          }
          const rows = surfaces.map((one) => {
            const surface = one.surface || {};
            const title = surface.title ? `, "${surface.title}"` : "";
            const count = surface.components ? surface.components.size : 0;
            const front = one.id === chat.activeId ? ", the tab in front" : "";
            return `- ${one.id}${title}, ${count} component${
              count === 1 ? "" : "s"
            }${front}`;
          });
          let out = rows.length
            ? `The chat holds ${surfaces.length} surface${
                surfaces.length === 1 ? "" : "s"
              }:\n${rows.join("\n")}`
            : "The chat holds no surfaces in the band.";
          if (windowed.length) {
            out +=
              `\n${
                windowed.length === 1
                  ? "1 surface stands in a window of its own"
                  : `${windowed.length} surfaces stand in windows of their own`
              }: ${windowed.map((one) => one.id).join(", ")}, surface_set ` +
              "still redraws them.";
          }
          return out;
        },
      },
      {
        // Direct like `surface_set`: the assess-before-set flow needs it callable
        // on the first round, before any list could lift it.
        name: "surface_assess",
        direct: true,
        description:
          "Size up the canvas before drawing: the band's room for the surface " +
          "this id would draw, and how its width suits columns or stacking. " +
          "Call it before surface_set when the layout is the part you are " +
          "unsure of.",
        parameters: {
          type: "object",
          properties: {
            surfaceId: {
              type: "string",
              description:
                "The id the surface will carry, the key surface_set names.",
            },
          },
          required: ["surfaceId"],
        },
        handler: (args) => {
          const chat = this.chat();
          if (!chat) {
            return this.noChat(LOG_PREFIX, "surface_assess", "assess");
          }
          const surfaceId = (args && args.surfaceId) || "";
          const size =
            this._window && typeof this._window.canvasSize === "function"
              ? this._window.canvasSize()
              : null;
          if (!size || !size.width) {
            return (
              "The band has no measured width yet; it sizes to the pane once " +
              "a surface stands in it."
            );
          }
          const standing = (chat.storedSurfaces || []).some(
            (one) => one.id === surfaceId,
          );
          return (
            `For id ${surfaceId}: the canvas is ${size.width}x${size.room}. ` +
            "Spend the width: put each related group in a Card and lay the " +
            "Cards side by side across the band, not one Column stacked down " +
            "the height; reserve a single stack for a narrow canvas. Content " +
            `past ${size.room} tall scrolls. ` +
            `Components you can draw: ${SurfaceForm.usable({
              workspace: this._workspaceOn(),
            })}. ` +
            "Draw it with surface_set, which presents it in the band above the " +
            "conversation: pass `messages` with a createSurface for this id and " +
            "the components; the createSurface's metadata.title names the " +
            "surface, labelling its tab and window. " +
            `${standing
              ? `The id ${surfaceId} stands, so drawing replaces that surface.`
              : `The id ${surfaceId} is new, so drawing opens a tab beside the others.`}`
          );
        },
      },
    ];
  }
}
