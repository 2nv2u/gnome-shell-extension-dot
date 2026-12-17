/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The `surface` family: its own service so
// it switches off alone; `surface_set` draws surfaces in the band.

import { A2Catalog } from "../../a2ui/catalog.js";
import { A2Surface } from "../../a2ui/surface.js";
import { ToolCall } from "../call.js";

const LOG_PREFIX = "dot-tools-surface:";

// What the answer says a surface landed, and what `restore` looks for, the same
// word, so a failed call is never read back as a section.
const SHOWN = "Shown";

export class SurfaceForm {
  // The tool's arguments: the protocol's own `agent_to_renderer` messages, in
  // order, each naming its surface by surfaceId.
  static PARAMETERS = {
    type: "object",
    properties: {
      messages: {
        type: "array",
        items: { type: "object" },
        description:
          "A2UI messages in order, each naming its surface by surfaceId.",
      },
    },
    required: ["messages"],
  };

  // `add_visual`'s arguments: the wire's messages plus a **required** caption,
  // the visual's alt text; a visual is a record, and one without it is a dead bubble.
  static visualParameters() {
    return {
      ...SurfaceForm.PARAMETERS,
      properties: {
        ...SurfaceForm.PARAMETERS.properties,
        caption: {
          type: "string",
          description:
            "A one-line description of what you drew, the visual's caption, " +
            "read out, copied, and shown under the surface",
        },
      },
      required: [...SurfaceForm.PARAMETERS.required, "caption"],
    };
  }

  // The display half in one line, the error paths name it as what surfaces draw;
  // the whole block with what each component carries is a refusal's
  static DRAWN = A2Catalog.VIEW.join(", ");

  // The components a surface can draw, the display half and the input half when the
  // surface carries a control: the one line the definition names, vocabulary before the call (§6).
  static USABLE = A2Catalog.VIEW.concat(A2Catalog.INPUT).join(", ");

  // The same line for one configuration: FilePicker stands only while a workspace is
  // offered, the table's verdict, so the briefing cannot name a control the chat cannot draw.
  static usable({ workspace = false } = {}) {
    return A2Catalog.VIEW.concat(A2Catalog.inputNames({ workspace })).join(", ");
  }

  // The payload's shape, riding the error paths, a missing
  // payload or a refusal, so one answer of a model's own call teaches it (§6).
  static SHAPE =
    "Each message is one envelope, createSurface {surfaceId, components, " +
    "dataModel?, metadata?: {title}}, updateComponents {surfaceId, components}, " +
    'updateDataModel {surfaceId, path, value} (no path or "/" replaces the ' +
    "whole model; a null value deletes the key), deleteSurface {surfaceId}. A " +
    "component is {id, component, …its properties, children: […]}, children " +
    'referencing components by id. Bindings are {"@path": "/…"} or ' +
    '{"@call": …}; v0.9 spells them path/call. An "action" rides Button or ' +
    'ChoicePicker and is one of two doors: {"event": {"name", "context?"}}, ' +
    "and the press returns to you as its turn with the context resolved at press " +
    'time; or {"local": {"tool", "args?", "into?"}}, and the press runs ' +
    "that tool with no turn at all, landing its result in the data model at " +
    '"into" (default "/", the whole model), the answer replaces what stands ' +
    "there, so values you compute yourself belong outside the path a refresh " +
    "rewrites; reach for local when a press only re-reads data, as a refresh " +
    'does, and the tool still passes the permission gate. A "version": "1.0" ' +
    "string is optional.";

  // The payload as a surface, or null when it is not A2UI at all. A model that
  // sends the messages as one JSON string is accepted, never advertised.
  static read(args) {
    const messages = args ? args.messages : undefined;
    if (Array.isArray(messages) && messages.length) {
      return A2Surface.fromMessages(messages);
    }
    if (typeof messages === "string") {
      return A2Surface.fromText(messages);
    }
    const text = args ? args.a2ui : undefined;
    return typeof text === "string" ? A2Surface.fromText(text) : null;
  }

  // The payload's messages as an array, however they arrived: the merge applies them
  // over the surface as it stands, `read` builds a fresh surface from them.
  static messageList(args) {
    const messages = args ? args.messages : undefined;
    if (Array.isArray(messages)) {
      return messages;
    }
    const a2ui = args ? args.a2ui : undefined;
    let text = "";
    if (typeof messages === "string") {
      text = messages;
    } else if (typeof a2ui === "string") {
      text = a2ui;
    }
    return A2Surface.messagesIn(text) || [];
  }

  // The payload a call without one answers with, the envelope with it, so an
  // error teaches the shape once; both doors tell the model the same shape
  static missing(name) {
    return (
      `Error: ${name} needs messages: [ … ], the A2UI messages, ` +
      `starting with createSurface. The shape of a payload: ` +
      `${SurfaceForm.SHAPE}\n Surfaces draw ${SurfaceForm.DRAWN}.`
    );
  }

