/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

// The app's translations: the extension's catalogues, po/*.po compiled by make.sh beside
// this process, one set of msgids feeds both, the app reads the session's language.

import Gio from "gi://Gio";
import * as Utils from "../extension/utils.js";

// Guarded: prefs loads this module through the toolFormat.js → views.js chain in the
// shell's process, which never calls setup(), so it must load with no gettext to bind.
const { bindtextdomain, gettext, textdomain } = imports.gettext || {};

// metadata.json's `gettext-domain`, the domain the shell binds for the
// extension's own strings; make.sh compiles po/*.po into <domain>.mo.
const DOMAIN = "dot@gnome.2nv2u.com";

export class I18n {
  static #i18n = null;

  // Called from the entry point before the first widget reads a string; the locale directory
  // sits one level up, the same in the zip and the tree. No setlocale: gjs sets it at startup.
  static setup() {
    if (I18n.#i18n) {
      return;
    }
    const root = Gio.File.new_for_uri(import.meta.url)
      .get_parent()
      .get_parent()
      .get_path();
    bindtextdomain(DOMAIN, root + "/locale");
    textdomain(DOMAIN);
    I18n.#i18n = new Utils.I18N({ path: root }, gettext);
  }

  // Translate, then substitute the args pairs, Utils.I18N's semantics; before setup
  // there is no catalogue, but substitution is pure string work, no raw braces reach a widget.
  static _(str, ...args) {
    if (!I18n.#i18n) {
      let text = str;
      for (let i = 0; i < args.length; i += 2) {
        text = text.replace(args[i], args[i + 1]);
      }
      return text;
    }
    return I18n.#i18n._(str, ...args);
  }
}
