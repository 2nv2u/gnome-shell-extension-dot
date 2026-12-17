/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The chat's own workspace, a folder the assistant may read and write, and the
// only place its file tools reach; every path resolves inside it.

import GLib from "gi://GLib";
import Gio from "gi://Gio";

import { I18n } from "../../i18n.js";
import { NO_ARGS } from "../schema.js";
import { WorkspaceFs, WORKSPACE_LABEL } from "./fs.js";

const LOG_PREFIX = "dot-tools-workspace:";

// One `workspace_read` answer, in characters, past it the answer says how much came
// back and how to ask for the rest, instead of dumping the file into context.
const READ_LIMIT = 20000;

// One `workspace_write`, in bytes. A model that means to write a megabyte has
// usually mistaken its own repetition for content.
const WRITE_LIMIT = 1024 * 1024;

// One `workspace_grep` answer: this many lines, each cut to this many characters,
// the cap is on the answer, not the search; the tail says how many were left out.
const GREP_LIMIT = 200;

// How big a file `workspace_grep` reads: a grep runs on the main loop, so a bigger
// file is skipped, and a bad pattern ((a+)+) cannot freeze the window.
const GREP_FILE_BYTES = 256 * 1024;

export class WorkspaceTools {
  // The chat's workspace folder, from the tool table; the file layer (confined
  // paths, plumbing, matching) lives in fs.js, the tools call into it.
  constructor(root) {
    this.files = new WorkspaceFs(root);
  }

