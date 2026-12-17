/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The scheduled questions: the row vocabulary (`ambient-tasks`) and the clock that asks
// it, the clock owns no chat and decides only **when** to ask.

import * as Utils from "../../extension/utils.js";
import { AMBIENT_INTERVAL_MIN } from "../../interface.js";
import { I18n } from "../i18n.js";

const LOG_PREFIX = "dot-ambient:";

// A round nobody asked for costs the user's tokens, so a broken row cannot spin:
// a backoff after failure, and at most this many rounds a day per task (§10).
const ERROR_BACKOFF_MS = 30 * 60 * 1000;
const MAX_ROUNDS_PER_DAY = 48;

// Rounds a journal keeps before older ones drop (§8), the schema's `ambient-keep`
// default is the same number; this is what a missing or broken value reads as.
const DEFAULT_KEEP_ROUNDS = 5;

// What a scheduled journal's table never holds: absent, not `deny`, which would still show the act.
// The surface family is let out for now: the clock's round may draw in the journal's band.
export const SCHEDULED_BLOCKED = [
  "workspace",
  "assistant::assistant_show",
  "assistant::chat_new",
  "assistant::chat_split",
  "assistant::chat_switch",
  "assistant::chat_rename",
  "assistant::chat_delete",
];

export class AmbientTask {
  // The rows of one `ambient` section, in the preferences' order, a row that cannot
  // be asked about is dropped with its reason in the journal, never silently.
  static parse(ambient) {
    if (!ambient || ambient.enabled !== true) {
      return [];
    }
    let rows;
    try {
      rows = JSON.parse(ambient.tasks || "[]");
    } catch (e) {
      console.warn(LOG_PREFIX, `ambient-tasks is not JSON: ${e.message}`);
      return [];
    }
    if (!Array.isArray(rows)) {
      console.warn(LOG_PREFIX, "ambient-tasks is not an array of rows");
      return [];
    }
    const tasks = [];
    for (const row of rows) {
      const id = row && row.id ? String(row.id) : "";
      const question = row && row.question ? String(row.question).trim() : "";
      if (!id || !question) {
        console.warn(
          LOG_PREFIX,
          `a scheduled question row carries no id or no question, skipped`,
        );
        continue;
      }
      const minutes = Math.round(Number(row.interval) || 0);
      if (minutes < AMBIENT_INTERVAL_MIN) {
        console.warn(
          LOG_PREFIX,
          `'${id}' asks every ${minutes} minute(s), below the ` +
            `${AMBIENT_INTERVAL_MIN}-minute floor, skipped`,
        );
        continue;
      }
      tasks.push({
        id: id,
        title: row.title ? String(row.title) : I18n._("Scheduled"),
        question: question,
        interval: minutes * 60 * 1000,
        // A model row of its own, else the configured default.
        model: row.model ? String(row.model) : "",
        // `notify` is the round's own ceiling on rung 2 (§4): with `transcript`
        // the chat holds the answer and nothing is raised in the tray.
        notify: row.notify === "transcript" ? "transcript" : "notify",
      });
    }
    return tasks;
  }

  // The ids the preferences list, readable or not, the chat half tells a dropped row
  // apart from a deleted one: paused keeps its journal, gone loses it (§8, §10).
  static listedIds(ambient) {
    let rows;
    try {
      rows = JSON.parse((ambient && ambient.tasks) || "[]");
    } catch (e) {
      return [];
    }
    if (!Array.isArray(rows)) {
      return [];
    }
    return rows
      .map((row) => (row && row.id ? String(row.id) : ""))
      .filter((id) => id !== "");
  }

  // Whether `now` falls inside the quiet span, hours of the local day, start wrapped
  // over midnight when later (22→7 is the night); a malformed row is no span at all.
  static quiet(ambient, now = new Date()) {
    const span = (ambient && ambient.quiet) || {};
    const from = Number(span.start);
    const to = Number(span.end);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      return false;
    }
    if (from === to) {
      return false;
    }
    const hour = now.getHours() + now.getMinutes() / 60;
    return from < to ? hour >= from && hour < to : hour >= from || hour < to;
  }

  // The journal's retention: how many rounds stand, older ones dropped from chat and
  // folder (§8). Absent or unreadable is the shipped five.
  static keep(ambient) {
    const asked = Math.round(Number(ambient && ambient.keep));
    if (!Number.isFinite(asked) || asked < 1) {
      return DEFAULT_KEEP_ROUNDS;
    }
    return Math.min(asked, MAX_ROUNDS_PER_DAY);
  }
}

