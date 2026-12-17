/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The window's chat acts: new, switch, close, re-ask and delete behind the confirm, the
// journal's acts, the send with its staged file; the contract's acts stay the window's.

import Adw from "gi://Adw?version=1";
import * as Utils from "../../extension/utils.js";

import { ChatStore } from "../chat/store/store.js";
import { I18n } from "../i18n.js";
import { QuestionForm } from "../tool/question.js";

const LOG_PREFIX = "dot-window:";

export class WindowActs {
  // { window }
  constructor(window) {
    this._window = window;
  }

  // Chat acts: each re-arms the idle clock; the manager's own internals
  // (startChats, auto-advance) deliberately do not.
  newChat() {
    const window = this._window;
    window.activity();
    window._chats.newChat();
    // Opening a chat is the intent to type; the window signals miss a chat
    // opened from the sidebar, so the keyboard follows here.
    window._signals.focusComposer();
    // the new chat is empty, announceState() reads the landing page off the
    // chat rather than being told it.
    window.announceState();
  }

  // The sidebar's row: the chat object, so a journal sitting between two
  // conversations in the store cannot shift what a click means.
  switchChat(chat) {
    const window = this._window;
    window.activity();
    window._chats.switchChat(chat);
    // the keyboard follows the chat the user clicked into (see `newChat`).
    window._signals.focusComposer();
  }

  closeChat(chat = this._window.current) {
    const window = this._window;
    window.activity();
    const closed = window._chats.closeChat(chat);
    if (!closed) {
      // refused, streaming or no chat. The caller logs which; the window is
      // untouched, so it reports nothing.
      return false;
    }
    // the manager moved to the next chat, that one gets the keyboard too.
    window._signals.focusComposer();
    // …and the shell sizes the strip off what the window is now, derived off
    // the chat, never told.
    window.announceState();
    return true;
  }

  // Opens the scheduled journal; no keyboard half, its field is never drawn,
  // and `Composer.grabFocus` refuses while it is not.
  openScheduled() {
    const window = this._window;
    window.activity();
    const opened = window._chats.openScheduled();
    if (!opened) {
      console.warn(LOG_PREFIX, "no scheduled chat to open");
    }
    return opened;
  }

