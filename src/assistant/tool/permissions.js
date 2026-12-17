/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Permission gate, every tool handler runs behind it, the chat's table and the
// /mcp endpoint's; policy, scopes and the dialog.

import GLib from "gi://GLib";
import Adw from "gi://Adw?version=1";
import Gtk from "gi://Gtk?version=4.0";

import * as Utils from "../../extension/utils.js";
import { I18n } from "../i18n.js";
import { ToolOrigin } from "./origin.js";
import { ToolResult } from "./result.js";
// The patience of a question is the vocabulary's, not this dialog's, the gate's
// confirmation and `user_ask`'s form are the same interruption.
import { QuestionForm } from "./question.js";
import { SCOPES, ScopePager } from "./scopePager.js";

const LOG_PREFIX = "dot-perms:";

// The six answers, allow and deny at three scopes, in the vocabulary the gate,
// the chat's map and the extension all speak; anything else is `deny_once`.
const ANSWERS = new Set([
  "allow_once",
  "allow_chat",
  "allow_all",
  "deny_once",
  "deny_chat",
  "deny_all",
]);


// The response a close without a press arrives as, deliberately **not** one of
// the two: closing is no decision about a scope.
const NOT_NOW = "not_now";


export class PermissionGate {
  constructor(window, config = {}, cancelCheck = null) {
    this._window = window;
    // The user's decisions: one entry per tool they have set a policy for. A
    // tool that is not in it asks.
    this._policy = config.permissions || {};
    // How long a confirmation waits before it is taken away, the same clock as
    // `user_ask`'s.
    this._popupTimeout = config.popup_timeout;
    // What the user decided inside *this* conversation, name -> allow | deny.
    // The "for this chat" answers land here, and they go away with the chat.
    this._chat = new Map();
    this._cancelCheck = cancelCheck || (() => false);
    // Armed by the ToolTable: a decision rebuilds what the model is offered, not
    // just the call in front, a denied tool leaves the table.
    this.onChange = null;
  }

  setPolicy(permissions) {
    this._policy = permissions || {};
  }

  // The all-chats map as it stands, what the status popover's rows pin on: a
  // policy entry decides over the chat's own answer (`mode`, below).
  policy() {
    return this._policy;
  }

  // This conversation's answers as the manifest's plain row, and back again when
  // the chat opens: an allowed tool does not ask again, a refused one stays refused.
  chatDecisions() {
    return Object.fromEntries(this._chat);
  }

  setChatDecisions(rows) {
    this._chat = new Map(Object.entries(rows || {}));
  }

  // The popover's per-row verdict, written directly: allow or deny lands in the map,
  // ask clears it — absence is the asking; `onChange` rebuilds as a gate answer does.
  setChatDecision(name, verdict) {
    if (verdict === "allow" || verdict === "deny") {
      this._chat.set(name, verdict);
    } else {
      this._chat.delete(name);
    }
    if (this.onChange) {
      this.onChange();
    }
  }

  // The way back from a "for this chat" answer: the names, for the report, and
  // the map emptied, the status popover's header disc is the only reach.
  resetChat() {
    const names = Array.from(this._chat.keys());
    this._chat.clear();
    return names;
  }

  // The chat that owns this gate arms it: the modal is dismissed when *that*
  // turn is cancelled (Stop), not by anything else that is going on.
  setCancelCheck(check) {
    this._cancelCheck = check || (() => false);
  }

  // The one clock for both kinds of question, `user_ask`'s form and this
  // confirmation wait the same number of minutes before they are taken away.
  setPopupTimeout(minutes) {
    this._popupTimeout = minutes;
  }

  // The deadline off `popup_timeout`, the question vocabulary's verdict, floor
  // and default, so this gate and `user_ask` cannot drift apart.
  timeoutMinutes() {
    return QuestionForm.timeoutMinutes({
      popup_timeout: this._popupTimeout,
    });
  }

  // The app's D-Bus service through the window, the gate is per chat, the
  // service one per app; null before a window exists, announce skipped then.
  _service() {
    return this._window && this._window.application
      ? this._window.application.service
      : null;
  }

  // The user's decision wins and an undecided tool asks; a chat's own answer is
  // that decision too, and cannot shadow a preference.
  mode(tool) {
    const override = this._policy[tool.name];
    if (override === "allow" || override === "deny") {
      return override;
    }
    return this._chat.get(tool.name) || "ask";
  }

