/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The user's MCP servers: their map, the dialog that adds and edits them, and the
// file that carries them in and out; the rows and reserved names stay with the page.

import Adw from "gi://Adw";

export class McpServers {
  constructor(page) {
    this.page = page;
  }

  // -- the servers ---------------------------------------------------------

  _mcpServers() {
    try {
      return JSON.parse(this.page.settings.get_string("mcp-servers")) || {};
    } catch (e) {
      return {};
    }
  }

  _saveMcpServers(servers) {
    // Any settings change restarts the extension (and the app), which
    // re-sends the server list in its initialize config.
    this.page.settings.set_string("mcp-servers", JSON.stringify(servers));
    this.page._buildMcpServers();
  }

  _addMcpServer() {
    this._mcpServerDialog(this.page._i18n._("Add server"), null, (name, url) => {
      // Only Streamable HTTP is implemented, so it is the only shape offered;
      // stdio rows stay readable in the list above, same JSON shape.
      const servers = this._mcpServers();
      servers[name] = { type: "remote", url, enabled: true };
      this._saveMcpServers(servers);
    });
  }

  // The name is the map's key, so this renames as well as re-addresses; everything
  // the row carried is copied, so editing a URL never drops an unseen field.
  _editMcpServer(oldName) {
    const server = this._mcpServers()[oldName];
    if (!server) return;

    this._mcpServerDialog(
      this.page._i18n._("MCP server"),
      { name: oldName, url: server.url || "" },
      (name, url) => {
        const current = this._mcpServers();
        const row = { ...current[oldName], type: "remote", url };
        if (name !== oldName) delete current[oldName];
        current[name] = row;
        this._saveMcpServers(current);
      },
    );
  }

  // One dialog for adding and editing: the same two fields, the button says which.
  // `server` is null when adding, the row's name and URL when editing.
  _mcpServerDialog(heading, server, onApply) {
    const { dialog, rows, error, accept } = this.page._formDialog(
      heading,
      server ? "emblem-ok-symbolic" : "list-add-symbolic",
      server ? this.page._i18n._("Save") : this.page._i18n._("Add"),
    );
    const oldName = server ? server.name : "";
    const nameRow = new Adw.EntryRow({ title: this.page._i18n._("Name") });
    const urlRow = new Adw.EntryRow({
      title: this.page._i18n._("URL, http://host/mcp or https://…"),
    });
    nameRow.set_text(oldName);
    urlRow.set_text(server ? server.url : "");
    rows.add(nameRow);
    rows.add(urlRow);

    const validate = () => {
      const named = nameRow.get_text().trim().length > 0;
      const targeted = urlRow.get_text().trim().length > 0;
      accept.set_sensitive(named && targeted);
    };
    for (const row of [nameRow, urlRow]) {
      row.connect("changed", validate);
    }
    // Live from the first frame: both fields open filled.
    validate();

    accept.connect("clicked", () => {
      const name = nameRow.get_text().trim();
      const url = urlRow.get_text().trim();
      if (name !== oldName && name in this._mcpServers()) {
        error.set_label(this.page._i18n._("A server with that name already exists"));
        return;
      }
      // A server called `gnome` would have its tools listed inside the GNOME
      // Shell row, refusing the name is cheaper than untangling that.
      if (this.page._isBuiltinName(name)) {
        error.set_label(this.page._i18n._("That name belongs to Dot's own tools"));
        return;
      }
      dialog.close();
      onApply(name, url);
    });
    dialog.present();
  }

  // -- export / import -----------------------------------------------------

  _exportMcpServers() {
    this.page._saveJsonFile(
      this.page._i18n._("Export MCP servers"),
      "dot-mcp-servers.json",
      {
        extension: "dot@gnome.2nv2u.com",
        kind: "mcp-servers",
        version: 1,
        servers: this._mcpServers(),
      },
    );
  }

  _importMcpServers() {
    this.page._openJsonFile(this.page._i18n._("Import MCP servers"), (doc) => {
      const servers = this._parseServersDoc(doc);
      if (servers === null) {
        this.page._configError(
          this.page._i18n._("That file is not a server list"),
          new Error(this.page._i18n._("Expected a map of MCP servers.")),
        );
        return;
      }
      const count = Object.keys(servers).length;
      this.page._confirmReplace(
        this.page._i18n._("Replace the current MCP servers?"),
        this.page._i18n
          ._(
            "%d %s in this file will replace the ones set now. This cannot be " +
              "undone.",
          )
          .format(
            count,
            count === 1 ? this.page._i18n._("server") : this.page._i18n._("servers"),
          ),
        () => this._saveMcpServers(servers),
      );
    });
  }

  // This extension's `{kind: "mcp-servers", servers: {…}}` or a bare object; a
  // foreign tag or a list is refused, so it cannot overwrite the servers.
  _parseServersDoc(doc) {
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
    if (doc.kind !== undefined) {
      if (doc.kind !== "mcp-servers") return null;
      const map = doc.servers;
      return map && typeof map === "object" && !Array.isArray(map) ? map : null;
    }
    return doc;
  }
}
