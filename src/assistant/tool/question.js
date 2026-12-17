/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// `user_ask`, the assistant asking for something only the user can supply: one
// dialog over the one A2UI template the model draws; form and depth.

import Adw from "gi://Adw?version=1";
import Gtk from "gi://Gtk?version=4.0";

import * as Utils from "../../extension/utils.js";
import { A2View } from "../a2ui/view.js";
import { I18n } from "../i18n.js";
import { AskSurface } from "./askSurface.js";
import { ToolOrigin } from "./origin.js";

const LOG_PREFIX = "dot-tools-question:";

// The floor under `popup_timeout`: prefs reads the schema's range, but a
// hand-written config.json can carry any number.
const MIN_TIMEOUT_MINUTES = 1;

// The question vocabulary, with no widget in sight: what the model asked for,
// what the user answered, and what goes back to the model.
export class QuestionForm {
  // How long a question waits when the config says nothing: the schema's shipped
  // default, so standalone and hosted are patient for the same span.
  static DEFAULT_TIMEOUT_MINUTES = 2;

  // The deadline off `popup_timeout`, floored, a question that never times out
  // is not a preference; one clock for both kinds of ask.
  static timeoutMinutes(config = {}) {
    const asked = Number(config?.popup_timeout);
    if (!Number.isFinite(asked)) {
      return QuestionForm.DEFAULT_TIMEOUT_MINUTES;
    }
    return Math.max(MIN_TIMEOUT_MINUTES, Math.round(asked));
  }

  static HEADING = "Dot is asking";

  // The room a prompt takes: libadwaita clamps a message dialog's size, so the
  // form measures its content in as **minimums**.
  static PROMPT_MIN_WIDTH = 420;
  static PROMPT_MAX_WIDTH = 720;
  // Not a comfort floor: a one-line question gets a short popup. This only stands
  // between a form and the collapsed one a measurement that read nothing makes.
  static PROMPT_MIN_HEIGHT = 64;
  static PROMPT_MAX_HEIGHT = 520;
  static PROMPT_SCREEN_SHARE = 0.7;

  // The line length the gate's scope words cap at, in Pango letters; the form's
  // labels carry no cap, its measured width is what breaks the lines.
  static PROMPT_WRAP_CHARS = 52;

  // The screen the window stands on: GDK's work area is unreachable from GJS, so
  // the monitor's whole geometry, generous by a few pixels, first monitor as fallback.
  static screen(window) {
    const display = window.get_display();
    const surface = window.get_surface ? window.get_surface() : null;
    const monitor =
      (surface ? display.get_monitor_at_surface(surface) : null) ||
      display.get_monitors()[0] ||
      null;
    const box = monitor ? monitor.get_geometry() : null;
    if (!box || !(box.width > 1) || !(box.height > 1)) {
      return null;
    }
    return { width: box.width, height: box.height };
  }

  // The ceilings and floors for one screen, `null` leaves the absolute ceilings;
  // the floor steps down on a small screen rather than hanging off it.
  static budget(screen) {
    const share = QuestionForm.PROMPT_SCREEN_SHARE;
    const wide = screen
      ? Math.min(
          QuestionForm.PROMPT_MAX_WIDTH,
          Math.round(screen.width * share),
        )
      : QuestionForm.PROMPT_MAX_WIDTH;
    const tall = screen
      ? Math.min(
          QuestionForm.PROMPT_MAX_HEIGHT,
          Math.round(screen.height * share),
        )
      : QuestionForm.PROMPT_MAX_HEIGHT;
    return {
      wide,
      tall,
      narrow: Math.min(QuestionForm.PROMPT_MIN_WIDTH, wide),
      short: Math.min(QuestionForm.PROMPT_MIN_HEIGHT, tall),
    };
  }

  // The form's two numbers, clamped into the budget; a form measuring as nothing
  // keeps the floors (the shared `measure`:).
  static fit(window, content) {
    const { wide, tall, narrow, short } = QuestionForm.budget(
      QuestionForm.screen(window),
    );
    const wanted = content.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
    const width = Math.min(Math.max(wanted, narrow), wide);
    const high = content.measure(Gtk.Orientation.VERTICAL, width)[1];
    return { width, height: Math.min(Math.max(high, short), tall) };
  }

  // One verdict for the dialog: present only standalone; attached over the window
  // while it is on screen, its own top-level when away.
  static placement({ service = null, visible = false } = {}) {
    const hosted = Boolean(service);
    return {
      present: !hosted,
      block: !hosted || Boolean(visible),
    };
  }

  // The one line the `question` signal carries to the extension (the strip and a
  // voice session read it): the form's own heading, and who asked.
  static summary(line, who = "") {
    const text = String(line || "");
    return who ? `${text}\n${who}` : text;
  }
}

