/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The model dialog: add, edit and clone one row, the one dialog the three share;
// `selfIndex` (-1 for new) decides the button's word and whose id a clash counts.

import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

import { HoldStep } from "../rows.js";
import { Secrets } from "../../extension/secrets.js";
import {
  LLMProvider,
  MODEL_CATALOG,
  PROVIDER_CATALOG,
  REASONING_EFFORTS,
} from "./catalog.js";

const LOG_PREFIX = "dot-prefs:";

// The gear's cog names in the icon themes' own order, asked not guessed, a name
// the theme lacks draws a hole beside the field.
const COG_ICONS = [
  "org.gnome.Settings-symbolic",
  "emblem-system-symbolic",
  "preferences-system-symbolic",
];

// The popovers' cap — ten rows at the theme's flat-button height, the rest
// scrolls; every list in prefs carries a cap.
const CATALOG_LIST_HEIGHT = 10 * 40;

// The edit dialog's content cap: the form scrolls past it on a small screen
// instead of growing the window.
const DIALOG_MAX_HEIGHT = 560;

export class ModelDialog {
  // The page: its i18n, its window, the model list it reads and saves.
  constructor(page) {
    this.page = page;
  }

  add() {
    this.#open(
      null,
      this.page._i18n._("Add model"),
      (model) => {
        this.page._saveModels([...this.page._models(), model]);
      },
      -1,
      "",
    );
  }

  // The key rides the keyring, not the row, so the dialog asks for it before it
  // opens: the row's own `apiKey` field holds none any more.
  edit(index) {
    const model = this.page._models()[index];
    if (!model) return;
    Secrets.get(model.id).then((key) => {
      this.#open(
        model,
        this.page._i18n._("Model"),
        (saved) => {
          const current = this.page._models();
          current[index] = saved;
          this.page._saveModels(current);
        },
        index,
        key,
      );
    });
  }

  // Provider, address, key and context window carry across; name and id start
  // empty. The new row goes beside its clone source, keeping a source together.
  // The key carried is the source's, read from its id before the clone's is typed.
  clone(index) {
    const model = this.page._models()[index];
    if (!model) return;
    Secrets.get(model.id).then((key) => {
      this.#open(
        { ...model, name: "", id: "" },
        this.page._i18n._("Add model"),
        (added) => {
          const current = this.page._models();
          current.splice(Math.min(index + 1, current.length), 0, added);
          this.page._saveModels(current);
        },
        -1,
        key,
      );
    });
  }

  // The levels a model starts ticked: the dialect's efforts its catalog entry
  // vouches for — none for a covered model whose entry vouches none, all for one
  // the list does not carry. The ticks are the user's to adjust; the catalog seeds.
  static seedTicks(providerId, modelId) {
    const entry = MODEL_CATALOG.find(
      (row) => row.provider === providerId && row.id === modelId,
    );
    if (entry && !entry.reasoning) {
      return [];
    }
    if (entry) {
      return REASONING_EFFORTS.filter((effort) =>
        entry.reasoning.includes(effort),
      );
    }
    return [...REASONING_EFFORTS];
  }

  // The gear's glyph: the session theme's own answer from the cog ladder, asked
  // once per dialog; none matching warns and keeps the first name.
  #cogIcon() {
    if (this._cog) {
      return this._cog;
    }
    const display = this.page._window ? this.page._window.get_display() : null;
    const theme = display ? Gtk.IconTheme.get_for_display(display) : null;
    for (const name of COG_ICONS) {
      if (theme && theme.has_icon(name)) {
        this._cog = name;
        return this._cog;
      }
    }
    console.warn(
      LOG_PREFIX,
      `none of ${COG_ICONS.join(", ")} is in this session's icon theme` +
        ", the levels button draws an empty glyph",
    );
    this._cog = COG_ICONS[0];
    return this._cog;
  }

  // One dialog for add/clone/edit; `selfIndex` (-1 for new) decides the button's
  // word and whose id a clash counts, `key` seeds the key row from the keyring.
  #open(model, heading, onApply, selfIndex, key = "") {
    const isNew = selfIndex < 0;
    const nameRow = new Adw.EntryRow({ title: this.page._i18n._("Name") });
    const idRow = new Adw.EntryRow({
      title: this.page._i18n._("Model id, what the endpoint is asked for"),
    });

    const providerStrings = new Gtk.StringList();
    providerStrings.splice(
      0,
      0,
      PROVIDER_CATALOG.map((provider) => this.page._i18n._(provider.name)),
    );
    const providerRow = new Adw.ComboRow({
      title: this.page._i18n._("Provider"),
      subtitle: this.page._i18n._(
        "a hosted service fixes its address, your own server sets it below",
      ),
      model: providerStrings,
    });

    const baseRow = new Adw.EntryRow({
      title: this.page._i18n._("API address, empty uses the built-in default"),
    });
    // Parked with the exact-count dialect: when such a dialect returns, this combo
    // comes back beside the address row and stores its `engine`.
    const keyRow = new Adw.PasswordEntryRow({
      title: this.page._i18n._("API key, empty sends no key"),
    });
    const contextRow = new Adw.SpinRow({
      title: this.page._i18n._("Context window (tokens)"),
      subtitle: this.page._i18n._(
        "The model's token budget; hold the minus or plus to scale it",
      ),
      // The row steps by the ladder's first rung, so the flat press and the hold cannot drift.
      adjustment: Gtk.Adjustment.new(
        0,
        0,
        100000000,
        HoldStep.LADDER[0],
        HoldStep.LADDER[0],
        0,
      ),
    });
    HoldStep.attach(contextRow);
    const effortStrings = new Gtk.StringList();
    const effortRow = new Adw.ComboRow({
      title: this.page._i18n._("Reasoning effort"),
      subtitle: this.page._i18n._(
        "How hard the model thinks; Off sends no parameter and the endpoint decides",
      ),
      model: effortStrings,
    });

    // The levels this model supports are the catalog's vocabulary
    // (`REASONING_EFFORTS`); the gear's ticks are the source, and the combo offers
    // Off plus the ticked ones. A known model's ticks are seeded from its catalog
    // entry, an unknown model starts with all; the user makes the call.
    const configured = REASONING_EFFORTS.map((effort) => ({
      name: effort,
      effort,
    }));
    const providerId = () =>
      (PROVIDER_CATALOG[providerRow.get_selected()] || {}).id || "";
    let supported = [];
    let effortValues = [];
    let syncing = false;

    // The combo's options follow the ticks: Off plus the ticked levels. The effort
    // the row already carries is kept offered, so an edit never drops it.
    const rebuildEffort = (preferred) => {
      const options = [
        { name: "", effort: "" },
        ...configured.filter((level) => supported.includes(level.effort)),
      ];
      const kept =
        preferred !== undefined
          ? preferred
          : (effortValues[effortRow.get_selected()] ?? "");
      if (
        preferred !== undefined &&
        kept &&
        !options.some((option) => option.effort === kept)
      ) {
        options.push({ name: kept, effort: kept });
      }
      effortValues = options.map((option) => option.effort);
      effortStrings.splice(
        0,
        effortStrings.get_n_items(),
        options.map((option) => option.name || this.page._i18n._("Off")),
      );
      const at = effortValues.indexOf(kept);
      effortRow.set_selected(at >= 0 ? at : 0);
    };

    // The settings on the field: the gear's popover holds one compact check per
    // catalog level — the ticks are the source, and they re-derive from the
    // catalog entry when the provider or the id moves.
    const levelChecks = [];
    const levelsList = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 2,
    });
    const levelsTitle = new Gtk.Label({
      label: this.page._i18n._("Levels this model supports"),
      xalign: 0,
    });
    levelsTitle.add_css_class("dim-label");
    levelsList.append(levelsTitle);
    for (const level of configured) {
      const check = new Gtk.CheckButton({ label: level.name });
      check.connect("toggled", () => {
        if (syncing) return;
        const effort = level.effort;
        if (check.get_active()) {
          if (!supported.includes(effort)) supported.push(effort);
        } else {
          supported = supported.filter((e) => e !== effort);
        }
        rebuildEffort();
      });
      levelsList.append(check);
      levelChecks.push({ effort: level.effort, check });
    }
    const levelsScroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      propagate_natural_height: true,
      max_content_height: CATALOG_LIST_HEIGHT,
    });
    levelsScroll.set_child(levelsList);
    const levelsPopover = new Gtk.Popover({ child: levelsScroll });
    const levelsButton = new Gtk.MenuButton({ valign: Gtk.Align.CENTER });
    levelsButton.add_css_class("flat");
    // Icon-only, a tooltip naming it; the glyph rides as the child because
    // MenuButton's icon-name property needs GTK 4.10.
    levelsButton.set_child(new Gtk.Image({ icon_name: this.#cogIcon() }));
    levelsButton.set_tooltip_text(
      this.page._i18n._("Levels this model supports"),
    );
    levelsButton.set_popover(levelsPopover);
    effortRow.add_suffix(levelsButton);

    const syncChecks = () => {
      syncing = true;
      for (const { effort, check } of levelChecks) {
        check.set_active(supported.includes(effort));
      }
      syncing = false;
    };
    // Re-derive the ticks from the catalog entry (a known model's vouch, an unknown
    // model's all) and rebuild the combo.
    const refreshSupported = () => {
      supported = ModelDialog.seedTicks(providerId(), idRow.get_text().trim());
      syncChecks();
      rebuildEffort();
    };
    const enabledRow = new Adw.SwitchRow({ title: this.page._i18n._("Enabled") });

    nameRow.set_text(model ? model.name : "");
    idRow.set_text(model ? model.id : "");
    baseRow.set_text(model ? model.apiBase : "");
    // The key's home is the keyring, the row carries none: the field is seeded
    // from the store's answer for this row (or the clone source's).
    keyRow.set_text(key);
    contextRow.set_value(model ? model.contextWindow : 0);
    enabledRow.set_active(model ? model.enabled : true);

    const stored = (model && model.provider) || "";
    // A saved row's provider lands on the combo's entry for its id; one saved against a
    // preset the list dropped (Groq) has none, so the first stands, the user re-sets it.
    const offered = PROVIDER_CATALOG.findIndex(
      (provider) => provider.id === stored,
    );
    providerRow.set_selected(Math.max(0, offered));
    // The one writer of the provider choice: a hosted service owns its address,
    // so its row goes away and the text is dropped, not left hidden.
    let preset = PROVIDER_CATALOG[providerRow.get_selected()];
    const chooseProvider = (next) => {
      const address = baseRow.get_text().trim();
      const own = next.ownAddress === true;
      baseRow.set_visible(own);
      if (!own) {
        baseRow.set_text("");
      } else if (address === "" || address === preset.apiBase) {
        // The user's own server: the new preset's default fills an empty row
        // or replaces the previous preset's own address, never a typed one.
        baseRow.set_text(next.apiBase);
      }
      preset = next;
    };
    providerRow.connect("notify::selected", () => {
      chooseProvider(PROVIDER_CATALOG[providerRow.get_selected()]);
      refreshSupported();
    });
    chooseProvider(preset);
    // The ticks start on the row's stored set, else the catalog's seed for a known
    // model or all of them for one the list does not carry; then the combo follows.
    supported =
      model && Array.isArray(model.levels)
        ? model.levels.slice()
        : ModelDialog.seedTicks(providerId(), idRow.get_text().trim());
    syncChecks();
    rebuildEffort(model ? model.reasoning : "");

    // The add flow's quick start: a pick fills the name, id and context window and
    // points the combo at its preset, the key stays the user's; a clone is left out.
    let catalogButton = null;
    if (model === null) {
      const list = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 2,
      });
      const popover = new Gtk.Popover();
      const pick = (entry) => {
        nameRow.set_text(entry.name);
        idRow.set_text(entry.id);
        contextRow.set_value(entry.contextWindow);
        const presetAt = PROVIDER_CATALOG.findIndex(
          (row) => row.id === entry.provider,
        );
        if (presetAt >= 0) providerRow.set_selected(presetAt);
      };
      for (const entry of MODEL_CATALOG) {
        const provider = LLMProvider.byId(entry.provider);
        const item = new Gtk.Button({
          label: `${entry.name} · ${
            provider ? this.page._i18n._(provider.name) : entry.provider
          }`,
        });
        item.add_css_class("flat");
        item.connect("clicked", () => {
          pick(entry);
          popover.popdown();
        });
        list.append(item);
      }
      // The cap keeps the popover inside a small screen's room; the scroll takes the rest.
      const scroll = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        propagate_natural_height: true,
        max_content_height: CATALOG_LIST_HEIGHT,
      });
      scroll.set_child(list);
      popover.set_child(scroll);
      // Icon-only in the header bar, a tooltip naming it; the glyph rides as the child.
      catalogButton = new Gtk.MenuButton();
      catalogButton.set_child(
        new Gtk.Image({ icon_name: "bookmark-new-symbolic" }),
      );
      catalogButton.set_tooltip_text(this.page._i18n._("Known models"));
      catalogButton.set_popover(popover);
    }

    const error = new Gtk.Label({ label: "", wrap: true });
    error.add_css_class("dim-label");

    const rows = new Adw.PreferencesGroup();
    rows.add(nameRow);
    rows.add(idRow);
    rows.add(providerRow);
    rows.add(baseRow);
    rows.add(keyRow);
    rows.add(contextRow);
    rows.add(effortRow);
    rows.add(enabledRow);

    const content = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
      margin_top: 12,
      margin_bottom: 12,
      margin_start: 12,
      margin_end: 12,
    });
    content.append(rows);
    content.append(error);

    // The cap keeps the dialog to a comfortable height; the form scrolls past
    // it instead of growing the window.
    const formScroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      propagate_natural_height: true,
      max_content_height: DIALOG_MAX_HEIGHT,
    });
    formScroll.set_child(content);

    const apply = new Gtk.Button({
      child: new Adw.ButtonContent({
        icon_name: isNew ? "list-add-symbolic" : "emblem-ok-symbolic",
        label: isNew ? this.page._i18n._("Add") : this.page._i18n._("Save"),
      }),
      sensitive: false,
      css_classes: ["suggested-action"],
    });
    const header = new Adw.HeaderBar();
    const cancel = new Gtk.Button({ label: this.page._i18n._("Cancel") });
    header.pack_start(cancel);
    // pack_end prepends into the end box, so the picker is packed after Add to
    // land on Add's left, the two acts of the add flow together.
    header.pack_end(apply);
    if (catalogButton) header.pack_end(catalogButton);

    const view = new Adw.ToolbarView();
    view.add_top_bar(header);
    view.set_content(formScroll);

    const dialog = new Adw.Window({
      modal: true,
      transient_for: this.page._window,
      hide_on_close: true,
      title: heading,
      default_width: 460,
      content: view,
    });

    const validate = () => {
      apply.set_sensitive(
        nameRow.get_text().trim().length > 0 &&
          idRow.get_text().trim().length > 0,
      );
    };
    for (const row of [nameRow, idRow]) {
      row.connect("changed", validate);
    }
    // A typed id moves the model, and the model moves the ticks.
    idRow.connect("changed", () => refreshSupported());
    validate();

    cancel.connect("clicked", () => dialog.close());
    // The key's home is the keyring, not the row: storing it first, a store that
    // fails keeps the dialog open with the reason, and the row goes out with none.
    apply.connect("clicked", async () => {
      const id = idRow.get_text().trim();
      // Every other row is a clash; the edited row is not, or saving without
      // changing the id would refuse itself.
      if (this.page._models().some((m, i) => m.id === id && i !== selfIndex)) {
        error.set_label(this.page._i18n._("A model with that id already exists"));
        return;
      }
      if (!(await Secrets.set(id, keyRow.get_text()))) {
        error.set_label(this.page._i18n._("The API key could not be stored"));
        return;
      }
      // The combo's selection is the whole provider choice; a dropped preset repoints here.
      const provider =
        PROVIDER_CATALOG[providerRow.get_selected()] || PROVIDER_CATALOG[0];
      onApply({
        id: id,
        name: nameRow.get_text().trim(),
        contextWindow: Math.round(contextRow.get_value()),
        provider: provider.id,
        // A hosted service's row carries no address of its own, also what
        // clears one a saved row copied from the preset before this rule.
        apiBase: provider.ownAddress ? baseRow.get_text().trim() : "",
        apiKey: "",
        // The dialect is the row's own to keep, an edit never silently drops
        // one a parked or hand-written config had given it.
        engine: (model && model.engine) || provider.engine || "",
        reasoning: effortValues[effortRow.get_selected()] ?? "",
        // The ticks are the row's to keep: which levels it supports, the effort the
        // combo picked rides `reasoning` above.
        levels: supported.slice(),
        enabled: enabledRow.get_active(),
      });
      dialog.close();
    });
    dialog.present();
  }
}
