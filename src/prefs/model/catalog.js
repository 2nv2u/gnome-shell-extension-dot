/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The providers and the hosted ones' current models, the add dialog's quick-fill:
// data for a starting point, not config — the user's rows are their own.

// Endpoint presets: a hosted service's preset **is** its address; `ownAddress`
// rows keep it editable. `engine` names the dialect, never a URL.
export const PROVIDER_CATALOG = [
  // The address is the OpenAI-compatible one Anthropic publishes beside its
  // native `/v1/messages` API; that dialect is an engine of its own to write.
  {
    id: "anthropic",
    name: "Anthropic",
    apiBase: "https://api.anthropic.com/v1",
  },
  { id: "openai", name: "OpenAI", apiBase: "https://api.openai.com/v1" },
  // Google's OpenAI-compatible layer, the base the chat route rides.
  {
    id: "google",
    name: "Google",
    apiBase: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  { id: "xai", name: "xAI", apiBase: "https://api.x.ai/v1" },
  { id: "mistral", name: "Mistral", apiBase: "https://api.mistral.ai/v1" },
  { id: "deepseek", name: "DeepSeek", apiBase: "https://api.deepseek.com/v1" },
  // Hosted, no catalog entries yet.
  {
    id: "openrouter",
    name: "OpenRouter",
    apiBase: "https://openrouter.ai/api/v1",
  },
  {
    id: "",
    name: "OpenAI-compatible",
    apiBase: "",
    ownAddress: true,
  },
  // The local runtimes ride as named presets at their localhost defaults, each
  // leaving the port to the user.
  {
    id: "ollama",
    name: "Ollama",
    apiBase: "http://127.0.0.1:11434/v1",
    ownAddress: true,
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    apiBase: "http://127.0.0.1:1234/v1",
    ownAddress: true,
  },
  // llama-server's engine, the exact size of a round, was this entry's whole
  // purpose; the engine rides parked in assistant/llm.js too.
  {
    id: "llamacpp",
    name: "Llama.cpp",
    apiBase: "http://127.0.0.1:8080/v1",
    engine: "llamacpp",
    ownAddress: true,
  },
];

export class LLMProvider {
  // The offered list is the whole lookup; an id the list no longer carries (Groq,
  // a typo) answers null and the dialog lands that row on the first entry.
  static byId(id) {
    for (const provider of PROVIDER_CATALOG) {
      if (provider.id === id) {
        return provider;
      }
    }
    return null;
  }
}

// The reasoning levels vocabulary: the effort values the OpenAI dialect answers,
// `reasoning_effort`'s own. The catalog owns the list — there is no user-managed
// one — and the model dialog's ticks draw from it beside Off (no parameter, the
// endpoint decides). Model-dependent, and the wire's refuse-and-retry is the
// per-model verdict.
export const REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export const MODEL_CATALOG = [
  // Anthropic: the current four, every one a 1M-token window; the compatibility
  // layer drops `reasoning_effort`, so no entry names levels.
  {
    provider: "anthropic",
    id: "claude-fable-5-2",
    name: "Claude Fable 5.2",
    contextWindow: 1000000,
  },
  {
    provider: "anthropic",
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    contextWindow: 1000000,
  },
  {
    provider: "anthropic",
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    contextWindow: 1000000,
  },
  {
    provider: "anthropic",
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    contextWindow: 1000000,
  },
  // OpenAI: the four flagships, every one a 1,050,000-token window; `reasoning`
  // names the efforts the model answers `reasoning_effort` with, per its docs.
  {
    provider: "openai",
    id: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    contextWindow: 1050000,
    // Astra answers low through max; `none` is refused with a 400.
    reasoning: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    provider: "openai",
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    contextWindow: 1050000,
    // Sol rejects `none` too: five rungs, medium the default.
    reasoning: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    provider: "openai",
    id: "gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    contextWindow: 1050000,
    // Terra and Luna answer the whole ladder but `minimal`.
    reasoning: ["none", "low", "medium", "high", "xhigh", "max"],
  },
  {
    provider: "openai",
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    contextWindow: 1050000,
    reasoning: ["none", "low", "medium", "high", "xhigh", "max"],
  },
  // Google: the Gemini 4 tier, every one a 1M-token window; the Live-API
  // models ride no chat-completions endpoint and are left out.
  {
    provider: "google",
    id: "gemini-4-carbon",
    name: "Gemini 4 Carbon",
    contextWindow: 1000000,
    // The compat layer maps effort onto thinking_level; Gemini 4 cannot turn
    // reasoning off, and `minimal` only maps to `low` — neither is named.
    reasoning: ["low", "medium", "high"],
  },
  {
    provider: "google",
    id: "gemini-4-neon",
    name: "Gemini 4 Neon",
    contextWindow: 1000000,
    // Neon and Hydrogen add xhigh.
    reasoning: ["low", "medium", "high", "xhigh"],
  },
  {
    provider: "google",
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    contextWindow: 1000000,
    reasoning: ["low", "medium", "high", "xhigh"],
  },
  // xAI: 4.7, 4.6 and 4.5 are 500k-token windows, 4.3 is 1M.
  {
    provider: "xai",
    id: "grok-4.7",
    name: "Grok 4.7",
    contextWindow: 500000,
    // 4.7 and 4.6 answer low through xhigh and cannot be disabled.
    reasoning: ["low", "medium", "high", "xhigh"],
  },
  {
    provider: "xai",
    id: "grok-4.6",
    name: "Grok 4.6",
    contextWindow: 500000,
    reasoning: ["low", "medium", "high", "xhigh"],
  },
  {
    provider: "xai",
    id: "grok-4.5",
    name: "Grok 4.5",
    contextWindow: 500000,
    // 4.5 stops at high — xhigh is treated as high — and cannot be disabled.
    reasoning: ["low", "medium", "high"],
  },
  {
    provider: "xai",
    id: "grok-4.3",
    name: "Grok 4.3",
    contextWindow: 1000000,
    // 4.3 has no high; `none` turns reasoning off, the only Grok that takes it.
    reasoning: ["none", "low", "medium"],
  },
  // Mistral: Large 4 is the flagship at a 1M window, Small 4 the efficient
  // hybrid at 256K; Medium 3.5 is deprecated, Large 4 its replacement.
  {
    provider: "mistral",
    id: "mistral-large-4-0",
    name: "Mistral Large 4",
    contextWindow: 1000000,
    // Large 4 answers low through high and cannot be disabled.
    reasoning: ["low", "medium", "high"],
  },
  {
    provider: "mistral",
    id: "mistral-small-4-0-26-03",
    name: "Mistral Small 4",
    contextWindow: 256000,
    // Small 4 reasons on request only: a two-level scale, high and none.
    reasoning: ["high", "none"],
  },
  // DeepSeek: the two current chat models, both a 1M-token window; the
  // deepseek-chat and deepseek-reasoner aliases retired in July 2026.
  {
    provider: "deepseek",
    id: "deepseek-v4-pro",
    name: "DeepSeek V4 Pro",
    contextWindow: 1000000,
    // Thinking is on by default at high; the scale is low, high, max, and
    // `none` is not among the values `reasoning_effort` accepts.
    reasoning: ["low", "high", "max"],
  },
  {
    provider: "deepseek",
    id: "deepseek-flash",
    name: "DeepSeek V4.1 Flash",
    contextWindow: 1000000,
    reasoning: ["low", "high", "max"],
  },
];
