export type MarkdownFormat = "heading" | "bold" | "italic" | "bulleted" | "numbered" | "link" | "table";

export interface Edit {
  value: string;
  /** The selection after the edit. */
  start: number;
  end: number;
}

const TABLE = "| Column 1 | Column 2 |\n| --- | --- |\n| Cell | Cell |";

/** Start of the line containing `index`, and the end of the line containing `index`. */
function lineStart(value: string, index: number): number {
  return value.lastIndexOf("\n", index - 1) + 1;
}
function lineEnd(value: string, index: number): number {
  const i = value.indexOf("\n", index);
  return i === -1 ? value.length : i;
}

function wrap(value: string, start: number, end: number, mark: string, placeholder: string): Edit {
  const selected = value.slice(start, end) || placeholder;
  const next = value.slice(0, start) + mark + selected + mark + value.slice(end);
  return { value: next, start: start + mark.length, end: start + mark.length + selected.length };
}

/** Applies a toolbar action to the text between `start` and `end` (the textarea's selection). */
export function applyFormat(value: string, start: number, end: number, format: MarkdownFormat): Edit {
  switch (format) {
    case "bold":
      return wrap(value, start, end, "**", "bold text");
    case "italic":
      return wrap(value, start, end, "*", "italic text");
    case "link": {
      const label = value.slice(start, end) || "link text";
      const url = "https://";
      const next = `${value.slice(0, start)}[${label}](${url})${value.slice(end)}`;
      const urlStart = start + label.length + 3;
      return { value: next, start: urlStart, end: urlStart + url.length };
    }
    case "heading": {
      const from = lineStart(value, start);
      const line = value.slice(from, lineEnd(value, start));
      if (line.startsWith("## ")) return { value, start, end };
      const stripped = line.replace(/^#{1,6}\s+/, "");
      const next = `${value.slice(0, from)}## ${stripped}${value.slice(from + line.length)}`;
      return { value: next, start: from + 3, end: from + 3 + stripped.length };
    }
    case "bulleted":
    case "numbered": {
      const from = lineStart(value, start);
      const to = lineEnd(value, end > start && value[end - 1] === "\n" ? end - 1 : end);
      const lines = value.slice(from, to).split("\n");
      const prefixed = lines.map((l, i) => {
        const bare = l.replace(/^(\s*([-*+]|\d+\.)\s+)/, "");
        return (format === "bulleted" ? "- " : `${i + 1}. `) + bare;
      });
      const text = prefixed.join("\n");
      return { value: value.slice(0, from) + text + value.slice(to), start: from, end: from + text.length };
    }
    case "table": {
      const before = value.slice(0, end);
      const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      const after = value.slice(end);
      const tail = after === "" || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
      const next = before + lead + TABLE + tail + after;
      const tableStart = before.length + lead.length;
      return { value: next, start: tableStart, end: tableStart + TABLE.length };
    }
  }
}
