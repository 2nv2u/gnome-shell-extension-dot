/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Pango from "gi://Pango";

import { LLMModel } from "../../interface.js";
import { Secrets } from "../../extension/secrets.js";
import { PrefsRows } from "../rows.js";
import { PrefsPage } from "../base.js";
import { LLMProvider } from "./catalog.js";
import { ModelDialog } from "./dialog.js";

// The models the assistant can talk to: `llm-models` is the family's whole
// config. Tedious to retype, so it carries its own Export/Import.
export class ModelsPage extends PrefsPage {
  build() {
    // The tab says what is configured; the group names the family, the TTS
    // and STT pages talk about models too.
    const page = this._page("Models", "network-server-symbolic");

    // The `llm-models` key: one JSON array the app reads through initialize.
    // Each row carries its own endpoint and key.
    const modelsGroup = new Adw.PreferencesGroup({
      title: this._i18n._("LLM Models"),
      description: this._i18n._(
        "The models Dot can talk to, the starred one starts new chats",
      ),
    });
    page.add(modelsGroup);
    // The dialog that adds/edits/clones a model, its own file.
    this._dialog = new ModelDialog(this);

    const addModelButton = this._actionButton(
      "list-add-symbolic",
      this._i18n._("Add a model"),
      () => this._dialog.add(),
    );
    addModelButton.add_css_class("suggested-action");

    // Export/Import/Add as one linked control: the list is the whole LLM
    // config, so the file that carries it belongs with it.
    modelsGroup.set_header_suffix(
      this._groupActions(
        [
          this._actionButton(
            "pane-hide-symbolic",
            this._i18n._("Export the models to a file"),
            () => this._exportModels(),
          ),
          this._actionButton(
            "pane-show-symbolic",
            this._i18n._("Import models from a file"),
            () => this._importModels(),
          ),
        ],
        addModelButton,
      ),
    );

    this._modelsGroup = modelsGroup;
    this._modelRows = [];
    this._buildModels();
  }

  // Built once from the key, so the all-reset rebuilds them, or the page
  // shows the schema's defaults under the user's old rows.
  rebuild() {
    this._buildModels();
  }

  // One JSON array; a broken one reads as empty (LLMModel.parse), so the
  // rows below never guard the fields.
  _models() {
    return LLMModel.parse(this.settings.get_string("llm-models"));
  }

  _saveModels(models) {
    // Any settings change restarts the extension, and the app re-reads the
    // list in its initialize config, so the rows are rebuilt from the key.
    this.settings.set_string("llm-models", JSON.stringify(models));
    this._buildModels();
  }

  // One row per model in the Tools page's shape; saving rebuilds with open
  // accordions carried across by id.
  _buildModels() {
    if (!this._openModels) this._openModels = new Set();
    for (const row of this._modelRows) this._modelsGroup.remove(row);
    this._modelRows = [];

    const models = this._models();
    if (models.length === 0) {
      const empty = new Adw.ActionRow({
        title: this._i18n._("No models"),
        subtitle: this._i18n._("Add one for Dot to talk to"),
      });
      this._modelsGroup.add(empty);
      this._modelRows.push(empty);
      return;
    }

    // The order is the preference: the first enabled row is the model a new
    // chat starts on, and the star is what moves one there.
    const defaultIndex = models.findIndex((model) => model.enabled);

    models.forEach((model, index) => {
      const isDefault = index === defaultIndex;
      const row = new Adw.ExpanderRow({
        title: PrefsRows.esc(model.name),
        subtitle: PrefsRows.esc(`${model.id} · ${this._modelAddress(model)}`),
      });

      const toggle = new Gtk.Switch({
        valign: Gtk.Align.CENTER,
        active: model.enabled,
      });
      toggle.connect("state-set", (_widget, active) => {
        const current = this._models();
        current[index] = { ...current[index], enabled: active };
        this._saveModels(current);
        return true;
      });
      row.add_suffix(toggle);

      // Filled, accent-coloured and sensitive, GLib dims insensitive widgets
      // and the accent is the point.
      const star = new Gtk.Button({
        icon_name: isDefault ? "starred-symbolic" : "non-starred-symbolic",
      });
      star.add_css_class("flat");
      if (isDefault) star.add_css_class("model-default");
      star.set_valign(Gtk.Align.CENTER);
      star.set_tooltip_text(
        isDefault
          ? this._i18n._("The model a new chat starts on")
          : this._i18n._("Make this the model a new chat starts on"),
      );
      star.connect("clicked", () => {
        if (isDefault) return;
        const current = this._models();
        const moved = current.splice(index, 1)[0];
        this._saveModels([moved, ...current]);
      });
      row.add_suffix(star);

      this._addModelActions(row, index);
      this._addModelDetails(row, model);

      // One model open at a time; closing the others re-enters
      // this handler, which drops them from the open set.
      row.connect("notify::expanded", () => {
        if (!row.get_expanded()) {
          this._openModels.delete(model.id);
          return;
        }
        this._openModels.add(model.id);
        for (const other of this._modelRows) {
          if (other !== row) other.expanded = false;
        }
      });
      if (this._openModels.has(model.id)) row.set_expanded(true);

      this._modelsGroup.add(row);
      this._modelRows.push(row);
    });
  }

