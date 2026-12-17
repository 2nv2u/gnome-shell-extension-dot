/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================== */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { PrefsRows } from "./rows.js";
import { PrefsPage } from "./base.js";

const LOG_PREFIX = "dot-prefs:";

// The system prompt field in lines, not pixels: the floor keeps a field taller
// than its own text, the cap below the window's height so it cannot push the page away.
const PROMPT_FIELD_LINES = 12;
const PROMPT_FIELD_MIN_LINES = 5;
const PROMPT_LINE_HEIGHT = 24;
// The text view's top/bottom margins: part of the field's height, not text.
const PROMPT_FIELD_PADDING = 16;
const PROMPT_FIELD_MAX_HEIGHT =
  PROMPT_FIELD_LINES * PROMPT_LINE_HEIGHT + PROMPT_FIELD_PADDING;
const PROMPT_FIELD_MIN_HEIGHT =
  PROMPT_FIELD_MIN_LINES * PROMPT_LINE_HEIGHT + PROMPT_FIELD_PADDING;

// The scheduled row's identity when there is no row to edit: the id of a row
// that exists is never replaced, a new id opens a new journal (manager.js).
const SCHEDULED_TASK_ID = "about-to-miss";
// Only the fallback for a page with no schema default to read:
// the shipped cadence is that default's ten minutes; the journal's own slot edits it, not this page.
const SCHEDULED_INTERVAL_DEFAULT = 10;

// The system prompt, the scheduled prompt and the menu prompts on one page: all
// three are text the assistant is handed, in the order they shape things.
export class PromptsPage extends PrefsPage {
  build() {
    const page = this._page("Prompts", "document-edit-symbolic");

    // A text view, not a row: it is a paragraph. It reaches gsettings only on
    // Apply, every settings change restarts the extension.
    const systemPromptGroup = new Adw.PreferencesGroup({
      title: this._i18n._("System prompt"),
      description: this._i18n._(
        "The instructions every chat starts with. The line that says it is Dot " +
          "is built in, so clearing this leaves just that line",
      ),
    });
    page.add(systemPromptGroup);

    const systemPromptField = this._promptField(
      PROMPT_FIELD_MIN_HEIGHT,
      PROMPT_FIELD_MAX_HEIGHT,
    );
    // Kept for the reset: a reset writes the key without Apply, refill the
    // buffer or the page keeps showing a prompt that is no longer stored.
    this._systemPromptView = systemPromptField.view;
    systemPromptField.view.buffer.set_text(
      this.settings.get_string("system-prompt"),
      -1,
    );
    systemPromptGroup.add(systemPromptField.scroll);
    systemPromptGroup.set_header_suffix(
      this._applyButton(this._i18n._("Save this prompt"), () => {
        this.settings.set_string(
          "system-prompt",
          this._fieldText(systemPromptField.view),
        );
      }),
    );

    // The scheduled prompt next: like the system prompt it is a paragraph the
    // assistant is handed, and it is written in a field of the same size.
    this._addScheduledGroup(page);

    // The menu prompts last: they start one chat from a menu rather than shape
    // every answer, plus the switches for where they appear.
    const promptGroup = new Adw.PreferencesGroup({
      title: this._i18n._("Menu prompts"),
      description: this._i18n._(
        "You can change the default prompts added to the clipboard and selected text",
      ),
    });
    page.add(promptGroup);

    PrefsRows.addSwitch(
      this._i18n._("Window menu"),
      this._i18n._("Show Dot's prompts in the window context menus"),
      promptGroup,
      "window-menu",
      this.settings,
    );

    PrefsRows.addSwitch(
      this._i18n._("Popup Dot"),
      this._i18n._(
        "Show Dot on prompt; off leaves it closed while the answer is read out",
      ),
      promptGroup,
      "assistant-popup",
      this.settings,
    );

    PrefsRows.addEntry(
      this._i18n._("Explanation prompt"),
      this._i18n._(
        "Explanation prompt used to prefix the applicable menu item",
      ),
      promptGroup,
      "explain-prompt",
      this.settings,
    );

    PrefsRows.addEntry(
      this._i18n._("Summarization prompt"),
      this._i18n._(
        "Summarization prompt used to prefix the applicable menu item",
      ),
      promptGroup,
      "summarize-prompt",
      this.settings,
    );

    PrefsRows.addEntry(
      this._i18n._("Translation prompt"),
      this._i18n._(
        "Translation prompt used to prefix the applicable menu item",
      ),
      promptGroup,
      "translate-prompt",
      this.settings,
    );
  }

  // A text view in an inset scroll, height from the line ladder above. A
  // `textview` draws no background, so the inset look is `_installStyles()`.
  _promptField(minHeight, maxHeight) {
    const view = new Gtk.TextView({
      wrap_mode: Gtk.WrapMode.WORD,
      top_margin: 8,
      bottom_margin: 8,
      left_margin: 8,
      right_margin: 8,
    });
    const scroll = new Gtk.ScrolledWindow({
      hexpand: true,
      vexpand: false,
      // Floor and cap only: `propagate_natural_height` means a short paragraph
      // still asks for its own height.
      propagate_natural_height: true,
      min_content_height: minHeight,
      max_content_height: maxHeight,
    });
    scroll.add_css_class("prompt-field");
    scroll.set_child(view);
    return { view, scroll };
  }

