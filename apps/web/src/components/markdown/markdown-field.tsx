"use client";

import { Bold, Heading, Italic, Link as LinkIcon, List, ListOrdered, Table } from "lucide-react";
import { useLayoutEffect, useRef, type ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MarkdownContent } from "./markdown-content";
import { applyFormat, type Edit, type MarkdownFormat } from "./markdown-format";

const TOOLS: { format: MarkdownFormat; label: string; Icon: ComponentType<{ "aria-hidden"?: boolean }> }[] = [
  { format: "heading", label: "Heading", Icon: Heading },
  { format: "bold", label: "Bold", Icon: Bold },
  { format: "italic", label: "Italic", Icon: Italic },
  { format: "bulleted", label: "Bulleted list", Icon: List },
  { format: "numbered", label: "Numbered list", Icon: ListOrdered },
  { format: "link", label: "Link", Icon: LinkIcon },
  { format: "table", label: "Table", Icon: Table },
];

const textarea =
  "min-h-40 w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30";

/**
 * A Markdown editor: a Write tab (textarea plus a toolbar for heading, bold, italic, lists, link and
 * table) and a Preview tab that renders with `MarkdownContent`, the same renderer the public pages use.
 * Shows a character count against `maxLength`. `id` is the textarea's id, so a `<Label htmlFor={id}>`
 * labels it. Used for Event descriptions; Tournament descriptions can reuse it.
 */
export function MarkdownField({
  id,
  value,
  onChange,
  maxLength,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // A toolbar edit sets the selection once React has put the new value in the textarea.
  const pending = useRef<Edit | null>(null);

  useLayoutEffect(() => {
    const edit = pending.current;
    const el = ref.current;
    if (!edit || !el) return;
    pending.current = null;
    el.focus();
    el.setSelectionRange(edit.start, edit.end);
  }, [value]);

  function format(kind: MarkdownFormat) {
    const el = ref.current;
    if (!el) return;
    const edit = applyFormat(value, el.selectionStart, el.selectionEnd, kind);
    if (edit.value === value || edit.value.length > maxLength) return;
    pending.current = edit;
    onChange(edit.value);
  }

  const nearLimit = value.length >= maxLength * 0.9;

  return (
    <Tabs defaultValue="write" className="gap-2">
      <TabsList>
        <TabsTrigger value="write">Write</TabsTrigger>
        <TabsTrigger value="preview">Preview</TabsTrigger>
      </TabsList>

      <TabsContent value="write" className="flex flex-col gap-2">
        <div role="toolbar" aria-label="Formatting" className="flex flex-wrap gap-1">
          {TOOLS.map(({ format: kind, label, Icon }) => (
            <Button
              key={kind}
              type="button"
              variant="outline"
              size="icon"
              title={label}
              aria-label={label}
              onClick={() => format(kind)}
            >
              <Icon aria-hidden />
            </Button>
          ))}
        </div>
        <textarea
          id={id}
          ref={ref}
          className={textarea}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-describedby={`${id}-help`}
          onChange={(e) => onChange(e.target.value)}
        />
      </TabsContent>

      <TabsContent value="preview" className="min-h-40 rounded-md border bg-card px-3 py-2">
        {value.trim() ? (
          <MarkdownContent>{value}</MarkdownContent>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing to preview.</p>
        )}
      </TabsContent>

      <p id={`${id}-help`} className="flex flex-wrap justify-between gap-x-4 text-sm text-muted-foreground">
        <span>
          Markdown: headings, bold, italic, lists, links and tables. Images and HTML aren&apos;t shown.
        </span>
        <span className={nearLimit ? "text-destructive" : undefined}>
          {value.length} / {maxLength}
        </span>
      </p>
    </Tabs>
  );
}
