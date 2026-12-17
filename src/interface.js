/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

export const APPLICATION_NAME = "Dot";
export const APPLICATION_ID = "com._2nv2u.gnome." + APPLICATION_NAME;
export const RESOURCE_PATH = "/com/_2nv2u/gnome/" + APPLICATION_NAME;

// The identity the app's outgoing HTTP carries (llm/http.js, mcp/http.js): a
// provider or an MCP server reading its logs sees Dot, not a blank
// User-Agent — libsoup 3 sends none of its own unless one is set. The version
// is metadata.json's `version`, the two are kept in step by hand.
export const USER_AGENT = `${APPLICATION_NAME}/2 (GNOME Shell extension)`;

// The name *is* the product, so no preference; ChatPrompt.IDENTITY prepends it, nothing clears it.
// Verbatim metadata.json's `name`, the two must agree; a file read costs the shell's main loop.
export const ASSISTANT_NAME = "Dot";

// The models are a **preference**: `llm-models` is one JSON array, **the order is
// the preference**, first enabled row is what a new chat starts on.
export class LLMModel {
  // A broken key is an empty list, not a crash; a row without an id is dropped.
  // Rows come back normalized, so readers assume the fields are there.
  static parse(value) {
    let list = value;
    if (typeof value === "string") {
      try {
        list = JSON.parse(value);
      } catch (e) {
        return [];
      }
    }
    if (!Array.isArray(list)) {
      return [];
    }
    const out = [];
    for (const row of list) {
      if (!row || typeof row !== "object" || !row.id) {
        continue;
      }
      out.push({
        id: String(row.id),
        name: row.name || String(row.id),
        contextWindow: Number(row.contextWindow) || 0,
        provider: row.provider || "",
        apiBase: row.apiBase || "",
        // Empty at rest — the key lives in the keyring (extension/secrets.js)
        // and rides the pushed config; the field normalizes what the wire carries.
        apiKey: row.apiKey ?? "",
        engine: row.engine || "",
        // The effort the model is asked to think with, the endpoint's own
        // reasoning parameter's value; empty sends no parameter.
        reasoning: String(row.reasoning || "").toLowerCase(),
        // The efforts this model supports, the editor's ticks; null is unset, the
        // editor then derives it from the catalog (a known model) or offers all.
        levels: Array.isArray(row.levels)
          ? [
              ...new Set(
                row.levels
                  .map((e) => String(e || "").toLowerCase().trim())
                  .filter(Boolean),
              ),
            ]
          : null,
        enabled: row.enabled !== false,
      });
    }
    return out;
  }

  // The rows offered to the picker, the default and the model button; every
  // helper below takes the JSON string, an array, or nothing.
  static enabled(value) {
    return LLMModel.parse(value).filter((model) => model.enabled);
  }

  // A disabled row still resolves by id: a chat that was on it keeps its name.
  static byId(value, id) {
    for (const model of LLMModel.parse(value)) {
      if (model.id === id) {
        return model;
      }
    }
    return null;
  }

  // What the interface shows for an id: the row's name, or the id itself when
  // it came from somewhere the list does not know.
  static label(value, id) {
    const model = LLMModel.byId(value, id);
    return model ? model.name : id || "";
  }

  // The first enabled row is the fallback when the config carries no model.
  static defaultId(value) {
    const enabled = LLMModel.enabled(value);
    return enabled.length ? enabled[0].id : "";
  }
}

// What `ask` carries, named by mime so the app can tell text from pixels,
// shared because both processes name it; getting it wrong is silent.
export const MimeType = {
  PNG: "image/png",
  JPEG: "image/jpeg",
  HTML: "text/html",
  PLAIN: "text/plain",
};

// The payload of an `ask` call, read off that mime, anything `image/` counts,
// so a BMP selection arrives as a picture, not bytes through a text decoder.
export class Attachment {
  static isImage(type) {
    return String(type || "").startsWith("image/");
  }

  // `ay` arrives as bytes; text is UTF-8. A string is accepted too, so a caller
  // that already holds text (a probe, a standalone run) needs no wrapper.
  static text(value) {
    if (typeof value === "string") {
      return value;
    }
    if (value === null || value === undefined) {
      return "";
    }
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    return new TextDecoder().decode(bytes);
  }
}

