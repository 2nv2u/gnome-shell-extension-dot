# ![image](icon.svg) Gnome Shell - Open WebUI Panel 

![screenshot](screenshot.png)

Artificial intelligence LLM chat integration and MCP server exposing the shell environment

## Installation from gnome extension website
https://extensions.gnome.org/extension/1070/ai-assistant-panel/

## Manual installation
 1. `git clone https://github.com/2nv2u/gnome-shell-extension-ai-assistant.git`
 2. `./gnome-shell-extension-ai-assistant/install.sh`
 3. Restart shell or log out & log in

## Debugging during development
`clear && export G_MESSAGES_DEBUG=all && dbus-run-session -- gnome-shell --nested --wayland | grep ai-assistant`