export class AmbientTimer {
  // Every gate is **asked at the tick**, never guessed at configure time, the idle
  // verdict is not a gate, the window on screen is; the next run arms from a round's end (§3, §5).
  constructor({ tasks, enabled, streamActive, onScreen, quiet, onFire }) {
    this._tasks = tasks || [];
    this._enabled = enabled === true;
    this._streamActive = streamActive || (() => false);
    this._onScreen = onScreen || (() => false);
    this._quiet = quiet || (() => false);
    this._onFire = onFire || (() => {});
    this._timers = new Map();
    // Rounds this day, per task, keyed by the date they belong to so a new day
    // starts the count over without a timer of its own.
    this._day = "";
    this._count = new Map();
  }

  // What the clock asks, once configured: the tasks whose rows read. Empty turns every
  // clock off, an unswitched family never runs and discards.
  configure({ tasks = [], enabled = false } = {}) {
    this._tasks = tasks;
    this._enabled = enabled === true;
    for (const timer of this._timers.values()) {
      timer.cancel();
    }
    this._timers.clear();
    this._count.clear();
    if (!this._enabled || !this._tasks.length) {
      console.info(LOG_PREFIX, "scheduled questions: off");
      return;
    }
    for (const task of this._tasks) {
      this._arm(task, task.interval);
    }
    console.info(
      LOG_PREFIX,
      `scheduled questions: ${this._tasks.length} row(s), first ask in ` +
        `${Math.round(this._tasks[0].interval / 60000)} minute(s)`,
    );
  }

  // Teardown: a source left behind outlives the objects its callback reads.
  stop() {
    for (const timer of this._timers.values()) {
      timer.cancel();
    }
    this._timers.clear();
  }

  // A cadence picked from the journal's slot: the task's own timer re-arms at the new interval.
  setInterval(taskId, minutes) {
    const id = String(taskId);
    const task = this._tasks.find((item) => item.id === id);
    if (!task) {
      console.warn(
        LOG_PREFIX,
        `scheduled question '${id}' is not on the clock`,
      );
      return false;
    }
    task.interval = Math.max(1, Math.round(Number(minutes))) * 60 * 1000;
    const timer = this._timers.get(id);
    if (timer) {
      timer.cancel();
    }
    this._arm(task, task.interval);
    console.info(
      LOG_PREFIX,
      `scheduled question '${id}': every ${Math.round(Number(minutes))} minute(s)`,
    );
    return true;
  }

  _arm(task, delay) {
    const timer = this._timers.get(task.id) || new Utils.Timer(0);
    this._timers.set(task.id, timer);
    timer.run(() => this._tick(task), Math.max(1000, delay));
  }

  async _tick(task) {
    const skip = this._skipReason(task);
    if (skip) {
      // A WARN, not DEBUG: "why did nothing happen" is asked with no log flags
      //.
      console.warn(
        LOG_PREFIX,
        `scheduled question '${task.id}' skipped, ${skip}`,
      );
      this._arm(task, task.interval);
      return;
    }
    this._bump(task.id);
    console.info(LOG_PREFIX, `scheduled question '${task.id}' asking`);
    try {
      await this._onFire(task);
      this._arm(task, task.interval);
    } catch (e) {
      console.error(
        LOG_PREFIX,
        `scheduled question '${task.id}' failed: ${e.message}`,
      );
      this._arm(task, ERROR_BACKOFF_MS);
    }
  }

  // The cheap gates, in rising cost. Offline is not one of them, the network reads
  // are inside the round and answer with their own error.
  _skipReason(task) {
    if (!this._enabled) {
      return "the family is off";
    }
    if (this._quiet()) {
      return "quiet hours";
    }
    if (this._streamActive()) {
      return "a turn is in flight";
    }
    if (this._onScreen()) {
      return "a chat is on screen";
    }
    const day = new Date().toDateString();
    if (day !== this._day) {
      this._day = day;
      this._count.clear();
    }
    if ((this._count.get(task.id) || 0) >= MAX_ROUNDS_PER_DAY) {
      return `its ${MAX_ROUNDS_PER_DAY} rounds for today are used`;
    }
    return "";
  }

  _bump(id) {
    const day = new Date().toDateString();
    if (day !== this._day) {
      this._day = day;
      this._count.clear();
    }
    this._count.set(id, (this._count.get(id) || 0) + 1);
  }
}
