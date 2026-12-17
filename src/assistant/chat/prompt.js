/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat's wire vocabulary, all pure: no session, no widgets, a probe reads the rules.

import { ASSISTANT_NAME } from "../../interface.js";

// The standalone calls' own words, naming and summarizing; a chat's instructions
// are the extension's `system-prompt` setting, whose default lives in the schema.
export const TITLE_SYSTEM_PROMPT =
  "You name a chat conversation. From the user's first message, produce a " +
  "short title of 2-6 words that captures the topic. Reply with the title " +
  "only, no quotes, no punctuation, no extra words.";

export const SUMMARY_SYSTEM_PROMPT =
  "You summarize a chat conversation. From the transcript of the whole " +
  "conversation, write a concise summary of what was discussed, asked and " +
  "decided. Reply with the summary only, no preamble.";

export class ChatPrompt {
  // Who the assistant is is not a preference: the start of every chat's instructions,
  // built from `ASSISTANT_NAME`, the name the desktop already knows.
  static IDENTITY = `You are ${ASSISTANT_NAME}, a personal assistant in a GNOME shell extension`;

  // The identity line, then the extension's `system-prompt`, what the preferences
  // hold is everything after the identity; an empty field leaves the identity alone.
  static systemPrompt(config = {}) {
    const rest = (config.system_prompt || "").trim();
    // An install that edited this key keeps its stored sentence, a default change
    // does not rewrite a stored value, and a stored identity is not said twice.
    if (rest.startsWith(ChatPrompt.IDENTITY)) {
      return rest;
    }
    return rest ? `${ChatPrompt.IDENTITY}. ${rest}` : ChatPrompt.IDENTITY;
  }

  // The scheduled line: nobody is typing, a form has a deadline, and earlier sentences
  // are not evidence, what stops a journal agreeing with itself.
  static scheduledSystemPrompt(base = "") {
    const rules =
      "This chat is the journal of a scheduled question: the timer asks it, and " +
      "the user cannot type into it. So an unanswered `user_ask` is answered " +
      "`timeout`, ask only what you cannot decide alone, and put the rest in " +
      "your answer. Say something with your answer (nothing), a desktop " +
      "notification, or a question; never speak out loud unless the round asks " +
      "to. Re-read the data fresh every round: what you wrote in an earlier " +
      "round says what you already **said**, it is not a fact you may reuse.";
    return base ? `${base}\n\n${rules}` : rules;
  }

  // A tool's answer as data: JSON when it parses to an object or array, the
  // shape a surface's bindings read, else the string itself.
  static decode(text) {
    if (typeof text !== "string") {
      return text;
    }
    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return JSON.parse(trimmed);
      } catch (e) {
        return text;
      }
    }
    return text;
  }

  // The backend rejects unparseable tool call arguments with a 500, so history
  // entries echo valid JSON only.
  static validArguments(args) {
    if (args && args.trim()) {
      try {
        JSON.parse(args);
        return args;
      } catch (e) {
        return "{}";
      }
    }
    return "{}";
  }

  // A capture's message parts: text first, then pictures as data URLs, the
  // shape every backend reads and an MCP client gets from the /mcp endpoint.
  static contentParts(text, images) {
    const parts = [];
    if (text) {
      parts.push({ type: "text", text: text });
    }
    for (const image of images || []) {
      parts.push({
        type: "image_url",
        image_url: { url: `data:${image.mime};base64,${image.data}` },
      });
    }
    return parts;
  }

  // The chat as text for a standalone pass — naming, summarizing, `chat_read`:
  // what was said, the user's and the assistant's turns, the plumbing left out.
  static transcript(messages, last = 0) {
    const lines = [];
    for (const message of messages || []) {
      if (message.role !== "user" && message.role !== "assistant") {
        continue;
      }
      if (message.kind === "reasoning" || message.kind === "action") {
        continue;
      }
      let text = (message.content || "").trim();
      if (message.images && message.images.length) {
        text += text ? " [image]" : "[image]";
      }
      if (text) {
        lines.push(`${message.role}: ${text}`);
      }
    }
    return (last > 0 ? lines.slice(-last) : lines).join("\n");
  }

  // The model's answer as a title: its own words, first line, no quotes, no
  // sentence after the first stop, sixty characters at most.
  static cleanTitle(raw) {
    let title = (raw || "").trim().replace(/^["']|["']$/g, "");
    for (const line of title.split("\n")) {
      if (line.trim()) {
        title = line.trim();
        break;
      }
    }
    for (const stop of [".", "!", "?"]) {
      const index = title.indexOf(stop);
      if (index > 0) {
        title = title.slice(0, index);
      }
    }
    return title.trim().slice(0, 60);
  }
}
