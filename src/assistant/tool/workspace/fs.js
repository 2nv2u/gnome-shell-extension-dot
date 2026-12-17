/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The workspace family's file layer: the path confined to the chat's folder, how it
// reads in an answer, the folder's plumbing and the search's matching; WorkspaceTools holds one.

import Gio from "gi://Gio";
import GLib from "gi://GLib";

const LOG_PREFIX = "dot-tools-workspace:";

// What the folder is called **in an answer**: `/`, never the real path, a model shown
// it carries the uuid into commands; the log keeps the real.
export const WORKSPACE_LABEL = "/";

// The characters one grep line is cut to, the cap is on the answer, not the search.
const GREP_LINE_WIDTH = 200;

export class WorkspaceFs {
  // The chat's workspace folder, from the tool table (ChatStore.workspaceDir).
  constructor(root) {
    this._root = root;
  }

  // The root itself, for the one tool that clears the folder rather than a path in it.
  get root() {
    return this._root;
  }

  // -- staying inside the folder --

  // The path as a file under the root, or null when it leaves: built from the
  // segments and checked as written, the kernel resolves `../../etc/passwd` for you.
  resolve(path, allowRoot = false) {
    const text = String(path ?? "").trim();
    if (text.startsWith("~")) {
      return null;
    }
    const kept = [];
    for (const part of text.split("/")) {
      if (!part || part === ".") {
        continue;
      }
      if (part === "..") {
        if (!kept.length) {
          return null; // above the workspace root
        }
        kept.pop();
        continue;
      }
      kept.push(part);
    }
    if (!kept.length) {
      return allowRoot ? this._root : null;
    }
    return Gio.File.new_for_path(
      GLib.build_filenamev([this._root.get_path(), ...kept]),
    );
  }

  // The way out no string check sees, a symlink inside pointing elsewhere: every
  // step is queried without following it, top down.
  escapes(file) {
    const rootPath = this._root.get_path();
    const path = file.get_path();
    if (path === null || rootPath === null) {
      return true; // not a path on disk: nothing here can be confined
    }
    if (path === rootPath) {
      return false; // the workspace itself
    }
    const base = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
    if (!path.startsWith(base)) {
      return true; // not under the root at all
    }
    let walked = rootPath.endsWith("/") ? rootPath.slice(0, -1) : rootPath;
    for (const part of path.slice(base.length).split("/")) {
      if (!part) {
        continue;
      }
      walked = `${walked}/${part}`;
      try {
        const info = Gio.File.new_for_path(walked).query_info(
          "standard::type",
          Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
          null,
        );
        if (info.get_file_type() === Gio.FileType.SYMBOLIC_LINK) {
          return true;
        }
      } catch (e) {
        return false; // nothing there yet, so nothing here follows anything
      }
    }
    return false;
  }

  // How a path reads in an answer: from the workspace's own root, built from the
  // segments, `./notes//todo.md` answers with the name the listing gave.
  shown(path) {
    const kept = [];
    for (const part of String(path ?? "")
      .trim()
      .split("/")) {
      if (!part || part === "." || part === "..") {
        continue;
      }
      kept.push(part);
    }
    return kept.length ? `/${kept.join("/")}` : WORKSPACE_LABEL;
  }

  // The model's own words, for the one answer that must quote them: a refusal names
  // the path it turned down, not a tidied version of it.
  asked(path) {
    return String(path ?? "").trim() || WORKSPACE_LABEL;
  }

  refused(path) {
    console.warn(
      LOG_PREFIX,
      `refused a path outside the workspace: ${JSON.stringify(path ?? "")}`,
    );
    // Names the boundary without handing over an absolute path, and says what was
    // wrong: the root is `/`, the path was the machine's or through a link.
    return (
      `Error: '${this.asked(path)}' is outside the workspace, these tools only ` +
      `reach the chat's workspace, whose root is \`${WORKSPACE_LABEL}\`. Write the ` +
      "path from that root, like `/notes/todo.md`; a link inside the workspace is " +
      "never followed."
    );
  }

  // -- the folder plumbing --