  // Runs one tool under the policy; a refusal answers `Error: …` and is flagged
  // **`refused`**, the call did not happen, its arguments are not wrong.
  async run(tool, args, origin) {
    const mode = this.mode(tool);
    if (mode === "deny") {
      return {
        result: `Error: permission denied, '${tool.name}' is not allowed`,
        success: false,
        refused: true,
      };
    }
    if (mode === "ask") {
      const answer = await this._ask(tool, origin);
      this.#remember(tool.name, answer);
      if (answer.startsWith("deny")) {
        return {
          result: `Error: the user denied '${tool.name}'`,
          success: false,
          refused: true,
        };
      }
    }
    try {
      const result = await tool.handler(args || {}, origin);
      if (result && typeof result === "object" && "success" in result) {
        return result;
      }
      // A plain-string answer follows the family's convention: an error reads
      // `Error: …`, else the icon never turns red (`ToolResult.isError`).
      const text = String(result ?? "");
      return { result: text, success: !ToolResult.isError(text) };
    } catch (e) {
      return { result: `Error: ${e.message}`, success: false };
    }
  }

  // Where an answer lands: `*once` decides the call only, "this chat" the
  // conversation's map, "all chats" the policy out to the extension.
  #remember(name, answer) {
    const scope = { allow_chat: "allow", deny_chat: "deny" }[answer];
    if (scope) {
      this._chat.set(name, scope);
    } else if (answer === "allow_all" || answer === "deny_all") {
      const policy = answer === "allow_all" ? "allow" : "deny";
      this._policy[name] = policy;
      const service = this._service();
      if (service) {
        service.permission(name, policy);
      }
      console.info(
        LOG_PREFIX,
        `'${name}' set to ${policy} for every chat` +
          (service ? "" : ", no extension to write the preference"),
      );
    } else {
      return;
    }
    if (this.onChange) {
      this.onChange();
    }
  }

  // The confirmation: Allow above Deny walked through three scopes; closing or
  // stopping the turn is `deny_once`, whatever step was reached.
  _ask(tool, origin) {
    return new Promise((resolve) => {
      // The deadline, armed once the dialog exists: nobody answers and the
      // confirmation goes the least committal way.
      const deadline = new Utils.Timer(0);
      const [heading, body] = PermissionGate.askText(tool, origin);
      // An unseen question wedges the session, so it is announced and the shell keeps
      // the strip up while in use (this app cannot place a Wayland window).
      const service = this._service();
      if (service) {
        service.question(tool.name, heading, body);
      }
      // The same two verdicts `user_ask`'s form makes (QuestionForm.placement):
      // hosted the announce carries the ask; block only over a kept window.
      const place = QuestionForm.placement({
        service,
        visible: Boolean(this._window && this._window.get_visible()),
      });
      if (place.present) {
        console.info(
          LOG_PREFIX,
          `'${tool.name}' asks with no shell on the bus, presenting the window`,
        );
        this._window?.present();
      }
      const dialog = new Adw.MessageDialog({
        transient_for: place.block ? this._window : null,
        modal: place.block,
        heading: heading,
        body: body,
      });
      // The two answers stacked, **Allow above Deny**, not dialog responses:
      // libadwaita lays those side by side by measurement.
      const allow = new Gtk.Button();
      allow.add_css_class("suggested-action");
      const deny = new Gtk.Button();
      deny.add_css_class("destructive-action");
      // The answers' own words slide with the step, the scope change seen travelling;
      // the stack's homogeneous width keeps the buttons one size on every step.
      const slidingWords = (pick) => {
        const stack = new Gtk.Stack({
          transition_type: Gtk.StackTransitionType.SLIDE_LEFT_RIGHT,
          vhomogeneous: true,
          hhomogeneous: true,
        });
        SCOPES.forEach((scope, i) => {
          stack.add_named(
            new Gtk.Label({ label: pick(scope), xalign: 0.5 }),
            String(i),
          );
        });
        return stack;
      };
      const allowWords = slidingWords((scope) => I18n._(scope.allowLabel));
      const denyWords = slidingWords((scope) => I18n._(scope.denyLabel));
      allow.set_child(allowWords);
      deny.set_child(denyWords);
      const answers = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 6,
      });
      answers.add_css_class("permission-answers");
      answers.append(allow);
      answers.append(deny);
      // The scope belongs on the buttons' own words, one to look elsewhere for
      // is one to press by accident; the step slides the words, never the buttons.
      const pager = new ScopePager((scope) => {
        const at = String(SCOPES.indexOf(scope));
        allowWords.set_visible_child_name(at);
        denyWords.set_visible_child_name(at);
      });
      const content = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
      });
      content.append(pager.pages);
      content.append(answers);
      content.append(pager.nav);
      dialog.set_extra_child(content);
      // The room as minimums, the measurement `user_ask`'s form takes, libadwaita
      // clamps the natural size and leaves the minimum (`QuestionForm.fit`).
      const room = QuestionForm.fit(this._window || dialog, content);
      dialog.width_request = room.width;
      content.height_request = room.height;
      // The response area stays empty, so the dialog says it has none and
      // `styles/window.css` takes libadwaita's dead padding away.
      dialog.add_css_class("no-responses");
      // **No default response**: an Enter sits three arrows from a lasting
      // decision; the close is its own id, never `deny`.
      dialog.set_close_response(NOT_NOW);

      let done = false;
      const finish = (answer) => {
        if (done) {
          return;
        }
        done = true;
        watch.cancel();
        deadline.cancel();
        if (service) {
          service.in_use = false;
        }
        // Taking the answer takes the dialog too, nothing else closes it, since
        // the answers are content widgets; the late `response` hits `done`.
        if (dialog.get_visible()) {
          dialog.close();
        }
        resolve(answer);
      };

      // One place turns answer plus step into the stored name and logs the pair,
      // what a "wrong click" report turns on; both paths produce it alike.
      const settle = (which) => {
        // The step decides the scope; anything not one of the two, the close
        // response above all, is `deny_once`, the answer that cannot over-allow.
        const answer = PermissionGate.answerFor(which, pager.index);
        console.info(
          LOG_PREFIX,
          `'${tool.name}' answered: ${which} @ ${pager.scope.title}` +
            ` -> ${answer}`,
        );
        finish(answer);
      };
      allow.connect("clicked", () => settle("allow"));
      deny.connect("clicked", () => settle("deny"));

      // Cancelling the stream closes the modal, `finish` is the one way out, and
      // does nothing if an answer came in the same beat.
      const watch = new Utils.Timer(500, true, GLib.PRIORITY_DEFAULT);
      watch.run(() => {
        if (this._cancelCheck()) {
          finish("deny_once");
        }
      });

      // Only the close response arrives; `done` guards the close `finish` emits,
      // and no "close-request" handler: it fires before `response`, denying all.
      dialog.connect("response", (self, response) => {
        if (done) {
          return;
        }
        settle(response);
      });
      // A dialog gone without answering must not wedge the chat, destroyed or
      // only unmapped, both deferred a turn so a real answer wins (`finish` keeps).
      const abandon = (why) => {
        Utils.Timer.run(0, () => {
          if (done) {
            return;
          }
          console.info(LOG_PREFIX, `'${tool.name}' confirmation ${why}`);
          finish("deny_once");
        });
      };
      dialog.connect("destroy", () => abandon("closed without an answer"));
      dialog.connect("unmap", () => abandon("was hidden without an answer"));
      // The clock every question keeps: nobody answers, `deny_once`, no lasting
      // decision, which lets a scheduled round ask.
      const minutes = this.timeoutMinutes();
      deadline.run(
        () => {
          if (done) {
            return;
          }
          console.info(
            LOG_PREFIX,
            `'${tool.name}' confirmation was never answered within ` +
              `${minutes} minute(s)`,
          );
          finish("deny_once");
        },
        minutes * 60 * 1000,
      );
      dialog.present();
      console.info(LOG_PREFIX, `asking permission for '${tool.name}'`);
    });
  }

  // The answer a response id commits at a step: the scope comes from the step,
  // not the id; display-free on purpose, so a probe drives it without widgets.
  static answerFor(response, step) {
    // A step outside the three is the narrowest one: an out-of-range step must
    // never widen what a press commits.
    const scope = SCOPES[step] || SCOPES[0];
    let answer = null;
    if (response === "allow") {
      answer = scope.allow;
    } else if (response === "deny") {
      answer = scope.deny;
    }
    return ANSWERS.has(answer) ? answer : "deny_once";
  }

  // What the modal says: the tool writes its own confirmation, since only it knows
  // what it is about to do, a server tool's list hands over no wording.
  static askText(tool, origin) {
    const [heading, body] = tool.ask
      ? [I18n._(tool.ask[0]), I18n._(tool.ask[1])]
      : [
          I18n._("Allow this action?"),
          I18n._("Dot wants to run '{tool}'.", "{tool}", tool.name),
        ];
    // The same line the question form shows: a call that came over the endpoint
    // is the assistant being used as someone else's hands.
    const who = ToolOrigin.text(origin);
    return [heading, who ? `${body}\n\n${who}` : body];
  }
}
