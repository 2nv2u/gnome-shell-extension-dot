/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { APPLICATION_NAME } from "../../../interface.js";
import { I18n } from "../../i18n.js";
import { Markdown } from "../../markdown.js";
import { SessionBus } from "./sessionBus.js";

const LOG_PREFIX = "dot-tools-desktop:";

// Posts a notification the way every other app does, one `Notify` call the
// session's daemon answers and the shell draws under its own rules;
// a click on the banner opens back the chat the row came from.
export class Notifier {
  static NAME = "org.freedesktop.Notifications";
  static PATH = "/org/freedesktop/Notifications";
  static IFACE = "org.freedesktop.Notifications";

  // The daemon's three urgencies, in the order it numbers them.
  static URGENCY = ["low", "normal", "critical"];
  // The longest banner this tool will ask for, `0` is the desktop's "keep it until
  // dismissed", so a positive ask is capped and that is the documented way to mean it.
  static MAX_SECONDS = 120;

  // The daemon honours no markup and shows only the label's first lines, so the shape
  // is decided here once; what a cap drops stays in the chat.
  static MAX_TITLE = 90;
  static MAX_BODY = 600;

  // The ids this process posted with an act of their own, and the one receiver
  // that answers them: the daemon's `ActionInvoked` for the `default` action,
  // the click on the banner itself.
  static #opens = new Map();
  static #watching = false;

  // Remember what a click on the banner should do; the first track arms the
  // receiver, one subscription for the life of the process.
  static track(id, activate) {
    if (typeof activate !== "function" || !(Number.isFinite(id) && id > 0)) {
      return;
    }
    if (!Notifier.#watching) {
      Notifier.#watching = true;
      Notifier.#watch();
    }
    Notifier.#opens.set(id, activate);
  }

