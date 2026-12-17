# Dot

A GTK4/libadwaita chat application in GJS: streaming LLM chat, a tool chain (the
`gnome`/`assistant` services with an allow/ask/deny permission gate), and a
status popover.

## Setup

Nothing to build: the app runs on `gjs` plus the typelibs it imports
(`Gtk 4.0`, `Adw 1`, `Soup 3.0`) and the standard library.

```bash
gjs -m application.js           # standalone window
```

Its companion, the **engine daemon** in `../engine`, carries the optional
audio stack: numpy/sounddevice and the ONNX models. It is only for audio; MCP
(the client pool for external servers and this app's own `/mcp` endpoint) is
plain HTTP over libsoup and runs in this process. Set the daemon up separately:

```bash
../engine/compile.sh            # venv + audio wheels + Kokoro model download
```

The app spawns the daemon on start and talks to it over D-Bus
(`com._2nv2u.gnome.DotEngine`). To have it use that venv while the app
runs on the system interpreter:

```bash
DOT_ENGINE_PYTHON=../engine/.venv/bin/python3 gjs -m application.js
```

Everything degrades: no daemon (or no audio packages) means mock TTS/STT, and a
server that will not answer stays offline with its reason on its status row,
the chat, its own tools and both MCP halves keep working.

## Configuration

Under the GNOME Shell extension the **extension's preferences are the
configuration** (engines, the model list, each model carrying its own address
and key, the first enabled row being the default, voice, the MCP server and the
MCP clients, permissions) and are authoritative. For standalone runs, drop a
`config.json` next to `application.js` (everything here is optional; the
built-in defaults apply without it):

```json
{
  "llm": {
    "models": [
      {
        "id": "qwen38-flash-next",
        "name": "Qwen 3.8 Flash Next",
        "contextWindow": 262144,
        "apiBase": "http://127.0.0.1:8090/v1",
        "apiKey": "",
        "enabled": true
      }
    ]
  },
  "tts": { "engine": "kokoro", "voice": "af_sarah" },
  "stt": { "engine": "whisper", "model_name": "base.en" },
  "mcp": {
    "local_server": true,
    "port": 8282,
    "key": "",
    "servers": {
      "searxng": {
        "type": "remote",
        "url": "http://127.0.0.1:8888/mcp",
        "enabled": true
      }
    }
  }
}
```

`mcp.local_server` starts this app's own endpoint on `port` (loopback only, with
an optional Bearer `key`); `mcp.servers` are the external servers its chats call,
one row per server, `{ "type": "remote", "url": … }`, optional `headers`, and
an `enabled` switch. A row with a `command` instead of a `url` keeps its place
but reads `stdio · not supported`: the transport here is one HTTP POST per
message. The older `"mcp_server": { "enabled", "port", "key" }` row is still
read for the endpoint when there is no `mcp` section.

The LLM has no engine choice: `LLMClient.create()` answers with the mock client
when no model row is enabled, and the OpenAI-compatible client otherwise. The
TTS/STT choices are offered by the daemon (`mock`, `kokoro`, `whisper`,
`sherpa`).

An optional `"permissions"` object maps tool names to `allow` or `deny`. It is
the whole policy: **every tool asks** unless this run's copy of the user's
preference says otherwise, so a tool that is not listed asks, and a tool's own
definition only carries the `ask` wording its confirmation shows.

## Usage

- **Show/hide**: the panel button, the extension's hotkey, or `assistant_show`
- **Send**: Enter, or the send button, while a reply streams that button (and
  Escape) cancels it
- **Chats**: sidebar lists them, `+` starts one, the row's ✕ closes one,
  Ctrl+F searches them
- **Tool call chips**: each tool call adds a clickable row to the assistant
  bubble, expand it to see the arguments and the result
- **Status** (header arrow): the `/mcp` endpoint, the engines in use, and every
  MCP server with its tools

## Platform

Built for Fedora and Ubuntu.
