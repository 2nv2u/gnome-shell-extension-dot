#!/usr/bin/env bash

#======================================================================================================
#	Extension make script
#======================================================================================================

SCRIPT=$(readlink -f "${BASH_SOURCE[0]}")
SCRIPT_PATH=$(dirname "$SCRIPT")
CUR_PATH=$(pwd)

EXT_NAME="dot@gnome.2nv2u.com"

# Generate translations
[ -d $SCRIPT_PATH/src/locale ] && rm -rf $SCRIPT_PATH/src/locale
for LANG_FILE in $SCRIPT_PATH/po/*.po; do
    MO_PATH=$SCRIPT_PATH/src/locale/$(basename "${LANG_FILE%.*}")/LC_MESSAGES
    mkdir -p $MO_PATH
    msgfmt $LANG_FILE -o $MO_PATH/$EXT_NAME.mo
done

# fallback.json: one entry per filled msgstr. A multi-line msgid/msgstr
# accumulates into whichever field is open (en.po's prefs tooltips are multi-line).
echo "{" > $SCRIPT_PATH/src/locale/fallback.json
FIRST=1
msgid=""
msgstr=""
field=""
emit_entry() {
    if [[ -z "$msgid" || -z "$msgstr" ]]; then
        return 0
    fi
    if [[ $FIRST == 1 ]]; then
        FIRST=0
    else
        echo "," >> $SCRIPT_PATH/src/locale/fallback.json
    fi
    printf '  "%s": "%s"' "$msgid" "$msgstr" >> $SCRIPT_PATH/src/locale/fallback.json
}
while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ $line == msgid\ \"* ]]; then
        field="msgid"
        msgid="${line#msgid \"}"
        msgid="${msgid%\"}"
    elif [[ $line == msgstr\ \"* ]]; then
        field="msgstr"
        msgstr="${line#msgstr \"}"
        msgstr="${msgstr%\"}"
    elif [[ $line == \"* ]]; then
        cont="${line%\"}"
        cont="${cont#\"}"
        if [[ $field == msgid ]]; then
            msgid="$msgid$cont"
        else
            msgstr="$msgstr$cont"
        fi
    elif [[ -z "$line" ]]; then
        emit_entry
        msgid=""
        msgstr=""
        field=""
    fi
done < $SCRIPT_PATH/po/en.po
# The file's last entry has no blank line after it.
emit_entry
echo "" >> $SCRIPT_PATH/src/locale/fallback.json
echo "}" >> $SCRIPT_PATH/src/locale/fallback.json

# Compile before packaging: a failed compile ships the old schema beside code
# reading new keys, a prefs window that comes up half-built.
[ -f $SCRIPT_PATH/src/schemas/gschemas.compiled ] && rm -f $SCRIPT_PATH/src/schemas/gschemas.compiled
if ! glib-compile-schemas $SCRIPT_PATH/src/schemas/; then
    echo "glib-compile-schemas failed, nothing was packaged" >&2
    exit 1
fi
if [ ! -f $SCRIPT_PATH/src/schemas/gschemas.compiled ]; then
    echo "glib-compile-schemas produced no schema, nothing was packaged" >&2
    exit 1
fi

# src/ mirrors the zip layout (AGENTS.md); excluded: dev-only files and the
# parked module (it rides no zip until wired back in).
[ -f $CUR_PATH/$EXT_NAME.zip ] && rm -f $CUR_PATH/$EXT_NAME.zip
(cd $SCRIPT_PATH/src && zip -r $CUR_PATH/$EXT_NAME.zip * \
    -x "assistant/AGENTS.md" \
       "assistant/README.md" \
       "assistant/notes/*" \
       "assistant/notes/" \
       "assistant/llm/llamacpp.js" \
       "engine/compile.sh" \
       "engine/models/*" \
       "engine/ruff.toml" \
       "engine/.pylintrc" \
       "engine/requirements-dev.txt" \
       "engine/AGENTS.md" \
       "engine/.venv/*" \
       "engine/.ruff_cache/*" \
       "*/__pycache__/*" \
       "*.egg-info/*")
zip -r $CUR_PATH/$EXT_NAME.zip -j $SCRIPT_PATH/LICENSE
