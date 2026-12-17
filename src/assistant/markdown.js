/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Markdown → Pango markup for the chat bubbles: everything is escaped first, so model
// output can never inject markup, and an unclosed fence renders as code to the end.

import GLib from "gi://GLib";

export class Markdown {
  static HEADING_SIZES = {
    1: "x-large",
    2: "large",
    3: "large",
    4: "medium",
    5: "medium",
    6: "small",
  };

  static escape(text) {
    return GLib.markup_escape_text(text, -1);
  }

  // Inline spans, the input must already be markup-escaped.
  static inline(text) {
    let out = text;
    // Code spans first: their content is protected from the other rules.
    out = out.replace(/`([^`\n]+)`/g, "<tt>$1</tt>");
    out = out.replace(/\*\*\*(.+?)\*\*\*/g, "<b><i>$1</i></b>");
    out = out.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    out = out.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, "<i>$1</i>");
    out = out.replace(/(?<!\w)__([^_\n]+)__(?!\w)/g, "<b>$1</b>");
    out = out.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "<i>$1</i>");
    out = out.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
    return out;
  }

  static inlineEsc(raw) {
    return Markdown.inline(Markdown.escape(raw));
  }

  // The blocks an answer is drawn from, in order, Pango has no tables, so a table's
  // cells go to widgets instead; always at least one block.
  static blocks(text) {
    const lines = (text || "").split("\n");
    const out = [];
    let run = [];
    let inCode = false;

    // Blank lines at a block's edges are the gap between blocks, and the table's
    // own margins are that gap already; inside a run they are the answer's spacing.
    const flush = () => {
      while (run.length && run[0] === "") {
        run.shift();
      }
      while (run.length && run[run.length - 1] === "") {
        run.pop();
      }
      if (run.length) {
        out.push({ kind: "text", markup: run.join("\n") });
      }
      run = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\s+$/, "");
      if (line.replace(/^\s+/, "").startsWith("```")) {
        inCode = !inCode;
        continue; // the fence markers themselves are dropped
      }
      if (inCode) {
        run.push(`<tt>${Markdown.escape(line)}</tt>`);
        continue;
      }
      const stripped = line.trim();
      if (!stripped) {
        run.push("");
        continue;
      }
      // A table is a block: it consumes its header, its rule and its rows.
      const table = Markdown._table(lines, i);
      if (table !== null) {
        flush();
        out.push({ kind: "table", rows: table.rows });
        i = table.next - 1;
        continue;
      }
      // Preserve nesting indent (lists inside lists).
      const indent = " ".repeat(line.length - line.replace(/^\s+/, "").length);

      const heading = stripped.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const size = Markdown.HEADING_SIZES[heading[1].length];
        run.push(
          `<span weight="bold" size="${size}">${Markdown.inlineEsc(heading[2])}</span>`,
        );
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(stripped)) {
        run.push('<span foreground="#777">────────</span>');
        continue;
      }
      if (stripped.startsWith(">")) {
        run.push(
          `<i>▏ ${Markdown.inlineEsc(stripped.slice(1).trimStart())}</i>`,
        );
        continue;
      }
      const bullet = stripped.match(/^[-*+]\s+(.*)$/);
      if (bullet) {
        run.push(`${indent}• ${Markdown.inlineEsc(bullet[1])}`);
        continue;
      }
      run.push(`${indent}${Markdown.inlineEsc(stripped)}`);
    }
    flush();
    if (!out.length) {
      out.push({ kind: "text", markup: "" });
    }
    return out;
  }

  // One markup string for the whole answer, tables padded into monospace columns:
  // the bubble's fallback when the table's widgets cannot be built.
  static toPango(text) {
    return Markdown.blocks(text)
      .map((block) =>
        block.kind === "table"
          ? Markdown.tableMarkup(block.rows)
          : block.markup,
      )
      .join("\n");
  }

  // The same table as monospace columns padded to each column's widest cell,
  // the alignment is what makes it read as one.
  static tableMarkup(rows) {
    const grid = Markdown._square(rows);
    const widths = [];
    for (let column = 0; column < grid[0].length; column++) {
      // Width of the text as it renders, not of the source: `**bold**` is four
      // characters shorter than it looks in the model's output.
      widths.push(
        Math.max(
          ...grid.map((row) => Markdown.strip(row[column] || "").length),
        ),
      );
    }
    const render = (row) =>
      `<tt>${row
        .map((cell, column) => {
          const plain = (cell || "").trim();
          const pad = " ".repeat(
            Math.max(0, widths[column] - Markdown.strip(plain).length),
          );
          return `${Markdown.inlineEsc(plain)}${pad}`;
        })
        .join(" | ")
        .replace(/\s+$/, "")}</tt>`;
    const body = [render(grid[0])];
    // The rule keeps the same column boundaries as the rows, so the grid reads
    // as a grid, " + " sits exactly where the " | " of a row does.
    body.push(
      `<tt>${widths
        .map((width) => "-".repeat(Math.max(1, width)))
        .join(" + ")}</tt>`,
    );
    for (const row of grid.slice(1)) {
      body.push(render(row));
    }
    return body.join("\n");
  }

  // Every row occupies every column, or the grid skews on a short one. Returns a
  // copy: the caller's rows are the parsed source and never rewritten here.
  static _square(rows) {
    const columns = Math.max(...rows.map((row) => row.length));
    return rows.map((row) => {
      const cells = row.slice();
      while (cells.length < columns) {
        cells.push("");
      }
      return cells;
    });
  }

  // A markdown table as its cells, header first, then the body rows, or null when
  // this is not a table; {rows, next}, `next` the first line after the table.
  static _table(lines, start) {
    const header = Markdown._row(lines[start]);
    const rule = Markdown._row(lines[start + 1]);
    if (header === null || rule === null || !Markdown._isRule(rule)) {
      return null;
    }
    const rows = [header];
    let next = start + 2;
    while (next < lines.length) {
      const row = Markdown._row(lines[next]);
      if (row === null) {
        break;
      }
      rows.push(row);
      next += 1;
    }
    return { rows, next };
  }

  // One row split into cells, or null when the line is not a table row.
  static _row(line) {
    if (line === undefined || !line.trim().includes("|")) {
      return null;
    }
    let body = line.trim();
    if (body.startsWith("|")) {
      body = body.slice(1);
    }
    if (body.endsWith("|")) {
      body = body.slice(0, -1);
    }
    return body.split("|").map((cell) => cell.trim());
  }

  // The |---|:--:| line under a header (the alignment colons are accepted and
  // ignored, every column is left aligned).
  static _isRule(cells) {
    return (
      cells.length > 0 &&
      cells.every((cell) => /^:?-{1,}:?$/.test(cell.replace(/\s/g, "")))
    );
  }

  // Plain text for TTS: the markup characters go away, the words stay.
  static strip(text) {
    let out = text || "";
    // A table read aloud: the |---| rule disappears and a row becomes a phrase.
    out = out.replace(/^\s*\|?[\s:|-]*\|[\s:|-]*\|?\s*$/gm, " ");
    out = out.replace(
      /^\s*\|(.+)\|\s*$/gm,
      (_m, body) => ` ${body.split("|").join(", ")} `,
    );
    out = out.replace(/```[\s\S]*?```/g, " ");
    out = out.replace(/`([^`\n]+)`/g, "$1");
    out = out.replace(/\*\*\*(.+?)\*\*\*/g, "$1");
    out = out.replace(/\*\*(.+?)\*\*/g, "$1");
    out = out.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, "$1");
    out = out.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "$1");
    out = out.replace(/~~([^~\n]+)~~/g, "$1");
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1");
    out = out.replace(/^\s{0,3}#{1,6}\s+/gm, "");
    out = out.replace(/^\s*[-*+]\s+/gm, "");
    out = out.replace(/^\s*>\s?/gm, "");
    return out.replace(/[ \t]+/g, " ").trim();
  }
}
