#!/usr/bin/env bash

#======================================================================================================
#	Extension install script
#======================================================================================================

SCRIPT=$(readlink -f "${BASH_SOURCE[0]}")
SCRIPT_PATH=$(dirname "$SCRIPT")

source "$SCRIPT_PATH/make.sh"

gnome-extensions install $CUR_PATH/$EXT_NAME.zip --force
gnome-extensions enable $EXT_NAME
rm -f $CUR_PATH/$EXT_NAME.zip

# Reload in the running shell: a Wayland session cannot restart it, so without
# this the code from the last login keeps running (AGENTS.md, Installing).
gnome-extensions reload $EXT_NAME 2>/dev/null || true

# Quit the app: it owns the bus name, so new extension code beside an old app
# fails the contract at the bus. Must come after enable: the extension starts it.
gdbus call --session \
    --dest com._2nv2u.gnome.Dot \
    --object-path /com/_2nv2u/gnome/Dot \
    --method com._2nv2u.gnome.Dot.quit >/dev/null 2>&1 || true