  // What an undrawable surface answers with, a failed call, not a half-built band (§4):
  // `inputs` picks the half, `existed` gates the orphan check, `workspace` FilePicker's flag.
  static refusal(
    surface,
    name = "surface_set",
    { inputs = false, existed = null, workspace = false } = {},
  ) {
    const problems = surface.problems({ inputs, existed, workspace });
    if (!problems.length) {
      return "";
    }
    console.warn(LOG_PREFIX, `${name}: refused, ${problems.join("; ")}`);
    const drawn = inputs
      ? 'A control you give an "action" is drawn live: an event press comes ' +
        "back to you as its turn, a local press runs its tool with no turn."
      : `Surfaces draw ${SurfaceForm.DRAWN}; anything the user answers belongs in ` +
        "user_ask.";
    return (
      `Error: the surface cannot be drawn, ${problems.join("; ")}. ` +
      drawn +
      `\nThe shape of a payload: ${SurfaceForm.SHAPE}\n` +
      " The vocabulary, with what each component must carry:\n" +
      // The protocol's own loop, and the one place the full block is paid for:
      // a tool result enters the history once, not once per round.
      A2Catalog.describe({ inputs, workspace })
    );
  }

  // The one line the note row and the journal read, what landed, settled from
  // the log and not from the model's echo.
  static summary(surface) {
    const count = surface.components.size;
    return `${SHOWN}: ${count} component${count === 1 ? "" : "s"} in the band`;
  }

  // The line a visual answers with, recorded, not shown: the record rides the chat as
  // a bubble, not the section (§2's carve-out), and `restore` never reads the word.
  static recorded(surface) {
    const count = surface.components.size;
    return (
      `Recorded: ${count} component${count === 1 ? "" : "s"} ` +
      "in the chat as a visual"
    );
  }

  // The transcript's last drawn surface, rebuilt when the record is absent or unreadable;
  // only drawing calls rebuild, and `workspace` spares what the family allowed when it drew.
  static restore(history, { workspace = false } = {}) {
    const rows = history || [];
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      for (const call of rows[index].toolCalls || []) {
        const asked = SurfaceForm._askedFor(call);
        if (!asked) {
          continue;
        }
        // Only a call that answered "Shown" drew anything: the same word the
        // handler answers with, read off the tool message it is paired with.
        if (!SurfaceForm._shown(rows, call.id)) {
          continue;
        }
        const surface = SurfaceForm.read(asked);
        // The band's verdict, the call drew it interactive or read, and the
        // rebuild must not refuse what it drew (surface.js `interactive`).
        if (
          surface &&
          !surface.problems({
            inputs: surface.interactive(),
            workspace,
          }).length
        ) {
          return surface;
        }
      }
    }
    return null;
  }

  // The surfaceId a `surface_set` call acts on: every act on one surface lands in one
  // circle; the older `app_set`, `update_app`, `show_app` read theirs too.
  static groupKey(name, args) {
    const bare = ToolCall.split(name).bare;
    if (bare === "update_app") {
      const surface = SurfaceForm.read(args);
      return (
        String((args || {}).surfaceId || (surface && surface.id) || "") || null
      );
    }
    if (bare !== "show_app" && bare !== "app_set" && bare !== "surface_set") {
      return null;
    }
    const surface = SurfaceForm.read(args);
    return (surface && surface.id) || null;
  }

  // The error a surface-named call answers with when the chat holds no such surface,
  // naming what it does hold, so the model's next call is the right one.
  static unknown(id, verb, chat) {
    const held = (chat.storedSurfaces || []).map((one) => one.id).join(", ");
    return (
      `Error: no surface named ${id} to ${verb}, the chat holds ` +
      `${held || "nothing"}.`
    );
  }

  // The line a merge answers with, counted like a draw's; the word differs on purpose:
  // `restore` reads the drawing's ("Shown"), and a merge rides the tab's file, not the transcript.
  static updated(id, surface) {
    const count = surface.components.size;
    return (
      `Updated surface ${id}: ${count} component${count === 1 ? "" : "s"} ` +
      "in the band"
    );
  }

  // The tab's identity: the record's id, else the surfaceId, else "surface", one
  // owner for the places that spell it.
  static tabId(surface, stored = "") {
    return String(stored || (surface && surface.id) || "surface");
  }

  // The call's arguments, whichever door: `surface_set` (or the older `app_set`, `show_app`)
  // lifted to a definition, or the `surface` source's `action: run`, the default door.
  static _askedFor(call) {
    const run = (call || {}).function || {};
    const name = String(run.name || "");
    const args = SurfaceForm._arguments(run.arguments);
    if (!args) {
      return null;
    }
    if (
      name.endsWith("surface_set") ||
      name.endsWith("app_set") ||
      name.endsWith("show_app")
    ) {
      return args;
    }
    if (
      args.action === "run" &&
      (args.tool === "surface_set" ||
        args.tool === "app_set" ||
        args.tool === "show_app")
    ) {
      return SurfaceForm._arguments(args.args);
    }
    return null;
  }

  // A call's arguments, object or the JSON string a model writes them in; what
  // parses to anything but an object is not a call this tool can read.
  static _arguments(raw) {
    if (raw && typeof raw === "object") {
      return raw;
    }
    if (typeof raw !== "string") {
      return null;
    }
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : null;
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `a surface_set call's arguments are not JSON: ${e.message}`,
      );
      return null;
    }
  }

  // Whether the call's own result says it drew a surface.
  static _shown(rows, callId) {
    for (const row of rows) {
      if (row.role === "tool" && row.toolCallId === callId) {
        return String(row.content || "").startsWith(SHOWN);
      }
    }
    return false;
  }
}
