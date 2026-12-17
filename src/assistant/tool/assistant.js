/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The `assistant` service, the assistant controlling itself: window, chats,
// user_ask, `visual_add`. No quit/toggle: those are the user's from the panel menu.

import { A2Catalog } from "../a2ui/catalog.js";
import { I18n } from "../i18n.js";
import { ChatPrompt, SUMMARY_SYSTEM_PROMPT } from "../chat/prompt.js";
import { SurfaceForm } from "./surface/form.js";
import { AskSurface } from "./askSurface.js";
import { LocalService } from "./base.js";
import { QuestionDialog, QUESTION_PARAMETERS } from "./question.js";
import { NO_ARGS } from "./schema.js";

const LOG_PREFIX = "dot-tools-assistant:";

const CHAT_INDEX = {
  type: "object",
  properties: {
    index: { type: "integer", description: "Chat index from chat_list" },
  },
  required: ["index"],
};

export class Assistant extends LocalService {
  static TITLE = "Assistant tools";

  // [{name, description, parameters, handler}], the shape the tool table
  // consumes; a ported tool family returns exactly the same thing.
  definitions() {
    const window = this._window;
    return [
      {
        name: "assistant_show",
        description:
          "Show or hide Dot's chat window (hiding keeps it running).",
        parameters: {
          type: "object",
          properties: {
            visible: {
              type: "boolean",
              description: "Defaults to true; false hides the window",
            },
          },
        },
        handler: (args) => {
          const visible =
            args.visible === undefined ? true : Boolean(args.visible);
          if (visible) {
            window.present();
          } else {
            window.hide();
          }
          if (window.application.service) {
            window.application.service.display = visible;
          }
          return "ok";
        },
      },
      {
        name: "chat_list",
        description:
          "List Dot's chats: index, title and which one is active. " +
          "A row with a `scheduled` id is a scheduled question's journal, " +
          "the clock writes it, and its pane has no field to type into.",
        parameters: NO_ARGS,
        handler: () => JSON.stringify(window.chatList(), null, 2),
      },
      {
        name: "chat_read",
        description:
          "Read a chat's conversation as text: the user's and the assistant's " +
          "turns. The chat at the index from chat_list, the current chat when " +
          "omitted; the last `count` turns when given.",
        parameters: {
          type: "object",
          properties: {
            index: {
              type: "integer",
              description:
                "Chat index from chat_list, the current chat when omitted",
            },
            count: {
              type: "integer",
              description: "Read the last N turns, all of them when omitted",
            },
          },
        },
        handler: (args) => {
          let chat = this.chat();
          if (args.index !== undefined) {
            chat = window.chatAt(Number(args.index));
            if (!chat) {
              return (
                `Error: no chat at index ${args.index}, chat_list answers ` +
                "the indexes there are"
              );
            }
          }
          if (!chat) {
            return this.noChat(LOG_PREFIX, "chat_read", "read");
          }
          const text = ChatPrompt.transcript(
            chat.messages,
            Number(args.count) > 0 ? Number(args.count) : 0,
          );
          if (!text) {
            console.warn(LOG_PREFIX, "chat_read: no messages to read");
            return "Error: chat_read found no messages to read in that chat.";
          }
          const title = (chat.title || "").trim();
          return title ? `${title}:\n${text}` : text;
        },
      },
      {
        name: "chat_summary",
        description:
          "Summarize Dot's current chat: one standalone pass over the whole " +
          "conversation by the chat's own model — no tools, no context beyond " +
          "the transcript. The summary is the call's answer.",
        parameters: NO_ARGS,
        handler: async () => {
          const chat = this.chat();
          if (!chat) {
            return this.noChat(LOG_PREFIX, "chat_summary", "summarize");
          }
          const text = ChatPrompt.transcript(chat.messages);
          if (!text) {
            console.warn(LOG_PREFIX, "chat_summary: refused, no messages");
            return "Error: chat_summary has no conversation to summarize yet.";
          }
          try {
            const summary = await chat.llm.complete(
              [
                { role: "system", content: SUMMARY_SYSTEM_PROMPT },
                { role: "user", content: text },
              ],
              chat.model,
            );
            const answer = (summary || "").trim();
            if (!answer) {
              return "Error: the summary pass answered nothing.";
            }
            return answer;
          } catch (e) {
            console.warn(LOG_PREFIX, "chat_summary error:", e.message);
            return `Error: chat_summary could not summarize: ${e.message}`;
          }
        },
      },
      {
        name: "chat_new",
        description: "Start a fresh chat in Dot.",
        parameters: NO_ARGS,
        handler: () => {
          window.newChat();
          return "ok";
        },
      },
      {
        name: "chat_split",
        description:
          "Fork the current chat into a new chat with the same conversation " +
          "history.",
        parameters: NO_ARGS,
        handler: () => {
          window.splitChat();
          return "ok";
        },
      },
      {
        name: "chat_switch",
        description:
          "Switch to Dot's chat at the given index (from chat_list).",
        parameters: CHAT_INDEX,
        handler: (args) => {
          // The same index space `chat_list` answers from, conversations
          // first, then the journals.
          if (!window.switchChatIndex(Number(args.index))) {
            return (
              `Error: no chat at index ${args.index}, chat_list answers ` +
              "the indexes there are"
            );
          }
          return "ok";
        },
      },
      {
        name: "chat_rename",
        description: "Rename Dot's current chat.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "The chat's new title" },
          },
          required: ["title"],
        },
        handler: (args) => {
          const chat = this.chat();
          if (!chat) {
            return this.noChat(LOG_PREFIX, "chat_rename", "rename");
          }
          const title = ChatPrompt.cleanTitle(
            typeof args.title === "string" ? args.title : "",
          );
          if (!title) {
            console.warn(LOG_PREFIX, "chat_rename: refused, no title");
            return "Error: chat_rename needs a title, a name for the chat.";
          }
          chat.setChatTitle(title);
          return "ok";
        },
      },
      {
        name: "chat_delete",
        description:
          "Delete Dot's current chat, the conversation is lost.",
        ask: [
          I18n._("Delete this chat?"),
          I18n._("The conversation is removed with it."),
        ],
        parameters: NO_ARGS,
        handler: () => {
          window.closeChat();
          return "ok";
        },
      },
      {
        name: "user_ask",
        direct: true,
        description:
          "Ask the user something only they can supply, and return the " +
          "answers. The form is drawn as A2UI in `a2ui`; an unanswered form " +
          "is taken away after a while and answers `timeout`.",
        parameters: QUESTION_PARAMETERS,
        handler: (args, origin) => {
          // One door: the model draws the form; the worked example is paid for
          // only on a failed call.
          const template = AskSurface.read(args);
          if (!template) {
            return (
              "Error: user_ask needs `a2ui`, the form as A2UI messages, an " +
              "array or one JSON string, starting with createSurface. Every " +
              'control binds its value under "/answers", and the answer comes ' +
              "back as {answers: {…}}; a Button press answers as " +
              '{action: "…", answers: {…}}. A worked form:\n' +
              AskSurface.example()
            );
          }
          const problems = template
            .problems({ inputs: true })
            .concat(AskSurface.templateProblems(template));
          if (problems.length) {
            console.warn(
              LOG_PREFIX,
              `user_ask: refused, ${problems.join("; ")}`,
            );
            return (
              `Error: the form cannot be drawn, ${problems.join("; ")}. ` +
              "What surfaces draw in a question, and what each part must " +
              `carry:\n${A2Catalog.describe({ inputs: true })}\n` +
              `And a worked form:\n${AskSurface.example()}`
            );
          }
          return QuestionDialog.ask(window, template, origin);
        },
      },
      {
        // Staged, not `direct` (unlike `surface_set`): a visual is an act the model
        // reaches for once it has drawn, and the vocabulary rides a refusal.
        name: "visual_add",
        description:
          "Add a visual to the chat as a message bubble, a frozen record of " +
          "what you drew, read in the stream beside the words. The components " +
          'must include one with id "root", where the tree starts. Describe ' +
          "it with `caption`, its alt text. It is read, not driven: surfaces " +
          `draw ${SurfaceForm.DRAWN}, and anything the user answers goes in ` +
          "user_ask. For a live surface that updates in place, use surface_set.",
        parameters: SurfaceForm.visualParameters(),
        handler: (args) => {
          const surface = SurfaceForm.read(args);
          if (!surface) {
            return SurfaceForm.missing("visual_add");
          }
          const refusal = SurfaceForm.refusal(surface, "visual_add");
          if (refusal) {
            return refusal;
          }
          // A visual is a record: it carries the model's description or it is not
          // recorded, a captionless surface is a dead bubble nothing can copy or speak.
          const caption =
            typeof args.caption === "string" ? args.caption.trim() : "";
          if (!caption) {
            console.warn(LOG_PREFIX, "visual_add: refused, no caption");
            return (
              "Error: visual_add needs a caption, a one-line description of " +
              "what you drew, so the visual is a record the chat can carry."
            );
          }
          const chat = this.chat();
          if (!chat) {
            return this.noChat(LOG_PREFIX, "visual_add", "record");
          }
          chat.addVisual(surface, caption);
          return SurfaceForm.recorded(surface);
        },
      },
    ];
  }
}