// Contract implemented by src/assistant/service.js. The XML is a template
// literal, a backtick inside it closes the string; quote names in comments.
export const DBUS_INTERFACE = `
<node>
  <interface name="com._2nv2u.gnome.${APPLICATION_NAME}">
    <property name="display" type="b" access="readwrite"/>
    <property name="running" type="b" access="readwrite"/>
    <!-- The drop-down mode as this window renders it. Docking is the extension's
         feature, so the mode arrives from its "dropdown-mode" preference through
         the initialize config; the window's own toggle asks for a different one
         for the session by writing this property (it cannot write the gsetting,
         a settings change restarts the extension) and the extension follows the
         PropertiesChanged and docks or releases the window. Read-only for the
         extension: its way of setting the mode is the config it pushes, because
         the app has to decide which of the two is the newer decision (see
         "dropdown_choice"), and a bare write would leave the window's look and
         the exported value disagreeing. The app renders the mode, it hides its
         window buttons, and holds no decision of its own beyond the one
         override the user made in the window. -->
    <property name="dropdown" type="b" access="read"/>
    <!-- Whether the mode above is the window's own override rather than a copy
         of the preference the extension last reported: the app's mode differs
         from the "dropdown_preference" of that report. An extension that comes
         back (a screen lock, a reload, a settings change on another page)
         re-seeds its mode from its key, and takes the app's only when this
         says the app's is a decision, the app is the process that survives,
         so it is the only one that knows whether the user pressed the window's
         toggle after that last report. A preference that has since moved wins
         over an older override, and the app decides that, because the extension
         has no memory of what it pushed. -->
    <property name="dropdown_choice" type="b" access="read"/>
    <!-- Whether an extension is driving this app: its "initialize" has arrived.
         That is what makes the shell's extras real, the dock, the keybinding,
         the shell tools, and a window that hides rather than quits because the
         shell keeps the process alive for the panel. With no extension this is
         an ordinary application: no drop-down toggle, no docked look even if a
         standalone config.json asks for one, and closing its window quits it. -->
    <property name="hosted" type="b" access="read"/>
    <!-- The conversation the assistant is in (see ChatState in this file),
         derived by the app from what its chats hold: "idle" is nothing to
         continue, the current chat has no messages, or the session's
         "idle_timeout" (in minutes, 0 never idles) has run out; "active" is a
         conversation with messages in it, the one the user clicked into or the one
         they typed the first message of, kept until that timeout runs out; "busy"
         is an inference the LLM is still running. Read-only: the bus refuses a
         Set, so the shell never decides what Dot's session is, it reads
         this. The shell draws its panel icon off it, and a panel-icon animation
         would watch "busy". What the window looks like is the property below, not
         this one: opening the chat list is not a conversation. -->
    <property name="chat_state" type="s" access="read"/>
    <!-- The window's own state (see WindowState in this file), derived by the app
         from what it is showing: "closed" is the window off screen, hidden, or
         never shown; "pristine" is it on screen with nothing open, its landing
         page (an empty chat, the chat list closed); "open" is it on screen with
         something that needs room, a conversation with messages, or the chat
         list. Read-only like the one above. This is what the shell sizes a docked
         strip by (a Wayland client cannot resize its own window and GTK4 has no
         resize call at all): the minimum while closed or pristine, its normal
         height once something is open. The two are separate because the shell
         needs both answers and they are not the same question: a session with
         nothing to continue can be showing a chat list that needs the room, and a
         conversation that is worth continuing can be behind a hidden window. -->
    <property name="window_state" type="s" access="read"/>
    <!-- Whether the strip is in use, something of the app's holds it (today: a
         question's window stands over it). Read-only: the shell keeps a docked
         strip on screen while it is true, and asks the property **fresh** at the
         focus loss that would hide the strip, the pushed copy is a cache, and a
         question's announce crosses D-Bus behind mutter's focus event. The app
         cannot keep the strip itself, a Wayland client cannot raise or place its
         own window, and a modal transient of a hidden one never maps at all,
         which leaves a question nobody can see and a turn that never ends. -->
    <property name="in_use" type="b" access="read"/>
    <signal name="present"/>
    <!-- The app is asking the user something: which tool needs the answer and
         the text of the question. Making the question reachable is the shell's
         job (it shows the strip); answering it stays the app's. The text is
         here so the shell can also read the question out, what a voice session
         needs before it can take a spoken answer. -->
    <signal name="question">
        <arg type="s" direction="out" name="tool"/>
        <arg type="s" direction="out" name="heading"/>
        <arg type="s" direction="out" name="body"/>
    </signal>
    <!-- The user has decided one tool's policy for every chat, from inside the
         permission confirmation ("Allow for all chats" / "Deny for all chats").
         The app cannot write gsettings, a settings change restarts the
         extension, and that would un-dock the strip in the middle of the turn
         that is asking, so it reports what it decided and the extension writes
         the tool-permissions key. "policy" is "allow" or "deny": a tool with no
         entry in that map asks, so removing an entry is what "Ask" means and this
         signal never carries it. The app has already applied the answer to its own
         tool table; this is only the copy that survives a restart. -->
    <signal name="permission">
        <arg type="s" direction="out" name="tool"/>
        <arg type="s" direction="out" name="policy"/>
    </signal>
    <!-- The scheduled question's cadence, picked from the journal's own slot:
         the app has already re-timed its clock, and this is the copy that
         survives a restart, the extension patches the 'ambient-tasks' row,
         the same shape as the permission signal above. "task" is the row's id,
         "minutes" the new interval. -->
    <signal name="ambient_interval">
        <arg type="s" direction="out" name="task"/>
        <arg type="i" direction="out" name="minutes"/>
    </signal>
    <!-- The app asking the extension to open its preferences window. That
         window belongs to the shell process: this one has no openPreferences()
         to call, and it cannot know which uuid this install was loaded under,
         so the ask goes out here and the extension performs it, the same shape
         as the permission signal above, where the app reports what only the
         other process can do. No arguments, because the uuid is the extension's
         to know. The button that sends this is drawn only while "hosted" is
         true, so there is somebody to hear it; a standalone run never sends it.
         It is a signal rather than a method the extension exports because the
         extension owns no bus name of its own: its one exported service is
         gated by the tools-gnome switch, which makes it the wrong carrier for a
         preferences window. -->
    <signal name="preferences"/>
    <method name="quit"/>
    <!-- The preferences, as one JSON object. The sections named by
         CONFIG_SECTIONS in assistant/application.js are merged per section, so
         an absent one keeps what the app has; CONFIG_VALUES are plain values.
         'ambient' carries the scheduled questions (the rows as the raw
         'ambient-tasks' string, the quiet span, the family switch, and 'keep',
         how many rounds of that conversation it keeps before the older ones are
         dropped), and 'popup_timeout' says how long a question or a permission
         prompt waits before it is taken away unanswered. -->
    <method name="initialize">
        <arg type="s" direction="in" name="config"/>
    </method>
    <!-- A prompt's payload, in two halves: the instruction (execute false, sent
         first, before the sender knows what it is about) and the content (execute
         true), or one call carrying the content alone. What a prompt MEANS is the
         app's decision, not the shell's: a task about a thing gets a conversation
         of its own, and the app opens it when the first half arrives. The shell
         only sends the bytes and their type; there is no method here for asking
         after a chat, because the shell has nothing to decide about one. -->
    <method name="ask">
        <arg type="ay" direction="in" name="input"/>
        <arg type="s" direction="in" name="type"/>
        <arg type="b" direction="in" name="execute"/>
        <!-- The capture's own scale factor, so the app divides a screenshot to
             the size the user sees exactly as it divides the screenshot tool's
             (MimeType.PNG; 1 when the display has no scaling). The producer
             knows this and the app cannot: it is the shell that draws at
             physical pixels. Text ignores it. A double, not an int, a
             fractionally scaled display reports 1.25 or 1.5, and rounding that
             up shrinks the picture below what the user looks at. -->
        <arg type="d" direction="in" name="scale"/>
    </method>
    <!-- The panel menu's "Close": put the conversation in front of the window
         away, the same state the session's idle clock leaves a conversation in,
         nothing to continue and the window back on its landing page. Nothing is
         deleted: the conversation stays in the sidebar, in the store and on disk
         exactly as it was. This is the one chat act the shell asks for, and it is
         here because only this process can perform it, the chat, its folder, its
         store and its tool table all live there. What the contract still does NOT
         carry is any way to ask for a conversation to OPEN: what being shown means
         is the window's own decision (its "open()" reads its own session, its
         chats and its clock), and a prompt arrives as data on "ask" and decides
         its own conversation the same way.
         "action" is the vocabulary of chat acts rather than one method per verb,
         so the next verb does not change this signature, the app survives a shell
         restart, so every signature change is an install that has to quit the
         running app before the new code means anything (see install.sh). "idle" is
         the only action so far, and it is the window's own landing-page act: the
         chat list closed and a chat nothing has been asked of, which is what
         "chat_state" then reports as idle and "window_state" as pristine. It is
         refused while an answer is streaming.
         The verb is deliberately not "close". The app on the bus can be the older
         build, it survives this one being reinstalled, and an older one reading
         the same word as its own delete would throw a conversation away when the
         user asked to put it away. A mismatch between these two processes has to
         fail as "this app has no such act", never as data lost. Throwing a
         conversation away stays what it always was, and named for it: the sidebar's
         Delete and the assistant's own chat_delete tool. -->
    <method name="chat">
        <arg type="s" direction="in" name="action"/>
    </method>
    <method name="engines">
        <arg type="s" direction="out" name="engines"/>
    </method>
    <!-- Every tool the app implements, whatever the policy says: a JSON array of
         {service, name, description, bytes, direct} rows, bytes being what this
         tool's own definition costs on every round and direct whether that
         definition asks to be on the wire by default. The preferences page lists
         these so each tool gets its own Ask / Allow / Deny choice and its own
         direct tick, held as one JSON object each in the gsettings keys
         tool-permissions and tool-direct: tool-permissions carries only Allow and
         Deny, because a tool with no entry there asks; tool-direct carries a tick
         for a staged tool lifted onto the wire and a false for one whose
         definition asks to be lifted, so a tool with no entry there is whatever
         its own definition says. No policy travels in the row: the policy is the
         user's alone. -->
    <method name="tools">
        <arg type="s" direction="out" name="tools"/>
    </method>
  </interface>
</node>`;

