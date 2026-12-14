"use client";

import {
  descriptionImageReferences,
  largestImageSize,
  MAX_DESCRIPTION_IMAGES,
  MAX_IMAGE_BYTES,
  TOO_MANY_DESCRIPTION_IMAGES,
} from "@tournamentarc/shared";
import { Bold, Heading, ImagePlus, Italic, Link as LinkIcon, List, ListOrdered, Table } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type ComponentType,
  type DragEvent,
} from "react";
import { uploadImageAction } from "@/app/image-actions";
import { failureMessage } from "@/lib/operations/messages";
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

/** What the picker offers: what the server accepts (ADR-0006). It decides by decoding, not by this. */
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";

/** The alt text a new image starts with, selected so typing replaces it. */
const ALT_PLACEHOLDER = "Describe the image";

const textarea =
  "min-h-40 w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30";

const isImage = (file: File) => file.type.startsWith("image/");

/**
 * A Markdown editor: a Write tab (textarea plus a toolbar for heading, bold, italic, lists, link, table
 * and Insert image; images can also be pasted or dropped into the text) and a Preview tab that renders with `MarkdownContent`, the same renderer the public pages use.
 * Shows a character count against `maxLength`. `id` is the textarea's id, so a `<Label htmlFor={id}>`
 * labels it. Used for Event and Tournament descriptions.
 *
 * An image is uploaded as soon as it's picked (kind `DESCRIPTION`, ADR-0006) and `![alt](/img/<id>/<size>)`
 * is put in at the cursor with the alt text selected. The image stays unused until the description is
 * saved; one that never is gets cleaned up after 7 days.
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
  const picker = useRef<HTMLInputElement>(null);
  // The latest text, for an upload that finishes after the User has typed on.
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);
  const [uploading, setUploading] = useState(0);
  const [imageError, setImageError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const edit = pending.current;
    if (!edit) return;
    pending.current = null;
    const el = ref.current;
    // The Preview tab is showing: there's no textarea to select in.
    if (!el) return;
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

  async function insertImages(files: File[]) {
    const el = ref.current;
    let at = el ? el.selectionStart : latest.current.length;
    setImageError(null);
    for (const file of files) {
      if (descriptionImageReferences(latest.current).length >= MAX_DESCRIPTION_IMAGES) {
        setImageError(TOO_MANY_DESCRIPTION_IMAGES);
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        setImageError(
          `${file.name || "That image"} is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
        );
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.set("kind", "DESCRIPTION");
        form.set("file", file);
        const result = await uploadImageAction(form);
        if (!result.ok) {
          setImageError(failureMessage(result.error));
          continue;
        }
        const url = result.value.urls[largestImageSize("DESCRIPTION")]!;
        const text = latest.current;
        const position = Math.min(at, text.length);
        const before = text.slice(0, position);
        const after = text.slice(position);
        const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
        const trail = after === "" || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
        const markdown = `${lead}![${ALT_PLACEHOLDER}](${url})${trail}`;
        const next = before + markdown + after;
        if (next.length > maxLength) {
          setImageError("There's no room for the image in the description. Make the text shorter first.");
          continue;
        }
        const altStart = before.length + lead.length + 2;
        pending.current = { value: next, start: altStart, end: altStart + ALT_PLACEHOLDER.length };
        at = before.length + markdown.length;
        onChange(next);
      } catch {
        setImageError(failureMessage({ kind: "NetworkError" }));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...e.clipboardData.files].filter(isImage);
    // Spreadsheets and documents copy text along with a picture of it: that paste is the text.
    if (files.length === 0 || e.clipboardData.types.includes("text/plain")) return;
    e.preventDefault();
    void insertImages(files);
  }

  function onDrop(e: DragEvent<HTMLTextAreaElement>) {
    const files = [...e.dataTransfer.files].filter(isImage);
    if (files.length === 0) return;
    e.preventDefault();
    // Goes in at the cursor, not where it was dropped: browsers don't say where in the text that is.
    void insertImages(files);
  }

  const tooManyImages = descriptionImageReferences(value).length > MAX_DESCRIPTION_IMAGES;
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
          <Button
            type="button"
            variant="outline"
            size="icon"
            title="Insert image"
            aria-label="Insert image"
            disabled={uploading > 0}
            onClick={() => picker.current?.click()}
          >
            <ImagePlus aria-hidden />
          </Button>
          <input
            ref={picker}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            hidden
            aria-label="Choose images to insert"
            data-testid="markdown-image-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length > 0) void insertImages(files);
            }}
          />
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
          onPaste={onPaste}
          onDragOver={(e) => {
            if ([...e.dataTransfer.items].some((i) => i.kind === "file")) e.preventDefault();
          }}
          onDrop={onDrop}
        />
        {uploading > 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            Uploading {uploading === 1 ? "image" : `${uploading} images`}...
          </p>
        )}
        {tooManyImages && !imageError && (
          <p role="alert" className="text-sm text-destructive">
            {TOO_MANY_DESCRIPTION_IMAGES}
          </p>
        )}
        {imageError && (
          <p role="alert" className="text-sm text-destructive">
            {imageError}
          </p>
        )}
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
          Markdown: headings, bold, italic, lists, links, tables and images (up to {MAX_DESCRIPTION_IMAGES}:
          use the image button, or paste or drop one). HTML isn&apos;t shown.
        </span>
        <span className={nearLimit ? "text-destructive" : undefined}>
          {value.length} / {maxLength}
        </span>
      </p>
    </Tabs>
  );
}
