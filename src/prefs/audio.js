/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

import { PrefsRows } from "./rows.js";
import { PrefsPage } from "./base.js";

// Engine families: the choice key, the registry's family name, the static list
// for when the app is not running to ask (its own list wins), and the wording.
const ENGINE_FAMILIES = {
  tts: {
    key: "engine-tts",
    family: "tts",
    label: "Text to Speech",
    icon: "audio-speakers-symbolic",
    disabled: true,
    description: "To be built in this alpha: The daemon runs the chosen engine",
    names: ["kokoro", "sherpa", "mock"],
  },
  stt: {
    key: "engine-stt",
    family: "stt",
    label: "Speech to Text",
    icon: "audio-input-microphone-symbolic",
    disabled: true,
    description:
      "To be built in this alpha: The daemon transcribes, but capture is " +
      "not wired up yet",
    names: ["whisper", "sherpa", "mock"],
  },
};

// One audio family's tab: the engine the daemon runs. Rows come from the
// app's registry over D-Bus, so a missing package greys out, never guesses.
class EnginePage extends PrefsPage {
  constructor(host, family) {
    super(host);
    this._family = family;
    // `undefined`: not asked yet; `null`: not running to ask, then the
    // static list above shows the rows.
    this._engines = undefined;
    this._engineGroup = null;
    this._engineRows = [];
  }

  // The tab with its engine group; the page comes back for families that
  // configure something beyond the engine.
  build() {
    const page = this._page(this._family.label, this._family.icon);
    // A disabled family is not wired up yet (alpha): the tab stays, the page
    // goes insensitive so its rows grey out instead of inviting a click.
    if (this._family.disabled) page.set_sensitive(false);

    this._engineGroup = new Adw.PreferencesGroup({
      title: this._i18n._("Engine"),
      description: this._i18n._(this._family.description),
    });
    page.add(this._engineGroup);
    return page;
  }

  // The app's engine registry, handed over by the window's one proxy.
  onEngines(engines) {
    this._engines = engines;
    this._buildRows();
  }

  // Built from the app's list and the choice key, so the all-reset rebuilds.
  rebuild() {
    this._buildRows();
  }

  // The app's registry entry for a family engine; null when unknown (app not
  // running, or no such engine).
  _engineInfo(name) {
    if (!this._engines) return null;
    return (
      this._engines.find(
        (engine) =>
          engine.family === this._family.family && engine.name === name,
      ) || null
    );
  }

  _buildRows() {
    for (const row of this._engineRows) this._engineGroup.remove(row);
    this._engineRows = [];

    const names = this._engines
      ? this._engines
          .filter((engine) => engine.family === this._family.family)
          .map((engine) => engine.name)
      : this._family.names;

    const expander = new Adw.ExpanderRow({
      title: this._i18n._(this._family.label),
    });
    for (const name of names) {
      const info = this._engineInfo(name);
      const installed = info === null || info.available;
      const row = new Adw.ActionRow({
        title: PrefsRows.esc(name),
        // Present engines say nothing; missing ones carry what to install
        subtitle: PrefsRows.esc(
          installed
            ? ""
            : this._i18n
                ._("not installed · %s")
                .format(info.hint || this._i18n._("missing package")),
        ),
        sensitive: installed,
      });

      const toggle = new Gtk.Switch({
        valign: Gtk.Align.CENTER,
        active: this.settings.get_string(this._family.key) === name,
        sensitive: installed,
      });
      toggle.connect("state-set", (_widget, active) => {
        // One engine per family: off selects the mock fallback; the settings
        // change restarts extension and app with the new engine flags.
        this.settings.set_string(this._family.key, active ? name : "mock");
        this._buildRows();
        return true;
      });
      row.add_suffix(toggle);
      row.activatable_widget = toggle;

      expander.add_row(row);
    }
    this._engineGroup.add(expander);
    this._engineRows.push(expander);
  }
}

// Text to speech: the engine, and the voice it speaks with, the only thing
// beyond the engine this family configures.
export class TtsPage extends EnginePage {
  constructor(host) {
    super(host, ENGINE_FAMILIES.tts);
  }

  build() {
    const page = super.build();

    const speechGroup = new Adw.PreferencesGroup({
      title: this._i18n._("Voice"),
      description: this._i18n._(
        "To be built in this alpha: The voice the answers will be spoken with",
      ),
    });
    page.add(speechGroup);

    PrefsRows.addEntry(
      this._i18n._("Voice"),
      this._i18n._(
        "Voice the text to speech engine speaks with, e.g. af_sarah",
      ),
      speechGroup,
      "tts-voice",
      this.settings,
    );
  }
}

// Speech to text: the engine and nothing else, it transcribes the
// composer's microphone; no voice to choose.
export class SttPage extends EnginePage {
  constructor(host) {
    super(host, ENGINE_FAMILIES.stt);
  }
}
