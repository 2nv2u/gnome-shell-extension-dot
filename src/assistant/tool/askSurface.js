/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

// The ask form as one A2UI template, the model draws it, the dialog builds it;
// no second path to a widget.

import { A2Catalog } from "../a2ui/catalog.js";
import { A2Surface } from "../a2ui/surface.js";
import { A2Values } from "../a2ui/values.js";

export class AskSurface {
  // The data model's branch the answers sit under, every control binds under
  // it, however the model likes (`answers` reads it back).
  static ANSWERS = "answers";

  // A form the model drew itself, read the way `surface_set` reads its payload; null
  // when the argument is not A2UI at all, so the caller can answer in words.
  static read(args) {
    const asked = args ? args.a2ui : undefined;
    if (Array.isArray(asked)) {
      return A2Surface.fromMessages(asked);
    }
    return typeof asked === "string" ? A2Surface.fromText(asked) : null;
  }

  // Whether this form answers with one press, a `Button` (an act *is* an answer)
  // or one control with no rule of its own.
  static templateAnswersOnPress(surface) {
    const controls = surface.controls();
    if (controls.some((one) => one.component === "Button")) {
      return true;
    }
    return (
      controls.length === 1 &&
      !(controls[0].checks || []).length &&
      A2Catalog.answersOnPress(controls[0])
    );
  }

  // What a model-drawn form obeys beyond the catalog's checks: a `Button` is an
  // answer, and every control binds under `/answers`, the only branch read back.
  static templateProblems(surface) {
    const problems = [];
    let answered = 0;
    let acts = 0;
    for (const [id, row] of surface.components) {
      const name = (row || {}).component;
      if (name === "Button") {
        acts += 1;
        if (!surface.context(row)) {
          problems.push(
            `Button "${id}": its action names no event, a press answers as ` +
              '{action: "<event name>"}, so the answer has to say which act it was',
          );
        }
        continue;
      }
      if (!A2Catalog.INPUT.includes(name)) {
        continue;
      }
      answered += 1;
      const pointer = surface.pointer(row, "value");
      if (pointer === null) {
        problems.push(
          `${name} "${id}": its value is a literal, bind it to "/answers/…"`,
        );
      } else if (!AskSurface._underAnswers(pointer)) {
        problems.push(
          `${name} "${id}": writes "/${A2Values.normalize(pointer)}", outside ` +
            '"/answers", only that branch comes back',
        );
      }
    }
    if (!answered && !acts) {
      problems.push(
        "nothing to answer, the form needs a control that writes under " +
          '"/answers" or a Button whose press is the answer',
      );
    }
    return problems;
  }

  // `A2Values.ref` hands back a normalized pointer, no leading slash, so the
  // comparison is made on the branch's own word, not on a spelling.
  static _underAnswers(pointer) {
    const clean = A2Values.normalize(pointer);
    const branch = AskSurface.ANSWERS;
    return clean === branch || clean.startsWith(`${branch}/`);
  }

  // The answer: the `/answers` branch as the model wrote it, and beside it the
  // pressed act's `name`/`context`, an act is an answer even with nothing filled.
  static answers(surface, action = null) {
    const branch = A2Values.get(surface.model, `/${AskSurface.ANSWERS}`);
    const filled =
      branch !== null &&
      branch !== undefined &&
      branch !== "" &&
      !(
        typeof branch === "object" &&
        !Object.values(branch).some(
          (one) => one !== null && one !== undefined && one !== "",
        )
      );
    const name =
      typeof action === "string" ? action : (action || {}).name || "";
    const context =
      action && action.context && Object.keys(action.context).length
        ? action.context
        : null;
    const answer = {};
    if (name) {
      answer.action = name;
    }
    if (context) {
      answer.context = context;
    }
    if (filled) {
      answer.answers = branch;
    }
    return Object.keys(answer).length ? JSON.stringify(answer) : "";
  }

  // The first words of a model-drawn form, for the one line the extension gets
  // over the `question` signal: the form's own heading, not a placeholder.
  static headline(surface, fallback) {
    for (const row of surface.components.values()) {
      if ((row || {}).component === "Text") {
        const text = A2Values.text(surface.value(row, "text", ""));
        if (text) {
          return text;
        }
      }
    }
    return fallback;
  }

  // The form as the messages that draw it, paid for on the failed call that needs
  // it, never in advance: its text, a control bound under /answers, the answer read back.
  static example() {
    return JSON.stringify([
      {
        version: "1.0",
        createSurface: {
          surfaceId: "app",
          catalogId: A2Catalog.CATALOG_ID,
          components: [
            {
              id: "root",
              component: "Column",
              children: ["q0", "q0-field", "q1", "q1-field"],
            },
            {
              id: "q0",
              component: "Text",
              text: "Which browser?",
              variant: "h5",
            },
            {
              id: "q0-field",
              component: "ChoicePicker",
              label: "",
              value: { path: "/answers/0" },
              variant: "mutuallyExclusive",
              options: [
                { label: "Firefox", value: "Firefox" },
                { label: "Brave", value: "Brave" },
              ],
            },
            {
              id: "q1",
              component: "Text",
              text: "How many windows?",
              variant: "h5",
            },
            {
              id: "q1-field",
              component: "NumberField",
              label: "",
              value: { path: "/answers/1" },
              min: 1,
              max: 9,
            },
          ],
        },
      },
    ]);
  }
}