export const ServiceSignal = {
  CHANGED_DISPLAY: "changed::display",
  CHANGED_RUNNING: "changed::running",
  CHANGED_DROPDOWN: "changed::dropdown",
  CHANGED_CHAT_STATE: "changed::chat_state",
  CHANGED_WINDOW_STATE: "changed::window_state",
  CHANGED_IN_USE: "changed::in_use",
  PRESENT: "present",
  QUESTION: "question",
  PERMISSION: "permission",
  AMBIENT_INTERVAL: "ambient_interval",
  PREFERENCES: "preferences",
};

// How long alone before the session goes idle, in minutes (0 never idles), the
// standalone/missing-preference fallback; both processes read the same number.
export const IDLE_TIMEOUT_MINUTES = 30;

// `chat_state`, derived by the app and read-only, the shell draws its panel icon
// off it: idle = nothing to continue, active = a conversation is, busy = inference.
export const ChatState = {
  IDLE: "idle",
  ACTIVE: "active",
  BUSY: "busy",
};

// `window_state`, derived by the app: closed, pristine (landing page), open, the
// shell sizes a docked strip by it.
export const WindowState = {
  CLOSED: "closed",
  PRISTINE: "pristine",
  OPEN: "open",
};

// Drop-down slide duration (ms). Shared so the app holds its unmap for exactly
// as long as the extension animates the strip up under the panel.
export const DROPDOWN_ANIM = 400;

