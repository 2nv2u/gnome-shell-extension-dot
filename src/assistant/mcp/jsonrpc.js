/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The message layer both halves stand on: JSON-RPC 2.0 framing and the content
// blocks. No transport here, and no batching, part of no MCP version.

const LOG_PREFIX = "dot-mcp:";

// The version asked for and what is accepted back; 2024-11-05 (the HTTP+SSE
// revision) is refused by name, it would 404 every call.
export const PROTOCOL_VERSION = "2025-06-18";
export const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26"];

// A JSON-RPC error is a reply, not a thrown thing: the code says the kind, the
// caller decides if it is fatal. `McpError` keeps that on the JS side too.
export class McpError extends Error {
  constructor(code, message, data = null) {
    super(message);
    this.name = "McpError";
    this.code = code;
    this.data = data;
  }

  // The error member of a reply row.
  static from(error) {
    return new McpError(
      (error || {}).code || JsonRpc.INTERNAL_ERROR,
      (error || {}).message || "MCP error",
      (error || {}).data ?? null,
    );
  }
}

// The server no longer knows our session id, the caller re-initializes and
// retries once. It lives here because the session is what acts on it.
export class SessionGone extends Error {}

export class JsonRpc {
  // The five codes JSON-RPC reserves; an application error is -32000 or lower
  // (MCP uses those for its own, e.g. the resource-not-found of §2.15).
  static PARSE_ERROR = -32700;
  static INVALID_REQUEST = -32600;
  static METHOD_NOT_FOUND = -32601;
  static INVALID_PARAMS = -32602;
  static INTERNAL_ERROR = -32603;

  static #next = 0;

  static nextId() {
    JsonRpc.#next += 1;
    return String(JsonRpc.#next);
  }

  static request(method, params) {
    const message = { jsonrpc: "2.0", id: JsonRpc.nextId(), method };
    if (params !== undefined) {
      message.params = params;
    }
    return message;
  }

  static notification(method, params) {
    const message = { jsonrpc: "2.0", method };
    if (params !== undefined) {
      message.params = params;
    }
    return message;
  }

  static result(id, result) {
    return { jsonrpc: "2.0", id: id, result: result };
  }

  // `id` null is the form for a message that was not a request at all (a broken
  // one, or a notification): there is no id to answer.
  static error(id, code, message, data) {
    const reply = {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: code, message: message },
    };
    if (data !== undefined) {
      reply.error.data = data;
    }
    return reply;
  }

  static isRequest(message) {
    return (
      Boolean(message) &&
      message.method !== undefined &&
      message.id !== undefined &&
      message.id !== null
    );
  }

  static isNotification(message) {
    return (
      Boolean(message) &&
      message.method !== undefined &&
      (message.id === undefined || message.id === null)
    );
  }

  static isResponse(message) {
    return (
      Boolean(message) &&
      message.id !== undefined &&
      message.id !== null &&
      (message.result !== undefined || message.error !== undefined)
    );
  }

  // A reply's payload, or a thrown McpError, the shape every caller of a
  // request wants, so the error branch is written once.
  static unwrap(message) {
    if (!message) {
      throw new McpError(JsonRpc.INTERNAL_ERROR, "no reply from the server");
    }
    if (message.error !== undefined) {
      throw McpError.from(message.error);
    }
    return message.result;
  }

  // Text in, message out. A body that is not JSON, an HTML error page, a proxy's
  // refusal, is named in the exception: that is what "the URL is wrong" looks like.
  static parse(text) {
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new McpError(
        JsonRpc.PARSE_ERROR,
        `not JSON-RPC: ${String(text || "")
          .replace(/\s+/g, " ")
          .slice(0, 120)}`,
      );
    }
    return parsed;
  }

  // An SSE body read as a reply, the spec allows it even for one response. The
  // message carrying our id is the reply; anything else is logged.
  static readSse(body, id) {
    let answer = null;
    let last = null;
    let data = [];
    const flush = () => {
      if (!data.length) {
        return;
      }
      let message = null;
      try {
        message = JsonRpc.parse(data.join("\n"));
      } catch (e) {
        console.debug(
          LOG_PREFIX,
          `an SSE event was not JSON-RPC: ${e.message}`,
        );
        data = [];
        return;
      }
      data = [];
      last = message;
      if (JsonRpc.isResponse(message) && String(message.id) === String(id)) {
        answer = message;
      }
    };
    for (const line of String(body || "").split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        data.push(line.slice(5).trim());
      } else if (line === "") {
        flush();
      }
    }
    flush();
    if (answer) {
      return answer;
    }
    if (last) {
      console.debug(
        LOG_PREFIX,
        `the stream carried no reply for id ${id}, got ` +
          `${last.method || (last.error ? "an error" : "a message with no id")}`,
      );
    }
    return last;
  }
}

// The content blocks of a tool result, both directions, and the images are why
// this is not just a string.
export class McpContent {
  static text(text) {
    return { type: "text", text: String(text ?? "") };
  }

  static image(row) {
    return {
      type: "image",
      data: row.data,
      mimeType: row.mime || "image/png",
    };
  }

  // A tool answer as a tools/call result. A structured result stays text, MCP
  // clients read text, and `structuredContent` is an addition no client asks for.
  static fromTool(answer) {
    const row = answer || {};
    const content = [McpContent.text(row.result ?? "")];
    for (const image of row.images || []) {
      if (image && image.data) {
        content.push(McpContent.image(image));
      }
    }
    const result = { content: content, isError: row.success === false };
    return result;
  }

  // A server's result as this app's rows: text parts joined, image/audio parts
  // the `images` a ChatMessage carries, a `resource` link as text.
  static read(result) {
    const out = { result: "", images: [], success: true };
    const parts = [];
    for (const block of (result || {}).content || []) {
      if (!block || !block.type) {
        continue;
      }
      if (block.type === "text") {
        parts.push(block.text || "");
      } else if (block.type === "image" || block.type === "audio") {
        if (block.data) {
          out.images.push({
            data: block.data,
            mime: block.mimeType || "image/png",
            width: 0,
            height: 0,
          });
        }
      } else if (block.type === "resource" && block.resource) {
        const resource = block.resource;
        parts.push(resource.text ?? `[resource ${resource.uri || ""}]`);
      } else {
        parts.push(`[${block.type}]`);
      }
    }
    out.result = parts.join("\n");
    // A tool that reports an error still answers with its text (that is the
    // point of the report), so isError only sets the flag the note row reads.
    out.success = (result || {}).isError !== true;
    return out;
  }
}
