/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import Gdk from "gi://Gdk";
import GLib from "gi://GLib";
import GObject from "gi://GObject";

import {
    ExtensionPreferences,
    gettext as _,
} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

const ASSISTANTS = [
    { name: "openwebui", uri: true },
    { name: "chatgpt", uri: false },
    // { name: "claude", uri: false },
    // { name: "gemini", uri: false },
    // { name: "grok", uri: false },
    // { name: "huggingchat", uri: false },
    // { name: "perplexity", uri: false },
];

function add(item, group, name, attribute, settings) {
    settings.bind(name, item, attribute, Gio.SettingsBindFlags.DEFAULT);
    group.add(item);
    return item;
}

function addSwitch(title, subtitle, group, name, settings) {
    let item = new Adw.SwitchRow({
        title: title,
        subtitle: subtitle,
    });
    return add(item, group, name, "active", settings);
}

function addEntry(title, subtitle, group, name, settings) {
    let item = new Adw.EntryRow({
        title: title,
        tooltip_text: subtitle,
        show_apply_button: true,
    });
    return add(item, group, name, "text", settings);
}

export default class AIAssistantPanelExtensionPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._window = window;

        const iconTheme = Gtk.IconTheme.get_for_display(window.get_display());
        const iconsDirectory = this.dir.get_child("icons/").get_path();
        iconTheme.add_search_path(iconsDirectory);

        this._general();
    }

    _general() {
        const page = new Adw.PreferencesPage();
        this._window.add(page);

        // About button
        const aboutButton = new Gtk.Button({
            child: new Adw.ButtonContent({
                icon_name: "help-about-symbolic",
            }),
        });
        const pagesStack = page.get_parent(); // AdwViewStack
        const contentStack = pagesStack.get_parent().get_parent(); // GtkStack
        const preferences = contentStack.get_parent(); // GtkBox
        const headerBar = preferences
            .get_first_child()
            .get_next_sibling()
            .get_first_child()
            .get_first_child()
            .get_first_child(); // AdwHeaderBar
        headerBar.pack_start(aboutButton);
        aboutButton.connect("clicked", () => {
            this.showAbout();
        });

        this.settings = this.getSettings(
            "org.gnome.shell.extensions.ai-assistant"
        );

        // Assistant group
        const assistantGroup = new Adw.PreferencesGroup({
            title: _("AI Assistant"),
            description: _(
                "You can change the assistant you would like to integrate"
            ),
        });
        page.add(assistantGroup);

        // Assistant type model
        let assistantTypesModel = new Gtk.StringList();
        for (let i = 0; i < ASSISTANTS.length; i++) {
            assistantTypesModel.append(_(ASSISTANTS[i].name));
        }

        // Assistant type combo selector
        const typeCombo = new Adw.ComboRow({
            title: _("Assistant"),
            subtitle: _("The assistant to be used in the panel"),
            model: assistantTypesModel,
        });
        assistantGroup.add(typeCombo);

        // Assistant URI & port entry
        const serviceAddressEntry = addEntry(
            _("Assistant URI"),
            _("URI for the assistant service"),
            assistantGroup,
            "assistant-uri",
            this.settings
        );

        // Assistant API key entry
        const apiKeyEntry = addEntry(
            _("Assistant API key"),
            _("API key used the assistant service"),
            assistantGroup,
            "assistant-api-key",
            this.settings
        );

        // <key name="assistant-api" type="b">
        // 	<default>false</default>
        // 	<summary>API mode</summary>
        // 	<description>Use API calls to assistant instead of clipboard on prompts</description>
        // </key>
        // <key name="assistant-api-key" type="s">
        // 	<default>""</default>
        // 	<summary>API key</summary>
        // 	<description>API key used to authenticate to the assistant API</description>
        // </key>

        // const apiKeyEntry = new Adw.EntryRow({
        //     title: _("api-key-title"),
        //     tooltip_text: _("api-key-tooltip"),
        //     show_apply_button: true,
        // });
        // settings.bind(
        //     "auto-config",
        //     apiKeyEntry,
        //     "visible",
        //     Gio.SettingsBindFlags.INVERT_BOOLEAN
        // );
        // settings.bind(
        //     "api-key",
        //     apiKeyEntry,
        //     "text",
        //     Gio.SettingsBindFlags.DEFAULT
        // );
        // autoGroup.add(apiKeyEntry);

        // Assistant branding switch
        const typeBranding = addSwitch(
            _("Assistant branding"),
            _("Use the official assistant branding"),
            assistantGroup,
            "assistant-branding",
            this.settings
        );

        this.settings.bind_with_mapping(
            "assistant",
            typeCombo,
            "selected",
            GObject.BindingFlags.DEFAULT,
            (value, variant) => {
                let assistant = variant.get_string()[0];
                for (let i = 0; i < ASSISTANTS.length; i++) {
                    if (assistant == ASSISTANTS[i].name) {
                        // Very ugly hack to set the selection of the ComboRow, value is not a GValue which can be set as described in the docs...
                        setTimeout(() => {
                            typeCombo.set_selected(i);
                            serviceAddressEntry.visible = ASSISTANTS[i].uri;
                        }, 50);
                        break;
                    }
                }
                return true;
            },
            (value, expected_type) => {
                serviceAddressEntry.visible = ASSISTANTS[value].uri;
                return GLib.Variant.new_string(ASSISTANTS[value].name);
            }
        );

        // Settings group
        const settingsGroup = new Adw.PreferencesGroup({
            title: _("Settings"),
            description: _(
                "You can change some default behavior and integrations"
            ),
        });
        page.add(settingsGroup);

        // Assistant hotkey switch
        const useHotkeySwitch = addSwitch(
            _("Hotkey"),
            _("Enable hotkey to open the assistant view"),
            settingsGroup,
            "use-shortcut",
            this.settings
        );

        // Assistant hotkey config
        let hotKeyRow = new Adw.ActionRow({
            title: _("Key combination"),
            subtitle: _("Key combination to toggle the shortcuts overview"),
        });
        this.settings.bind(
            "use-shortcut",
            hotKeyRow,
            "visible",
            Gio.SettingsBindFlags.DEFAULT
        );
        hotKeyRow.set_tooltip_text(
            _("Hotkey can be changed if Super + Alt L is already used")
        );
        const shortcutLabel = new Gtk.ShortcutLabel({
            disabled_text: _("Select a hotkey"),
            accelerator: this.settings.get_strv("assistant-shortcut")[0],
            valign: Gtk.Align.CENTER,
            halign: Gtk.Align.CENTER,
        });
        this.settings.connect("changed::assistant-shortcut", () => {
            shortcutLabel.set_accelerator(
                this.settings.get_strv("assistant-shortcut")[0]
            );
        });
        hotKeyRow.connect("activated", () => {
            const controller = new Gtk.EventControllerKey();
            const content = new Adw.StatusPage({
                title: _("New hotkey"),
                icon_name: "preferences-desktop-keyboard-shortcuts-symbolic",
            });
            const editor = new Adw.Window({
                modal: true,
                transient_for: page.get_root(),
                hide_on_close: true,
                width_request: 320,
                height_request: 240,
                resizable: false,
                content,
            });
            editor.add_controller(controller);
            controller.connect("key-pressed", (_, keyval, keycode, state) => {
                let mask = state & Gtk.accelerator_get_default_mod_mask();
                mask &= ~Gdk.ModifierType.LOCK_MASK;
                if (!mask && keyval === Gdk.KEY_Escape) {
                    editor.close();
                    return Gdk.EVENT_STOP;
                }
                this.settings.set_strv("assistant-shortcut", [
                    Gtk.accelerator_name_with_keycode(
                        null,
                        keyval,
                        keycode,
                        mask
                    ),
                ]);
                editor.destroy();
                return Gdk.EVENT_STOP;
            });
            editor.present();
        });
        hotKeyRow.add_suffix(shortcutLabel);
        hotKeyRow.activatable_widget = shortcutLabel;
        settingsGroup.add(hotKeyRow);

        // Assistant auto start switch
        const autoStartSwitch = addSwitch(
            _("Auto start"),
            _("Start the assistant view automatically"),
            settingsGroup,
            "auto-start",
            this.settings
        );

        // Assistant window menu switch
        const windowMenuSwitch = addSwitch(
            _("Window menu"),
            _("Show the assistant prompts in the window context menus"),
            settingsGroup,
            "window-menu",
            this.settings
        );

        // MCP group
        const mcpGroup = new Adw.PreferencesGroup({
            title: _("MCP"),
            description: _(
                "You can enable a MCP server to control your shell (Experimental)"
            ),
        });
        page.add(mcpGroup);

        // MCP server switch
        const mcpServerSwitch = addSwitch(
            _("MCP server"),
            _("Enable local shell MCP server"),
            mcpGroup,
            "mcp-server",
            this.settings
        );

        // MCP server port entry
        const mcpServerPortEntry = new Adw.ActionRow({
            title: _("MCP server port"),
            subtitle: _("Port to run the MCP server on"),
        });
        const mcpServerPortInput = new Gtk.SpinButton({
            valign: Gtk.Align.CENTER,
            orientation: Gtk.Orientation.HORIZONTAL,
            numeric: true,
            adjustment: new Gtk.Adjustment({
                lower: 1024,
                upper: 49151,
                step_increment: 1,
                value: this.settings.get_int("mcp-server-port"),
            }),
        });
        mcpServerPortEntry.add_suffix(mcpServerPortInput);
        mcpServerPortEntry.activatable_widget = mcpServerPortInput;
        mcpGroup.add(mcpServerPortEntry);
        this.settings.bind(
            "mcp-server-port",
            mcpServerPortInput,
            "value",
            Gio.SettingsBindFlags.DEFAULT
        );
        this.settings.bind(
            "mcp-server",
            mcpServerPortEntry,
            "visible",
            Gio.SettingsBindFlags.DEFAULT
        );

        // MCP server key entry
        const mcpServerAPIKeyEntry = addEntry(
            _("MCP server API key"),
            _("API key to authorize access to the MCP server"),
            mcpGroup,
            "mcp-server-key",
            this.settings
        );
        this.settings.bind(
            "mcp-server",
            mcpServerAPIKeyEntry,
            "visible",
            Gio.SettingsBindFlags.DEFAULT
        );

        // Prompt group
        const promptGroup = new Adw.PreferencesGroup({
            title: _("Prompts"),
            description: _(
                "You can change the default prompts added to the clipboard and selected text"
            ),
        });
        page.add(promptGroup);

        // Assistant window menu switch
        const promptPopupSwitch = addSwitch(
            _("Popup assistant"),
            _(
                "Show assistant on prompt, leaving it hidden is useful when enabling reading the responses outloud"
            ),
            promptGroup,
            "assistant-popup",
            this.settings
        );

        // Explanation prompt entry
        const explainPromptEntry = addEntry(
            _("Explanation prompt"),
            _("Explanation prompt used to prefix the applicable menu item"),
            promptGroup,
            "explain-prompt",
            this.settings
        );

        // Explanation prompt entry
        const summarizePromptEntry = addEntry(
            _("Summarization prompt"),
            _("Summarization prompt used to prefix the applicable menu item"),
            promptGroup,
            "summarize-prompt",
            this.settings
        );

        // Explanation prompt entry
        const translatePromptEntry = addEntry(
            _("Translation prompt"),
            _("Translation prompt used to prefix the applicable menu item"),
            promptGroup,
            "translate-prompt",
            this.settings
        );
    }

    showAbout() {
        const about_window = new Adw.AboutWindow({
            transient_for: this._window,
            modal: true,
            "application-icon": "application",
        });
        about_window.set_application_name(_("AI Assistant"));
        about_window.set_version(`${this.metadata.version}`);
        about_window.set_developer_name("2nv2u");
        about_window.set_issue_url(this.metadata.url + "/issues");
        about_window.set_website(this.metadata.url);
        about_window.set_license_type(Gtk.License.GPL_3_0);
        about_window.set_copyright(_("copyright") + " © 2025 2nv2u");
        about_window.show();
    }
}