// What a docked strip shrinks to on its landing page, just under what the layout
// needs, mutter raises the request to the window's size hints.
export const DROPDOWN_MIN_HEIGHT = 200;

// The strip's other height is deliberately not a constant: `dropdown-height` is
// a percent-of-work-area preference, default and bounds in the schema.

// The window's normal size, docking pins where the strip hangs, never how big:
// the user resizes it.
export const WINDOW_WIDTH = 1024;
export const WINDOW_HEIGHT = 800;

// The floor under a scheduled question's cadence, minutes, the clock and the
// journal slot's dropdown start at the same number.
export const AMBIENT_INTERVAL_MIN = 5;

// The ceiling under it, minutes, a day; past that the question belongs to a
// schedule the desktop owns.
export const AMBIENT_INTERVAL_MAX = 1440;

// Shell-control service (src/extension/shellService.js), the app's `gnome` tool
// service, one generic dispatch keeps the contract stable as the table grows.
export const SHELL_APPLICATION_ID = APPLICATION_ID + "Shell";
export const SHELL_RESOURCE_PATH = RESOURCE_PATH + "Shell";

// The interface as a **name**, not the XML below: `g_dbus_is_interface_name()`
// fails on a `<node>` blob, the proxy answers NULL with no GError.
export const SHELL_INTERFACE_NAME = SHELL_APPLICATION_ID;

export const SHELL_INTERFACE = `
<node>
  <interface name="${SHELL_INTERFACE_NAME}">
    <method name="control">
        <arg type="s" direction="in" name="method"/>
        <arg type="s" direction="in" name="args"/>
        <arg type="s" direction="out" name="result"/>
    </method>
  </interface>
</node>`;