// The tool's arguments: the one door, the form as A2UI messages. The worked
// example rides a failed call, never the definition.
export const QUESTION_PARAMETERS = {
  type: "object",
  properties: {
    a2ui: {
      description:
        "The form as A2UI messages, an array or one JSON string, starting " +
        "with createSurface. Every control binds its value under /answers " +
        "(one branch per question, e.g. /answers/0), and a Button whose press " +
        "is the answer names its event. The answer comes back as " +
        '{answers: {…}}, a press as {action: "…", answers: {…}}. A failed ' +
        "call answers with a worked form.",
    },
  },
  required: ["a2ui"],
};

// The form as one page: the model's own `root`, built out of the one validated
// template (`a2ui/view.js`).
class QuestionPage {
  constructor(surface, options) {
    const built = A2View.build(surface, { ...options, root: null });
    this._widget = built.widget;
    // A control that could not be drawn is no answer to wait for, the OK waits
    // on every field the form asks for.
    this._fields = built.fields;
  }

  get widget() {
    return this._widget;
  }

  // What gets the focus when the form opens, the first thing the user has to
  // answer, not the label above it.
  get input() {
    return this._fields.length ? this._fields[0].input : null;
  }

  // Whether the form has something to give, the model's `checks` included:
  // words that fail their check are not an answer.
  get answered() {
    return this._fields.every((field) => field.answered());
  }
}