  static #watch() {
    try {
      // sender, interface, member, path, arg0, flags, callback — the order
      // engine.js's subscription documents, and the only one GJS takes.
      const connection = SessionBus.connection(Gio.BusType.SESSION);
      connection.signal_subscribe(
        Notifier.NAME,
        Notifier.IFACE,
        "ActionInvoked",
        Notifier.PATH,
        null,
        Gio.DBusSignalFlags.NONE,
        (conn, sender, path, iface, name, params) => {
          const [id] = params ? params.deepUnpack() : [];
          const activate = Notifier.#opens.get(id);
          if (!activate) {
            return;
          }
          // The act is spent: a second click on the same banner has nowhere to go.
          Notifier.#opens.delete(id);
          console.log(
            LOG_PREFIX,
            `notification ${id} clicked, opening what asked`,
          );
          activate();
        },
      );
    } catch (e) {
      // The watch is the click's half only: without it the row posts and a
      // click answers nothing, exactly as before the row carried the action.
      console.warn(
        LOG_PREFIX,
        "the notification click watch could not be armed:",
        e.message,
      );
    }
  }

  // One field made fit to be drawn: markers become bullets first (`Markdown.strip`
  // drops them for TTS, a label needs the bullet); the model's newlines are kept.
  static clean(text, bullets = false) {
    let out = String(text ?? "").replace(/\r\n?/g, "\n");
    if (bullets) {
      out = out.replace(/^([ \t]*)[-*+][ \t]+/gm, "$1\u2022 ");
    }
    out = Markdown.strip(out);
    return out
      .split("\n")
      .map((line) => line.replace(/[ \t]+$/g, ""))
      .filter((line, at, all) => line.trim() || (all[at - 1] || "").trim())
      .join("\n")
      .trim();
  }

  // The end of the first sentence, or -1: the break a title that swallowed the whole
  // message is split at, so the headline stays a headline.
  static #sentenceEnd(text) {
    const found = text.slice(0, Notifier.MAX_TITLE).match(/.*?[.!?:](\s|$)/);
    return found ? found[0].trimEnd().length : -1;
  }

  // Cut on a line or word boundary when there is one, a cut that lands mid-word is
  // worse than one that loses a word.
  static cut(text, limit) {
    if (text.length <= limit) {
      return { text, truncated: false };
    }
    const at = Math.max(
      text.lastIndexOf("\n", limit),
      text.lastIndexOf(" ", limit),
    );
    return {
      text: `${text.slice(0, at > 0 ? at : limit).trimEnd()}\u2026`,
      truncated: true,
    };
  }

  // {title, body} → what the daemon is handed, plus `truncated` when a cap bit.
  static shape({ title = "", body = "" } = {}) {
    let head = Notifier.clean(title).replace(/\s*\n\s*/g, " ");
    let text = Notifier.clean(body, true);
    if (!text && head.length > Notifier.MAX_TITLE) {
      const at = Notifier.#sentenceEnd(head);
      if (at > 0) {
        text = head.slice(at).trim();
        head = head.slice(0, at).trim();
      }
    }
    const cutHead = Notifier.cut(head, Notifier.MAX_TITLE);
    const cutText = Notifier.cut(text, Notifier.MAX_BODY);
    return {
      title: cutHead.text,
      body: cutText.text,
      truncated: cutHead.truncated || cutText.truncated,
    };
  }

  // {title, body, urgency, timeout, onActivate} → the id; timeout in ms (-1 the daemon's
  // default, 0 until dismissed). The app icon is deliberately empty, the shell draws
  // the source's. `onActivate` is what a click on the banner should do: the row rides
  // the `default` action, the click comes back as `ActionInvoked`, and the id is
  // remembered against the act until it fires.
  static async send({
    title = "",
    body = "",
    urgency = "",
    timeout = -1,
    onActivate = null,
  } = {}) {
    const shaped = Notifier.shape({ title, body });
    // Asked after the clean-up, because a field of nothing but markup characters is
    // an empty one by the time it would be drawn.
    if (!shaped.title && !shaped.body) {
      return "Error: a notification needs a title or a body";
    }
    const hints = {};
    const rung = Notifier.URGENCY.indexOf(String(urgency).toLowerCase());
    if (rung >= 0) {
      hints.urgency = GLib.Variant.new_byte(rung);
    }
    try {
      // `a{sv}` wants a JS object whose values are Variants, the urgency is a byte in
      // the daemon's numbering; `GLib.VariantDict` throws in GJS, so the object form.
      const reply = await SessionBus.connection(Gio.BusType.SESSION).call(
        Notifier.NAME,
        Notifier.PATH,
        Notifier.IFACE,
        "Notify",
        new GLib.Variant("(susssasa{sv}i)", [
          // The app's own name, so the shell files the row under the app the
          // desktop knows, the same source the dock and the list show.
          APPLICATION_NAME,
          0, // replaces_id: a fresh notification
          "", // app_icon: see the note above
          shaped.title,
          shaped.body,
          // The hidden `default` action: no button is drawn for it, a click on
          // the banner itself comes back as `ActionInvoked(id, "default")`.
          ["default", I18n._("Open")],
          hints,
          Math.round(Number.isFinite(timeout) ? timeout : -1),
        ]),
        GLib.VariantType.new("(u)"),
        Gio.DBusCallFlags.NONE,
        5000,
        null,
      );
      const id = reply ? reply.recursiveUnpack()[0] : null;
      if (id !== null) {
        Notifier.track(id, onActivate);
      }
      // The report is the shaped text, so the model is told what was drawn rather
      // than what it sent: `truncated` is the note that says keep it shorter.
      const report = { id, title: shaped.title };
      if (shaped.truncated) {
        report.truncated = true;
      }
      console.info(
        LOG_PREFIX,
        `notification ${id} posted: ${shaped.title}` +
          (shaped.truncated
            ? " (cut, the full text stays in the chat)"
            : ""),
      );
      return JSON.stringify(report);
    } catch (e) {
      // The daemon being absent is a report, not a crash: a session without one
      // (a bare compositor, a nested test session) simply has nowhere to post.
      console.warn(LOG_PREFIX, "notification could not be posted:", e.message);
      return `Error: the notification could not be posted: ${e.message}`;
    }
  }
}