  // The rows the tool table consumes, these strings cost context every round, so
  // the scope and path form sit on the **parameter**, where the model composes them.
  definitions() {
    return [
      {
        name: "workspace_list",
        description:
          "List the chat's workspace folder: names, sizes and modification times, " +
          "as paths from its root. Pass a path to list a subfolder.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description:
                "Folder from the workspace's root; empty lists the root",
            },
          },
        },
        ask: [
          I18n._("Look in the workspace?"),
          I18n._("Dot wants to list the files in its own workspace folder."),
        ],
        handler: (args) => this.list(args.path),
      },
      {
        name: "workspace_read",
        description:
          "Read a text file from the chat's workspace folder; the answer is its " +
          "contents. Long files come back truncated with what was left out " +
          "said. To show a file to the user instead, use workspace_open.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description:
                "The file, from the workspace's root: `/notes/todo.md`",
            },
          },
          required: ["path"],
        },
        ask: [
          I18n._("Read a file from the workspace?"),
          I18n._(
            "Dot wants to read a file it keeps in its own workspace " +
              "folder.",
          ),
        ],
        handler: (args) => this.read(args.path),
      },
      {
        name: "workspace_open",
        description:
          "Show a file or folder of the chat's workspace to the user in their " +
          "desktop's default app. Nothing comes back, this does not read the " +
          "file: workspace_read answers with its contents. An empty path opens " +
          "the folder itself.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description:
                "File or folder from the workspace's root; empty opens the folder",
            },
          },
        },
        ask: [
          I18n._("Open a file on the desktop?"),
          I18n._(
            "Dot wants to open a file from its workspace folder in the " +
              "desktop's default app. It opens on your screen, Dot " +
              "does not read it.",
          ),
        ],
        handler: (args) => this.open(args.path),
      },
      {
        name: "workspace_grep",
        description:
          "Search the text files of the chat's workspace for a pattern and answer " +
          "with `/file:line: text` rows. The pattern is a JavaScript regular " +
          "expression; one that is not valid is searched literally and the " +
          "answer says so.",
        parameters: {
          type: "object",
          properties: {
            pattern: {
              type: "string",
              description: "What to look for, as a regular expression",
            },
            path: {
              type: "string",
              description:
                "File or folder from the workspace's root; empty searches it all",
            },
            name: {
              type: "string",
              description:
                "Only paths matching this pattern: `*.md`, `notes/*`",
            },
            ignore_case: {
              type: "boolean",
              description: "Match upper and lower case alike",
            },
          },
          required: ["pattern"],
        },
        ask: [
          I18n._("Search the workspace?"),
          I18n._(
            "Dot wants to read the files in its own workspace folder to " +
              "find a pattern.",
          ),
        ],
        handler: (args) =>
          this.grep(args.pattern, args.path, args.name, args.ignore_case),
      },
      {
        name: "workspace_write",
        description:
          "Write a text file into the chat's workspace folder, creating any folder " +
          "it needs. This replaces the file's whole content, not an append, not " +
          "an edit.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description:
                "The file, from the workspace's root: `/notes/todo.md`",
            },
            contents: {
              type: "string",
              description: "What the file should hold, in full",
            },
          },
          required: ["path", "contents"],
        },
        ask: [
          I18n._("Write a file in the workspace?"),
          I18n._("Dot wants to write a file in its own workspace folder."),
        ],
        handler: (args) => this.write(args.path, args.contents),
      },
      {
        name: "workspace_remove",
        description:
          "Remove one file or folder, with everything inside it, from the chat's " +
          "workspace. No undo.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "What to remove, from the workspace's root",
            },
          },
          required: ["path"],
        },
        ask: [
          I18n._("Delete a file from the workspace?"),
          I18n._(
            "Dot wants to delete one file or folder from its own " +
              "workspace folder.",
          ),
        ],
        handler: (args) => this.remove(args.path),
      },
      {
        name: "workspace_clear",
        description:
          "Empty the chat's workspace folder: every file and subfolder in it goes, " +
          "the folder stays. Takes no argument, one path at a time is " +
          "workspace_remove.",
        parameters: NO_ARGS,
        ask: [
          I18n._("Empty the workspace?"),
          I18n._(
            "Dot wants to delete everything it has written in its own " +
              "workspace folder. There is no undo.",
          ),
        ],
        handler: () => this.clear(),
      },
    ];
  }

  // -- the tools --

  list(path) {
    const where = this.files.resolve(path, true);
    if (where === null || this.files.escapes(where)) {
      return this.files.refused(path);
    }
    if (!where.query_exists(null)) {
      return `Error: no such folder: ${this.files.shown(path)}`;
    }
    const rows = WorkspaceFs.children(where);
    if (!rows.length) {
      return `${this.files.shown(path)} is empty`;
    }
    const lines = [`${this.files.shown(path)}: ${rows.length} item(s)`];
    for (const row of rows) {
      // `l` for a link: listed as an entry, marked because no tool here reads
      // through one, the mark tells the model why that path is refused.
      const mark = row.type === "dir" ? "d" : row.type === "link" ? "l" : " ";
      lines.push(
        `${mark} ${String(row.size).padStart(9)}  ${row.modified}  ${row.name}` +
          `${row.type === "dir" ? "/" : ""}`,
      );
    }
    return lines.join("\n");
  }

  read(path) {
    const where = this.files.resolve(path);
    if (where === null || this.files.escapes(where)) {
      return this.files.refused(path);
    }
    if (!where.query_exists(null)) {
      return `Error: no such file: ${this.files.shown(path)}`;
    }
    let bytes;
    try {
      const [, contents] = where.load_contents(null);
      bytes = contents.get_data ? contents.get_data() : contents;
    } catch (e) {
      return `Error: could not read ${this.files.shown(path)}: ${e.message}`;
    }
    let text;
    try {
      // fatal:true is what says whether this is text at all: a decoder that
      // replaces bad bytes hands the model U+FFFD and no hint it was binary.
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (e) {
      return `${this.files.shown(path)} is not text (${bytes.length} bytes)`;
    }
    if (text.length <= READ_LIMIT) {
      return text;
    }
    console.info(
      LOG_PREFIX,
      `${this.files.shown(path)} read truncated at ${READ_LIMIT} of ${text.length} chars`,
    );
    return (
      `${text.slice(0, READ_LIMIT)}\n\n[${text.length - READ_LIMIT} more ` +
      `characters left in ${this.files.shown(path)}, ${text.length} in all]`
    );
  }

  // The one tool that hands something *outside* the conversation: nothing comes
  // back, so every word says it, or the model keeps calling.
  open(path) {
    const where = this.files.resolve(path, true);
    if (where === null || this.files.escapes(where)) {
      return this.files.refused(path);
    }
    if (!where.query_exists(null)) {
      return `Error: no such file or folder: ${this.files.shown(path)}`;
    }
    try {
      // A file:// URI to the default handler, as the sidebar's button sends it; a
      // link is refused too, the handler follows one.
      Gio.AppInfo.launch_default_for_uri(where.get_uri(), null);
    } catch (e) {
      console.warn(
        LOG_PREFIX,
        `no handler for ${where.get_path()}:`,
        e.message,
      );
      return `Error: could not open ${this.files.shown(path)}: ${e.message}`;
    }
    console.info(
      LOG_PREFIX,
      `opened ${where.get_path()} in the desktop's default app`,
    );
    return (
      `opened ${this.files.shown(path)} on the user's desktop, nothing was read. ` +
      "To find out what a file holds, use workspace_read."
    );
  }

  grep(pattern, path, name, ignoreCase) {
    const text = String(pattern ?? "").trim();
    if (!text) {
      return "Error: workspace_grep needs a pattern";
    }
    const where = this.files.resolve(path, true);
    if (where === null || this.files.escapes(where)) {
      return this.files.refused(path);
    }
    if (!where.query_exists(null)) {
      return `Error: no such file or folder: ${this.files.shown(path)}`;
    }
    const wanted = WorkspaceFs.pattern(text, ignoreCase === true);
    const glob = String(name ?? "").trim();

    // A folder is walked, a file searched on its own, `path` says which half of the
    // workspace, nothing else about the search changes.
    let files = [];
    const isFolder =
      where
        .query_info("standard::type", Gio.FileQueryInfoFlags.NONE, null)
        .get_file_type() === Gio.FileType.DIRECTORY;
    if (isFolder) {
      WorkspaceFs.walk(where, "", files);
      if (glob) {
        files = files.filter((row) => WorkspaceFs.globMatch(row.rel, glob));
      }
    } else {
      // `rel` stays the internal form the glob matches (no leading slash); the row
      // prints it with the root back on, so the model can hand it straight back.
      files = [{ file: where, rel: this.files.shown(path).replace(/^\/+/, "") }];
    }

    const rows = [];
    const hitFiles = new Set();
    let matches = 0;
    let skipped = 0;
    for (const row of files) {
      let bytes;
      try {
        const info = row.file.query_info(
          "standard::size",
          Gio.FileQueryInfoFlags.NONE,
          null,
        );
        // Bounded: the search runs on the main loop, and a bad pattern is only
        // exponential in what it is run against.
        if (info.get_size() > GREP_FILE_BYTES) {
          skipped += 1;
          continue;
        }
        const [, contents] = row.file.load_contents(null);
        bytes = contents.get_data ? contents.get_data() : contents;
      } catch (e) {
        skipped += 1;
        continue;
      }
      let body;
      try {
        body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch (e) {
        skipped += 1; // not text, the same verdict workspace_read gives
        continue;
      }
      const lines = body.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (!wanted.re.test(lines[i])) {
          continue;
        }
        matches += 1;
        hitFiles.add(row.rel);
        if (rows.length < GREP_LIMIT) {
          rows.push(
            `/${row.rel}:${i + 1}: ${WorkspaceFs.shownLine(lines[i])}`,
          );
        }
      }
    }

    const notes = [];
    if (wanted.literal) {
      notes.push(
        "the pattern is not a valid regular expression, so it was searched for " +
          "as plain text",
      );
    }
    if (matches > rows.length) {
      notes.push(
        `${matches - rows.length} more match(es) left out, the answer is capped ` +
          `at ${GREP_LIMIT}; narrow the pattern or name a path`,
      );
    }
    if (skipped) {
      notes.push(
        `${skipped} file(s) skipped, not text, or over ${GREP_FILE_BYTES}`,
      );
    }
    if (!matches) {
      return (
        `no match for ${text} in ${this.files.shown(path)}, ${files.length} ` +
        `file(s) read${notes.length ? ` (${notes.join("; ")})` : ""}`
      );
    }
    console.info(
      LOG_PREFIX,
      `grep '${text}' in ${where.get_path()}: ${matches} match(es) in ` +
        `${hitFiles.size} file(s), ${rows.length} shown`,
    );
    return [
      `${this.files.shown(path)}, ${matches} match(es) in ${hitFiles.size} file(s)`,
      ...rows,
      ...(notes.length ? [`[${notes.join("; ")}]`] : []),
    ].join("\n");
  }

  write(path, contents) {
    const where = this.files.resolve(path);
    if (where === null || this.files.escapes(where)) {
      return this.files.refused(path);
    }
    const text = String(contents ?? "");
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > WRITE_LIMIT) {
      return (
        `Error: ${bytes.length} bytes is over the ${WRITE_LIMIT} byte limit of ` +
        "one workspace_write"
      );
    }
    try {
      const parent = where.get_parent();
      if (parent && !parent.query_exists(null)) {
        // make_directory_with_parents creates the whole path.
        parent.make_directory_with_parents(null);
      }
      const stream = where.create(
        Gio.FileCreateFlags.REPLACE_DESTINATION,
        null,
      );
      stream.write_bytes(new GLib.Bytes(bytes), null);
      stream.close(null);
    } catch (e) {
      return `Error: could not write ${this.files.shown(path)}: ${e.message}`;
    }
    console.info(
      LOG_PREFIX,
      `wrote ${bytes.length} bytes to ${where.get_path()}`,
    );
    return `wrote ${bytes.length} bytes to ${this.files.shown(path)}`;
  }

  remove(path) {
    const text = String(path ?? "").trim();
    if (!text || text === "." || text === "/") {
      // The whole workspace belongs to workspace_clear, an empty path is told which
      // of the two it means, not emptied (`/` names the same folder).
      return (
        "Error: workspace_remove needs a path, workspace_clear empties the whole " +
        "workspace"
      );
    }
    const where = this.files.resolve(path);
    // No link guard, unlike the other six: `_removeAll` queries NOFOLLOW, so a link
    // stays removable, refusing it would leave one thing `workspace_clear` alone.
    if (where === null) {
      return this.files.refused(path);
    }
    if (!where.query_exists(null)) {
      return `Error: no such file or folder: ${this.files.shown(path)}`;
    }
    let kind = "file";
    let inside = 0;
    try {
      // NOFOLLOW here too: a symlink goes as a link, so the answer cannot claim a
      // folder's worth of items went with it, and it names which of the three.
      const type = where
        .query_info(
          "standard::type",
          Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
          null,
        )
        .get_file_type();
      if (type === Gio.FileType.DIRECTORY) {
        kind = "folder";
        inside = WorkspaceFs.count(where);
      } else if (type === Gio.FileType.SYMBOLIC_LINK) {
        kind = "link";
      }
      WorkspaceFs.removeAll(where);
    } catch (e) {
      return `Error: could not remove ${this.files.shown(path)}: ${e.message}`;
    }
    console.info(
      LOG_PREFIX,
      `removed ${kind} ${where.get_path()}${inside ? ` (${inside} item(s))` : ""}`,
    );
    return (
      `removed ${kind} ${this.files.shown(path)}` +
      (inside ? `, ${inside} item(s) inside it` : "")
    );
  }

  clear() {
    if (!this.files.root.query_exists(null)) {
      return `${WORKSPACE_LABEL} is already empty`;
    }
    let removed = 0;
    try {
      for (const child of WorkspaceFs.children(this.files.root)) {
        WorkspaceFs.removeAll(this.files.root.get_child(child.name));
        removed += 1;
      }
    } catch (e) {
      return `Error: could not clear ${WORKSPACE_LABEL}: ${e.message}`;
    }
    console.info(
      LOG_PREFIX,
      `cleared the workspace: ${removed} item(s) out of ${this.files.root.get_path()}`,
    );
    return removed
      ? `emptied ${WORKSPACE_LABEL}, ${removed} item(s) at its top level`
      : `${WORKSPACE_LABEL} was already empty`;
  }
}