export class QuestionDialog {
  // The modal form, the template the model drew, one builder; the promise
  // always resolves, the app asks and the shell holds the strip.
  static ask(window, template, origin) {
    const service = window.application ? window.application.service : null;
    // Who asked, in the one line the form shows and the shell announces, an
    // endpoint call is the assistant as someone else's hands.
    const who = ToolOrigin.text(origin);
    // Hosted, the shell owns the screen, this process cannot raise a Wayland
    // window, so an ask with the window away never pulls it out of the panel.
    const place = QuestionForm.placement({
      service,
      visible: window.get_visible(),
    });
    if (place.present) {
      console.info(
        LOG_PREFIX,
        "user_ask: no shell on the bus, presenting the window",
      );
      window.present();
    }

    return new Promise((resolve) => {
      // One answer per form: the buttons destroy the window, whose unmap handler
      // below would otherwise settle the same question twice.
      let answered = false;
      // Every form has a deadline: a question standing with nobody in front of it
      // holds its whole turn, and a scheduled round has nobody at the machine.
      const deadline = new Utils.Timer(0);
      const settle = (text) => {
        if (answered) {
          return;
        }
        answered = true;
        deadline.cancel();
        if (service) {
          service.in_use = false;
        }
        resolve(text);
      };

      // `in_use` is announced only once the widgets exist, a form that throws
      // on the way in would leave a strip that never hides.
      let dialog;
      let page;
      // Out here like the size below: the journal line after the try reads it,
      // and a `const` inside that try is dead there.
      let press = false;
      // The size the form asked for, kept for the journal line below.
      let room = null;
      try {
        // One template, one gate, one builder, a form that cannot be drawn
        // throws as a failed call.
        const problems = template
          .problems({ inputs: true })
          .concat(AskSurface.templateProblems(template));
        if (problems.length) {
          throw new Error(problems.join("; "));
        }
        // **Press or OK**: a press form's controls commit themselves, so it has
        // no OK.
        press = AskSurface.templateAnswersOnPress(template);

        // The permission confirmation's shape, the same interruption: heading,
        // who asks, the form, answers as buttons; Escape arrives as "cancel".
        dialog = new Adw.MessageDialog({
          // Blocking is what a prompt of an on-screen window does; hosted and
          // hidden it is its own top-level, a hidden window's transient never maps.
          transient_for: place.block ? window : null,
          modal: place.block,
          heading: I18n._(QuestionForm.HEADING),
          body: who,
        });

        dialog.add_response("cancel", I18n._("Cancel"));
        dialog.set_close_response("cancel");
        if (!press) {
          dialog.add_response("ok", I18n._("OK"));
          dialog.set_response_appearance(
            "ok",
            Adw.ResponseAppearance.SUGGESTED,
          );
          dialog.set_default_response("ok");
        }

        // OK unlocks only once every field has an answer, a press form has no
        // OK to wait on its rules.
        const updateOk = () => {
          if (press) {
            return;
          }
          dialog.set_response_enabled("ok", page !== null && page.answered);
        };

        // The act the user pressed, the event its Button named and what it
        // carried; null for a press that carries a value instead.
        let pressed = null;

        const answer = (accepted) => {
          // The form's own `/answers` branch, and the pressed act beside it.
          const text = AskSurface.answers(template, pressed);
          dialog.destroy();
          if (!accepted || !text) {
            console.log(
              LOG_PREFIX,
              "user_ask: no answer, the form was not answered",
            );
            settle("The user did not answer.");
          } else {
            // The exact words handed to the model, logged where a flagless run prints
            // them; the endings told apart after the asked line.
            console.log(LOG_PREFIX, `user_ask: answered, ${text}`);
            settle(text);
          }
        };

        // The host's half of a press: the only way a `Button` is drawn, the
        // read half and a form keeping OK draw none (`a2ui/view.js`).
        const commit = (action) => {
          pressed = action || null;
          answer(true);
        };

        // Enter answers when the form is complete, else takes the user back to
        // the first field still waiting.
        const activate = () => {
          if (press) {
            return;
          }
          if (page && page.answered) {
            dialog.response("ok");
            return;
          }
          page?.input?.grab_focus();
        };
        // **No `wrapChars`**: the measured width breaks the lines. `commit` goes
        // only to a press form, radios must not end the turn on the first click.
        const options = {
          inputs: true,
          activate,
          onChange: updateOk,
          commit: press ? commit : null,
        };
        page = new QuestionPage(template, options);
        // The form scrolls, the dialog does not, a control scrolled out of view
        // is a question the user cannot finish; the ceiling matches `fit`.
        const scroll = new Gtk.ScrolledWindow({
          hscrollbar_policy: Gtk.PolicyType.NEVER,
          vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
          propagate_natural_height: true,
          max_content_height: QuestionForm.PROMPT_MAX_HEIGHT,
        });
        scroll.set_child(page.widget);
        // **`set_extra_child`**, not `set_child`, the latter swaps the dialog's
        // template out and kills the app at C level, uncatchable.
        dialog.set_extra_child(scroll);
        // And the state is read once the widgets exist: any field still waiting
        // greys OK out until the user gives one.
        updateOk();
        // The form's room, measured and set as **minimums**, the only size
        // libadwaita's measure cannot clamp away (`QuestionForm.fit`).
        room = QuestionForm.fit(window, scroll);
        dialog.width_request = room.width;
        scroll.height_request = room.height;

        // No "close-request" handler, as at the gate: libadwaita runs
        // gtk_window_close before emitting `response`.
        dialog.connect("response", (self, response) =>
          answer(response === "ok"),
        );
      } catch (e) {
        console.error(
          LOG_PREFIX,
          `user_ask: the form could not be built: ${e.message}`,
        );
        settle(`Error: the question form could not be built, ${e.message}`);
        return;
      }

      if (service) {
        // Announced only now that the form is on its way, cleared by `settle`,
        // the gate's contract; the form travels as its own first line.
        service.question(
          "user_ask",
          I18n._(QuestionForm.HEADING),
          QuestionForm.summary(
            AskSurface.headline(
              template,
              I18n._(QuestionForm.HEADING),
            ),
            who,
          ),
        );
      }

      // A form taken away must not leave the turn waiting: deferred one loop turn
      // like the gate's, so a real answer has resolved it by then.
      dialog.connect("unmap", () => {
        Utils.Timer.run(0, () => {
          if (answered) {
            return;
          }
          // A warning, not INFO: a flagless run usually shows this, and the line
          // says whether the chat window is still on screen.
          console.warn(
            LOG_PREFIX,
            `user_ask: the form went away unanswered, the chat window is ` +
              `${window.get_visible() ? "on" : "off"} screen`,
          );
          settle("The user did not answer.");
        });
      });

      // Every form has a deadline; its answer is the word `timeout`, a fact
      // distinct from "declined", and no round hangs.
      const minutes = QuestionForm.timeoutMinutes(window.config);
      deadline.run(
        () => {
          if (answered) {
            return;
          }
          console.warn(
            LOG_PREFIX,
            `user_ask: no answer within ${minutes} minute(s), timeout`,
          );
          settle(
            `timeout, the user did not answer within ${minutes} minute(s).`,
          );
          if (dialog.get_visible()) {
            dialog.destroy();
          }
        },
        minutes * 60 * 1000,
      );

      // A message, not INFO: "the popup disappears/is too small" is answered by
      // whether it came up, where it stood and what size it asked.
      console.log(
        LOG_PREFIX,
        `user_ask: a form the model drew, answers ${
          press ? "on press" : "with OK"
        }, ${
          place.block ? "over the chat window" : "its own window"
        }, form ${room.width}x${room.height}`,
      );
      dialog.present();
      page?.input?.grab_focus();
    });
  }
}