  // The confirm rides the asking protocol and the one placement verdict, the
  // announce holds the strip up, a vanish or the clock runs nothing.
  _confirm(heading, body, actLabel, act) {
    const window = this._window;
    const service = window.application.service;
    if (service) {
      service.question(actLabel, heading, body);
    }
    const place = QuestionForm.placement({
      service,
      visible: window.get_visible(),
    });
    const dialog = new Adw.MessageDialog({
      transient_for: place.block ? window : null,
      modal: place.block,
      heading: heading,
      body: body,
    });
    dialog.add_response("cancel", I18n._("Cancel"));
    dialog.add_response("act", actLabel);
    dialog.set_response_appearance("act", Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_default_response("cancel");
    dialog.set_close_response("cancel");
    const deadline = new Utils.Timer(0);
    let done = false;
    // The one way out, answer, clock, a gone dialog; `done` lets a real answer
    // win the beat it shares with the close, and `in_use` always comes down.
    const finish = (answer) => {
      if (done) {
        return false;
      }
      done = true;
      deadline.cancel();
      if (service) {
        service.in_use = false;
      }
      if (dialog.get_visible()) {
        dialog.close();
      }
      return answer;
    };
    dialog.connect("response", (_dialog, response) => {
      const answer = response === "act";
      if (finish(answer) && answer) {
        act();
      }
    });
    const abandon = () => {
      Utils.Timer.run(0, () => {
        finish(false);
      });
    };
    dialog.connect("destroy", abandon);
    dialog.connect("unmap", abandon);
    const minutes = QuestionForm.timeoutMinutes(window.config);
    deadline.run(
      () => {
        console.info(
          LOG_PREFIX,
          `${heading}, no answer within ${minutes} minute(s)`,
        );
        finish(false);
      },
      minutes * 60 * 1000,
    );
    dialog.present();
    return true;
  }

  // Re-ask: rewind to the question and ask it again. The newest question's answer is
  // the one the cut takes; the confirm that counts them.
  reaskFrom(message) {
    const window = this._window;
    const chat = window.current;
    if (!chat || chat.active || !message) {
      console.warn(
        LOG_PREFIX,
        "re-ask refused, no chat, or this chat is streaming",
      );
      return false;
    }
    const at = chat.segmentStart(message);
    if (at < 0) {
      console.warn(
        LOG_PREFIX,
        "re-ask refused, that question is not in this chat's history",
      );
      return false;
    }
    // What goes with the question is counted as the user sees it, the stream's
    // bubbles, not the history's records (ChatSession.drawnCount).
    const after = chat.drawnCount(chat.clearPoint(message) + 1);
    if (after > 0) {
      return this._confirm(
        I18n._("Re-ask this question?"),
        after === 1
          ? I18n._(
              "The question, its answer, and the {count} message after it are " +
                "erased, and the question is asked again. This cannot be undone.",
              "{count}",
              String(after),
            )
          : I18n._(
              "The question, its answer, and the {count} messages after it are " +
                "erased, and the question is asked again. This cannot be undone.",
              "{count}",
              String(after),
            ),
        I18n._("Re-ask"),
        () => this._runReask(chat, message),
      );
    }
    return this._runReask(chat, message);
  }

  // The cut and the ask, once the confirm has passed, playback attributed at or past
  // the question is stopped, the rebuild drops that answer and everything after it.
  _runReask(chat, message) {
    const window = this._window;
    const speaking = window._stream.speakingMessage;
    if (speaking && speaking.segment >= message.segment) {
      window.tts?.stopPlayback();
    }
    if (window._chats.reaskFrom(chat, message) < 0) {
      console.warn(LOG_PREFIX, "re-ask refused, the cut would not land");
      return false;
    }
    window.activity();
    window._signals.focusComposer();
    return true;
  }

  // Delete: the question and everything after it go, behind the confirm that counts what
  // is going; the chat may be left empty, a conversation the user asks into again.
  deleteFrom(message) {
    const window = this._window;
    const chat = window.current;
    if (!chat || chat.active || !message) {
      console.warn(
        LOG_PREFIX,
        "delete refused, no chat, or this chat is streaming",
      );
      return false;
    }
    const at = chat.segmentStart(message);
    if (at < 0) {
      console.warn(
        LOG_PREFIX,
        "delete refused, that question is not in this chat's history",
      );
      return false;
    }
    // The question itself is drawn too, so what is counted after it is one less
    // than the cut's whole (ChatSession.drawnCount).
    const after = Math.max(0, chat.drawnCount(at) - 1);
    return this._confirm(
      I18n._("Delete this question?"),
      after === 1
        ? I18n._(
            "The question and the {count} message after it are erased from " +
              "this conversation. This cannot be undone.",
            "{count}",
            String(after),
          )
        : I18n._(
            "The question and the {count} messages after it are erased from " +
              "this conversation. This cannot be undone.",
            "{count}",
            String(after),
          ),
      I18n._("Delete"),
      () => this._runDelete(chat, message),
    );
  }

  // The cut, once the confirm has passed, playback attributed at or past the
  // question is stopped; the chat may be left empty, one the user asks into again.
  _runDelete(chat, message) {
    const window = this._window;
    const speaking = window._stream.speakingMessage;
    if (speaking && speaking.segment >= message.segment) {
      window.tts?.stopPlayback();
    }
    if (window._chats.deleteFrom(chat, message) < 0) {
      console.warn(LOG_PREFIX, "delete refused, the cut would not land");
      return false;
    }
    window.activity();
    window._signals.focusComposer();
    return true;
  }

  // Clear the whole journal, the read-only slot's button, behind a confirm; the
  // clock's next ask writes into the same chat.
  clearScheduled() {
    const window = this._window;
    const chat = window.current;
    if (!chat || !chat.scheduled || chat.active) {
      console.warn(
        LOG_PREFIX,
        "clear refused, not a scheduled chat, or it is streaming",
      );
      return false;
    }
    return this._confirm(
      I18n._("Clear this journal?"),
      I18n._(
        "Every question and answer in the scheduled chat is erased. The " +
          "clock's next ask writes into it again. This cannot be undone.",
      ),
      I18n._("Clear"),
      () => {
        // The rebuild drops every bubble; what was playing belongs to what is gone.
        window.tts?.stopPlayback();
        if (window._chats.clearScheduled(chat) < 0) {
          console.warn(
            LOG_PREFIX,
            "clear refused, the journal is no longer clearable",
          );
          return false;
        }
        window.activity();
        return true;
      },
    );
  }

  // The journal slot's "Ask now": the clock's ask on demand, the very act the timer fires,
  // keeping the log; the question lives in the row, so an empty journal is fine.
  askNow() {
    const window = this._window;
    const chat = window.current;
    if (!chat || !chat.scheduled) {
      console.warn(
        LOG_PREFIX,
        "ask now refused, the chat in front is not a journal",
      );
      return false;
    }
    const task = window._chats.scheduledTasks.find(
      (one) => one.id === chat.scheduled,
    );
    if (!task) {
      console.warn(
        LOG_PREFIX,
        `ask now refused, no scheduled row '${chat.scheduled}'`,
      );
      return false;
    }
    return window._chats.postScheduled(task);
  }

  // The journal slot's cadence pick: the row, the clock and the report to the extension
  // that writes the stored copy all move together.
  setJournalInterval(minutes) {
    const window = this._window;
    const chat = window.current;
    if (!chat || !chat.scheduled) {
      console.warn(
        LOG_PREFIX,
        "cadence refused, the chat in front is not a journal",
      );
      return false;
    }
    if (!window._chats.setScheduledInterval(chat.scheduled, minutes)) {
      return false;
    }
    const service = window.application.service;
    if (service) {
      service.ambientInterval(chat.scheduled, minutes);
    }
    window._composer.setJournalInterval(minutes);
    return true;
  }

  // The journal slot reads the cadence off the row in front, re-read on
  // every refresh, because a config push may have moved it.
  syncJournalCadence() {
    const window = this._window;
    const chat = window.current;
    window._composer.setJournalInterval(
      chat && chat.scheduled
        ? window._chats.scheduledInterval(chat.scheduled)
        : 0,
    );
  }

  // The journal's clear disc carries the same fact as the mark: it exists only while the
  // journal in front has something to clear.
  syncJournalClear() {
    const window = this._window;
    const chat = window.current;
    window._composer.setJournalEmpty(
      Boolean(chat && chat.scheduled) && chat.isEmpty,
    );
  }

  // The send with its staged file: the pick belongs to the chat it was picked in, the copy
  // lands in that chat's workspace, the path takes the field's place.
  _submit() {
    const window = this._window;
    const staged = window.files.staged;
    const chat = window.current;
    if (staged) {
      if (!chat || staged.chatId !== chat.chatId) {
        // The chat moved since the pick: the file belongs to the old one, dropped.
        window.files.drop();
      } else {
        const path = window.files.copyToWorkspace(chat, staged.file);
        if (!path) {
          // The copy failed and the send is not: the file stays staged for a
          // retry, the journal says why.
          return;
        }
        window.files.drop();
        const text = window._composer.text();
        window._composer.setText(
          text.trim() ? `${text.trim()} ${path}` : path,
        );
      }
    }
    window._chats.send(window._composer.text());
  }

  // The workspace folder in the desktop's handler; the home-folder link opens
  // only when it points at *this* chat's workspace.
  openWorkspace(chat = this._window.current) {
    const window = this._window;
    if (!chat) {
      // the header's button is greyed here, so this is the row menu meeting a
      // window with no chats, says so rather than opening nothing in silence.
      console.warn(LOG_PREFIX, "no chat to open the workspace of");
      return false;
    }
    return ChatStore.openWorkspace(
      chat.chatId,
      window._workspaceLink.linkFor(chat.chatId),
    );
  }
}