  // The model's acts in the accordion row's own suffix, the Tools page's shape: the
  // suffixes box prepends, so the acts ride left of the star and the switch.
  _addModelActions(row, index) {
    const buttons = [
      this._actionButton(
        "edit-copy-symbolic",
        this._i18n._("Add another model at this address"),
        () => this._dialog.clone(index),
      ),
      this._actionButton(
        "document-edit-symbolic",
        this._i18n._("Edit this model"),
        () => this._dialog.edit(index),
      ),
    ];

    const remove = this._actionButton(
      "user-trash-symbolic",
      this._i18n._("Remove this model"),
      () => {
        const current = this._models();
        current.splice(index, 1);
        this._saveModels(current);
      },
    );
    remove.add_css_class("destructive-action");
    buttons.push(remove);

    const box = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      valign: Gtk.Align.CENTER,
    });
    box.add_css_class("linked");
    for (const button of buttons) box.append(button);
    row.add_suffix(box);
  }

  // Shown, not edited, the dialog changes them. The key lives in the keyring,
  // not the row, so its detail asks the store whether one exists.
  _addModelDetails(row, model) {
    this._detailRow(row, "Model id", model.id);
    this._detailRow(row, "Provider", this._modelProvider(model));
    this._detailRow(row, "API address", this._modelEndpoint(model));
    const keyLabel = this._detailRow(row, "API key", "");
    Secrets.has(model.id).then((set) => {
      keyLabel.set_text(
        set ? this._i18n._("set") : this._i18n._("not set"),
      );
    });
    this._detailRow(
      row,
      "Context window",
      model.contextWindow
        ? this._i18n._("{count} tokens", "{count}", String(model.contextWindow))
        : this._i18n._("not set"),
    );
    this._detailRow(
      row,
      "Reasoning",
      model.reasoning || this._i18n._("Off"),
    );
  }

  // Read-only accordion row: name left, value right as a selectable label, so
  // an address or a model id can be copied rather than retyped. Returns the
  // label, the key row's answer arrives from the store after the build.
  _detailRow(expander, title, value) {
    const row = new Adw.ActionRow({ title: this._i18n._(title) });
    row.activatable = false;
    row.selectable = false;

    const label = new Gtk.Label({
      label: value,
      selectable: true,
      ellipsize: Pango.EllipsizeMode.END,
      valign: Gtk.Align.CENTER,
    });
    row.add_suffix(label);
    expander.add_row(row);
    return label;
  }

  // Where the model lives: its own address, the provider's name (not its URL,
  // the details row below carries the address), or the built-in default.
  _modelAddress(model) {
    if (model.apiBase) {
      return model.apiBase;
    }
    const provider = LLMProvider.byId(model.provider);
    if (provider && provider.apiBase) {
      return provider.name;
    }
    return this._i18n._("the built-in address");
  }

  // The address the client will actually use: the model's own, its provider's
  // preset, or the client's built-in default.
  _modelEndpoint(model) {
    if (model.apiBase) {
      return model.apiBase;
    }
    const provider = LLMProvider.byId(model.provider);
    if (provider && provider.apiBase) {
      return provider.apiBase;
    }
    return this._i18n._("the built-in default");
  }

  // A provider is only an address preset, so no provider id means a typed
  // address, worth saying: that is where a wrong address is found.
  _modelProvider(model) {
    const provider = LLMProvider.byId(model.provider);
    if (provider) {
      return this._i18n._(provider.name);
    }
    return model.apiBase
      ? this._i18n._("OpenAI-compatible")
      : this._i18n._("built-in default");
  }

  // -- export / import -----------------------------------------------------

  _exportModels() {
    this._saveJsonFile(this._i18n._("Export models"), "dot-models.json", {
      extension: "dot@gnome.2nv2u.com",
      kind: "llm-models",
      version: 1,
      models: this._models(),
    });
  }

  _importModels() {
    this._openJsonFile(this._i18n._("Import models"), (doc) => {
      const models = this._parseModelsDoc(doc);
      if (models === null) {
        this._configError(
          this._i18n._("That file is not a model list"),
          new Error(this._i18n._("Expected a list of models.")),
        );
        return;
      }
      const count = models.length;
      this._confirmReplace(
        this._i18n._("Replace the current models?"),
        this._i18n
          ._(
            "%d %s in this file will replace the ones set now, any API keys in " +
              "the file moving to the keyring. This cannot be undone.",
          )
          .format(
            count,
            count === 1 ? this._i18n._("model") : this._i18n._("models"),
          ),
        () => this._saveImportedModels(models),
      );
    });
  }

  // Imported rows carry no key at rest: one the file holds (an older export)
  // moves to the keyring first, the rows go in with the field empty.
  async _saveImportedModels(models) {
    for (const model of models) {
      if (model.apiKey) {
        await Secrets.set(model.id, model.apiKey);
      }
    }
    this._saveModels(models.map((model) => ({ ...model, apiKey: "" })));
  }

  // `{kind: "llm-models", models: [...]}` or a bare array; a tagged file is
  // read only through its `models` row.
  _parseModelsDoc(doc) {
    if (Array.isArray(doc)) return LLMModel.parse(doc);
    if (!doc || typeof doc !== "object" || doc.kind !== "llm-models") {
      return null;
    }
    return Array.isArray(doc.models) ? LLMModel.parse(doc.models) : null;
  }

}
