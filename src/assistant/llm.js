/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The app's one way in to a model: the `llm-models` rows, and the engine each row's
// requests travel on, one engine per (dialect, address, key).

import { LLMProvider } from "../prefs/model/catalog.js";
import { LLMModel } from "../interface.js";
import { ChatEngine, DEFAULT_API_BASE, DEFAULT_API_KEY } from "./llm/engine.js";
import { OpenAIEngine } from "./llm/openai.js";
// Parked: the llama.cpp row names the exact-count dialect, this import is its only way in.
// import { LlamaCppEngine } from "./llm/llamacpp.js";

const LOG_PREFIX = "dot-llm:";

// The dialects this app speaks, by the name a row gives its `engine`; unlisted
// rows travel the OpenAI shape.
const ENGINES = {
  openai: OpenAIEngine,
  // llamacpp: LlamaCppEngine,
};

export class LLMClient {
  // The configured client: the model list is the whole configuration, with no
  // enabled row there is nothing to ask, and the mock keeps the app usable.
  static create(config = {}) {
    const section = config.llm || {};
    const enabled = LLMModel.enabled(section.models);
    if (enabled.length === 0) {
      // The one case the mock answers in, worth saying, since the model button
      // hides with a single row and the placeholder names no model.
      console.info(LOG_PREFIX, "no model row enabled, the mock client answers");
      return new MockLLMClient(section);
    }
    console.info(
      LOG_PREFIX,
      `${enabled.length} model(s), a new chat starts on '${enabled[0].id}'`,
    );
    return new LLMClient(section);
  }

  constructor(section = {}) {
    // The extension's `llm-models` preference, the schema default is the only
    // built-in one; standalone runs put the same rows in config.json.
    this.models = LLMModel.parse(section.models);
    // The fallbacks for a row the preferences never filled in, not a setting of
    // their own, since the list carries one endpoint per model.
    this.apiBase = (section.api_base || DEFAULT_API_BASE).replace(/\/+$/, "");
    this.apiKey = section.api_key ?? DEFAULT_API_KEY;
    this.model = section.model || LLMModel.defaultId(this.models);
    this._engines = new Map();
  }

  // The dialect's own name, for the chat's log line; `mock` is the other answer,
  // and it is the mock client's own to give.
  get name() {
    return LLMClient.#dialect(LLMModel.byId(this.models, this.model));
  }

  // The wire a row asks for: its own `engine` field, then its provider preset's,
  // else the OpenAI shape.
  static #dialect(row) {
    const provider = LLMProvider.byId(row ? row.provider : "");
    return (row && row.engine) || (provider && provider.engine) || "openai";
  }

  // The engine for one model row, made once per (dialect, address, key), the row's
  // own address and key, so two endpoints never share what they have taught.
  _engine(model = "") {
    const row = LLMModel.byId(this.models, model || this.model);
    const dialect = LLMClient.#dialect(row);
    // The row's own address, else its provider preset's (a hosted service's preset
    // owns the URL), and only then this client's fallback (interface.js).
    const provider = LLMProvider.byId(row ? row.provider : "");
    const apiBase = (
      (row && row.apiBase) ||
      (provider && provider.apiBase) ||
      this.apiBase
    ).replace(/\/+$/, "");
    const apiKey = row ? row.apiKey : this.apiKey;
    // The row's reasoning level is part of what the engine is: two rows at one
    // endpoint can ask at different levels, and what one taught is not the
    // other's fact.
    const reasoning = row ? row.reasoning : "";
    const id = `${dialect}|${apiBase}|${apiKey}|${reasoning}`;
    let engine = this._engines.get(id);
    if (!engine) {
      // An unlisted dialect costs something real, llama.cpp's exact count among
      // them, so it is said once, loudly enough for the journal.
      if (!(dialect in ENGINES)) {
        console.warn(
          LOG_PREFIX,
          `no '${dialect}' dialect in this build, the '${
            row?.id || model || this.model
          }' row travels the OpenAI shape instead`,
        );
      }
      const Engine = ENGINES[dialect] || OpenAIEngine;
      engine = new Engine({
        model: model || this.model,
        apiBase: apiBase,
        apiKey: apiKey,
        reasoning: reasoning,
      });
      this._engines.set(id, engine);
    }
    return engine;
  }

  // The id a call is for, so an engine built for one row is never asked with an
  // empty model name and left guessing which of them it stands for.
  _id(model = "") {
    return model || this.model;
  }

  // Where a model is asked for, what the status popover shows.
  address(model = "") {
    return this._engine(model).apiBase;
  }

  // Streams one completion. `sink` sees content, reasoning and tool-call
  // deltas; returns when the stream is done or cancelled.
  async stream(messages, tools, sink, cancellable = null, model = "") {
    await this._engine(model).stream(
      messages,
      tools,
      sink,
      cancellable,
      this._id(model),
    );
  }

  // A small standalone call, the chat title preflight.
  async complete(messages, model = "") {
    return this._engine(model).complete(messages, this._id(model));
  }

  // The endpoint's own count of the next round, or null when nobody can give one
  //which dialect cannot, and what it costs, is its business.
  async countTokens(messages, tools, model = "") {
    return this._engine(model).countTokens(messages, tools, this._id(model));
  }
}

// No enabled model row reached this process: a dialect of its own that declines the
// wire, answers with a canned reply, counts nothing.
class MockLLMClient extends ChatEngine {
  constructor(section = {}) {
    const models = LLMModel.parse(section.models);
    super({ model: section.model || LLMModel.defaultId(models) });
    this.name = "mock";
    this.models = models;
  }

  _reply(messages) {
    let last = "";
    for (const message of messages || []) {
      if (message && message.role === "user") {
        // A tool's image rides on a user message of its own (chat.js); the mock
        // answers the words, so it takes the text parts and skips the picture.
        const text = ChatEngine.textContent(message);
        if (text) {
          last = text;
        }
      }
    }
    const text =
      "This is the mock LLM: no enabled model row reached the app. Add one on " +
      "the extension's Models preferences page, or in config.json, when the " +
      "app runs by itself.";
    return last ? `${text}\n(You said: ${last.slice(0, 200)})` : text;
  }

  async stream(messages, tools, sink, cancellable = null, model = "") {
    sink.onContent(this._reply(messages));
  }

  async complete(messages, model = "") {
    // Stand-in for the title preflight: the first line of what was asked.
    for (let i = (messages || []).length - 1; i >= 0; i -= 1) {
      const line = (
        ChatEngine.textContent(messages[i]).split("\n")[0] || ""
      ).trim();
      if (line) {
        return line.slice(0, 40);
      }
    }
    return "New chat";
  }
}