  // One folder's entries, sorted by name. `NOFOLLOW_SYMLINKS` is not a performance
  // note: following a link deletes whatever it points at.
  static children(directory) {
    const rows = [];
    let enumerator = null;
    try {
      enumerator = directory.enumerate_children(
        "standard::name,standard::type,standard::size,time::modified",
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        null,
      );
      for (;;) {
        const info = enumerator.next_file(null);
        if (!info) {
          break;
        }
        rows.push({
          name: info.get_name(),
          type: WorkspaceFs.typeOf(info),
          size: info.get_size(),
          modified: GLib.DateTime.new_from_unix_local(
            info.get_modification_time(),
          ).format("%Y-%m-%d %H:%M"),
        });
      }
      enumerator.close(null);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `could not list ${directory.get_path()}:`,
        e.message,
      );
    }
    rows.sort((a, b) => (a.name > b.name ? 1 : -1));
    return rows;
  }

  // `dir`, `file` or `link`, NOFOLLOW makes a link report its own type, not its
  // target's, which is what lets `list` mark it, `_walk` skip it, `remove` name it.
  static typeOf(info) {
    const type = info.get_file_type();
    if (type === Gio.FileType.DIRECTORY) {
      return "dir";
    }
    return type === Gio.FileType.SYMBOLIC_LINK ? "link" : "file";
  }

  // Every file under `directory`, depth-first and sorted, as `{file, rel}`, `rel`
  // relative to the walk's start; a link is neither walked nor read.
  static walk(directory, prefix, rows) {
    for (const row of WorkspaceFs.children(directory)) {
      const file = directory.get_child(row.name);
      const rel = prefix ? `${prefix}/${row.name}` : row.name;
      if (row.type === "dir") {
        WorkspaceFs.walk(file, rel, rows);
      } else if (row.type !== "link") {
        rows.push({ file: file, rel: rel });
      }
    }
    return rows;
  }

  // How much is inside a folder, the number `workspace_remove` says it deleted.
  static count(directory) {
    let total = 0;
    for (const row of WorkspaceFs.children(directory)) {
      total += 1;
      if (row.type === "dir") {
        total += WorkspaceFs.count(directory.get_child(row.name));
      }
    }
    return total;
  }

  static removeAll(file) {
    if (
      file
        .query_info(
          "standard::type",
          Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
          null,
        )
        .get_file_type() === Gio.FileType.DIRECTORY
    ) {
      for (const child of WorkspaceFs.children(file)) {
        WorkspaceFs.removeAll(file.get_child(child.name));
      }
    }
    file.delete(null);
  }

  // -- what a search matches --

  // The pattern as a regex, plus whether it had to be plain text, `foo(` means text
  // far more often than a broken expression, so an invalid one is searched literally.
  static pattern(text, ignoreCase) {
    const flags = ignoreCase ? "i" : "";
    try {
      return { re: new RegExp(text, flags), literal: false };
    } catch (e) {
      return {
        re: new RegExp(WorkspaceFs.literal(text), flags),
        literal: true,
      };
    }
  }

  // Plain text as a pattern: every regex character escaped. `RegExp.escape` is newer
  // than the engine this runs on, so the set is written out.
  static literal(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // The `name` filter, on ripgrep's `-g` rule: no `/` matches the file's own name, a
  // `/` the path from where the search started, `*.md` any depth, `notes/*` one.
  static globMatch(rel, glob) {
    const target = glob.includes("/")
      ? rel
      : rel.slice(rel.lastIndexOf("/") + 1);
    const parts = [];
    let i = 0;
    while (i < glob.length) {
      const ch = glob[i];
      if (ch === "*") {
        let stars = 0;
        while (glob[i] === "*") {
          stars += 1;
          i += 1;
        }
        if (stars === 1) {
          parts.push("[^/]*"); // one name, whatever it holds
        } else if (glob[i] === "/") {
          i += 1;
          parts.push("(?:[^/]+/)*"); // `**/` spans any number of folders
        } else {
          parts.push(".*");
        }
        continue;
      }
      if (ch === "?") {
        parts.push("[^/]");
        i += 1;
        continue;
      }
      parts.push(ch === "/" ? "/" : WorkspaceFs.literal(ch));
      i += 1;
    }
    return new RegExp(`^${parts.join("")}$`).test(target);
  }

  // One matching line as the answer prints it: the `\r` of a CRLF file and trailing
  // spaces go, and the cut keeps minified JSON from being the whole answer.
  static shownLine(line) {
    const text = line.replace(/\s+$/, "");
    return text.length <= GREP_LINE_WIDTH
      ? text
      : `${text.slice(0, GREP_LINE_WIDTH)} …`;
  }
}
