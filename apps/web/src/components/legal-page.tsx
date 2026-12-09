import type { ReactNode } from "react";
import { POLICIES_UPDATED } from "@/lib/site-info";

// The layout the privacy and terms pages share: a readable column of plain prose. The styles reach
// the headings, paragraphs, lists and links inside, so the pages are written as ordinary elements.

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main
      className={[
        "mx-auto flex max-w-2xl flex-col gap-4 px-4 py-6 text-sm leading-relaxed sm:py-8",
        "[&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold",
        "[&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1 [&_ul]:pl-5",
        "[&_a]:underline [&_a]:underline-offset-4",
      ].join(" ")}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="text-muted-foreground">Last updated: {POLICIES_UPDATED}</p>
      </header>
      {children}
    </main>
  );
}
