# <img src="src/icons/application.svg" height="32"> Dot - Your point of contact
## AI driven GNOME Shell extension assistant

![screenshot](screenshot.png)

Artificial intelligence LLM chat integration for the desktop: a chat app, shell control over D-Bus, and MCP in both directions, an `/mcp` endpoint carrying its own tool table, and a client for the MCP servers you configure.

Featuring:

- Panel button, hotkey, and window/panel context menus, select text and send it
  to the chat, no copying needed
- A chat app of its own (GJS, GTK4/libadwaita): streaming answers, markdown,
  tool-call chips, text to speech
- Shell control: windows, workspaces, monitors, screenshots, notifications
- Desktop tools: system state, processes, apps, clipboard
- Accessibility: read other apps' UIs as a tree and drive them — activate
  buttons, fill fields, read text — over the accessibility bus
- File tools: the chat's own `workspace/` folder the assistant may read, write and
  search (off until you switch the family on), optionally linked into your home
  folder as `~/Dot`, and reading a section of a screenshot it was already
  shown, at the resolution it was captured at
- Every chat is a folder of its own: the conversation in numbered pieces, the
  captures it made as image files, what its file tools wrote, open one from its
  menu and it is there
- MCP: the assistant serves one `/mcp` endpoint carrying its own tool table, and
  connects to the MCP servers you configure
- Permission gate: every tool asks first (allow / allow for this chat /
  deny), and denying one hides it from the model

Roadmap:

- Finish the desktop-control tool families in the GJS app: input injection
  (`mouse_*`/`keyboard_*`), through the RemoteDesktop portal and a small
  hand-written EIS wire client (GJS has no ctypes, so no libei binding)
- Voice input (STT) in the chat window
- More LLM engines

Important Notice: Be cautious what you share with the online AI chat bots, consider running your LLM's locally using Llama.cpp (https://llama.app/) and Ollama (https://ollama.com/).

## Install from the GNOME Extensions website

https://extensions.gnome.org/extension/8224/dot/

## Manual installation

1.  `git clone https://github.com/2nv2u/gnome-shell-extension-dot.git`
2.  `./gnome-shell-extension-dot/install.sh`
3.  No restart needed — install.sh reloads the extension in the running shell;
    the assistant quits and reopens from the panel button

## Development

The extension bundles two processes:

- `src/assistant/`, the chat app (GJS, GTK4/libadwaita): `gjs -m src/assistant/application.js`
- `src/engine/`, the engine daemon (audio only, Python): `src/engine/compile.sh`

The app starts the daemon itself; the daemon's venv is optional and is used by
pointing the app at it with `DOT_ENGINE_PYTHON`. Build the extension zip
with `./make.sh`, install it with `./install.sh`.

## Debugging during development

`clear && export G_MESSAGES_DEBUG=all && dbus-run-session -- gnome-shell --devkit --wayland | grep dot`

## Assistant

`gjs -m ./src/assistant/application.js -vv`