  // The Apply beside a paragraph field. Both fields here write one string that
  // the app reads whole, so the write is deliberately not live (see `build()`).
  _applyButton(tip, handler) {
    const button = new Gtk.Button({ label: this._i18n._("Apply") });
    button.add_css_class("suggested-action");
    button.set_valign(Gtk.Align.CENTER);
    button.set_tooltip_text(tip);
    button.connect("clicked", handler);
    return button;
  }

  _fieldText(view) {
    const buffer = view.buffer;
    return buffer.get_text(
      buffer.get_start_iter(),
      buffer.get_end_iter(),
      true,
    );
  }

  // The switch and its clock under one group, the sentence under another; off
  // takes the whole feature with it.
  _addScheduledGroup(page) {
    const masterGroup = new Adw.PreferencesGroup({
      title: this._i18n._("Scheduled prompt"),
      description: this._i18n._(
        "Asks a prompt of your own, on a clock, into a conversation pinned " +
          "to the bottom of the list",
      ),
    });
    page.add(masterGroup);

    PrefsRows.addSwitch(
      this._i18n._("Ask on a clock"),
      this._i18n._(
        "It runs unattended and spends your tokens; an unanswered question " +
          "or prompt expires at the timeout on the General page",
      ),
      masterGroup,
      "ambient-enabled",
      this.settings,
    );

    // Its own key: one decision about the log, not the sentence. Cadence is
    // not here, a field of the row the journal's own slot edits.
    const keepRow = this._spinRow(
      this._i18n._("Keep the last"),
      "ambient-keep",
      1,
      5,
    );
    keepRow.subtitle = this._i18n._(
      "Rounds of that conversation it keeps, older ones are dropped from it, " +
        "and this is also how far back it can tell you it already said something",
    );
    this.settings.bind(
      "ambient-enabled",
      keepRow,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
    masterGroup.add(keepRow);

    const group = new Adw.PreferencesGroup({
      title: this._i18n._("The prompt"),
    });
    page.add(group);
    // The whole group, not one row: the switch is the feature, and a prompt
    // nobody asks has nothing left on the page to configure.
    this.settings.bind(
      "ambient-enabled",
      group,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );

    // The field is the system prompt's size: both hold a paragraph the user
    // reads whole, and two heights on one page read as two kinds of thing.
    const field = this._promptField(
      PROMPT_FIELD_MIN_HEIGHT,
      PROMPT_FIELD_MAX_HEIGHT,
    );
    this._scheduledQuestionView = field.view;
    field.view.buffer.set_text(this._scheduledTask().question || "", -1);
    group.add(field.scroll);
    group.set_header_suffix(
      this._applyButton(this._i18n._("Save this prompt"), () => {
        this._patchScheduledTask({ question: this._fieldText(field.view) });
      }),
    );
  }

  // The row the page edits, out of the `ambient-tasks` JSON: the first row when
  // one is stored, the shipped one otherwise.
  _scheduledTask() {
    const [row] = this._readTasks(this.settings.get_string("ambient-tasks"));
    if (row && typeof row === "object") return row;
    return this._defaultScheduledTask();
  }

  // The shipped row comes from the schema's own default, written down once. Read
  // `get_default_value()`, older GLib has no `get_default_string()`.
  _defaultScheduledTask() {
    let text = "";
    try {
      const value = this.settings.get_default_value("ambient-tasks");
      if (value) text = value.deepUnpack();
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `no default for 'ambient-tasks', using the built-in question: ${e.message}`,
      );
    }
    const [row] = this._readTasks(text);
    if (row && typeof row === "object") return row;
    return {
      id: SCHEDULED_TASK_ID,
      question: "",
      interval: SCHEDULED_INTERVAL_DEFAULT,
    };
  }

  _readTasks(text) {
    try {
      const parsed = JSON.parse(text || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      // Hand-written JSON that does not parse reads as no question at all, the
      // same reading the app makes of it (chat/ambient.js).
      console.warn(
        LOG_PREFIX,
        `'ambient-tasks' is not a JSON array, the row cannot be read: ${e.message}`,
      );
      return [];
    }
  }

  // Patch the first row and write the whole list back, so the fields this page
  // does not offer, `title`, `model`, `notify`, survive an edit here.
  _patchScheduledTask(patch) {
    const tasks = this._readTasks(this.settings.get_string("ambient-tasks"));
    const row =
      tasks[0] && typeof tasks[0] === "object"
        ? tasks[0]
        : this._defaultScheduledTask();
    tasks[0] = { ...row, ...patch };
    this.settings.set_string("ambient-tasks", JSON.stringify(tasks));
  }

  // The two fields are Apply-only writes and the cadence is JSON rather than a
  // key, so the all-reset has to hand all of them back.
  rebuild() {
    if (this._systemPromptView) {
      const buffer = this._systemPromptView.buffer;
      buffer.set_text(this.settings.get_string("system-prompt"), -1);
    }
    if (this._scheduledQuestionView) {
      this._scheduledQuestionView.buffer.set_text(
        this._scheduledTask().question || "",
        -1,
      );
    }
  }
}
