"use client";

import { useId, useState } from "react";
import { normalizeTitleName, type CreateTitleInput } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";

export interface TitleOption {
  id: string;
  name: string;
}

/**
 * The Title field of the Create Tournament form (spec §5.1): type to filter the list of Titles and
 * pick one. A site admin who types a name nothing matches is offered to add it. Matching ignores
 * case, accents, spacing and punctuation ("tekken8" finds "Tekken 8"), the same way the server
 * refuses a duplicate, so a near-duplicate is never offered as new.
 */
export function TitlePicker({
  id,
  titles,
  value,
  onChange,
  canCreate,
  createTitle,
}: {
  id: string;
  titles: TitleOption[];
  /** The picked Title's id, or "" for none. */
  value: string;
  onChange: (titleId: string) => void;
  canCreate: boolean;
  /** The Server Action that adds a Title, passed in so tests can fake it. */
  createTitle: (input: CreateTitleInput) => Promise<ActionResult<TitleOption>>;
}) {
  const listId = useId();
  const [added, setAdded] = useState<TitleOption[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const all = [...titles, ...added.filter((a) => !titles.some((t) => t.id === a.id))].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const wanted = normalizeTitleName(query);
  const matches = wanted === "" ? all : all.filter((t) => normalizeTitleName(t.name).includes(wanted));
  const exact = wanted === "" ? null : (all.find((t) => normalizeTitleName(t.name) === wanted) ?? null);
  const canAdd = canCreate && query.trim() !== "" && wanted !== "" && exact === null;
  // The options in the list: the matching Titles, then "Add" when it's offered.
  const optionCount = matches.length + (canAdd ? 1 : 0);

  const { state, run, retry, saving } = useOperation(createTitle, {
    onSaved: (title) => {
      setAdded((list) => [...list, title]);
      pick(title);
    },
  });

  function pick(title: TitleOption) {
    setQuery(title.name);
    setOpen(false);
    onChange(title.id);
  }

  function add() {
    if (!canAdd || saving) return;
    void run({ name: query.trim() }).then((result) => {
      // A Title like it was added in the meantime, or the list was out of date: use that one.
      if (!result.ok && result.error.kind === "TitleExistsError") {
        const existing = result.error.title;
        setAdded((list) => [...list, existing]);
        pick(existing);
      }
    });
  }

  function choose(index: number) {
    const title = matches[index];
    if (title) pick(title);
    else add();
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        <Input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && optionCount > 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          placeholder="Search for a Title"
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            // Leaving the field with exactly a Title's name picks it.
            if (exact && exact.id !== value) onChange(exact.id);
          }}
          onChange={(e) => {
            const text = e.target.value;
            setQuery(text);
            setOpen(true);
            setActive(0);
            const same = all.find((t) => normalizeTitleName(t.name) === normalizeTitleName(text));
            onChange(text.trim() !== "" && same ? same.id : "");
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.min(i + 1, Math.max(optionCount - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && open && optionCount > 0) {
              e.preventDefault();
              choose(active);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Titles"
            className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {matches.map((title, i) => (
              <li
                key={title.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={title.id === value}
                className={cn(
                  "cursor-pointer rounded-sm px-2 py-1.5 text-sm",
                  i === active && "bg-accent text-accent-foreground",
                )}
                // Keep focus in the field, so picking doesn't blur it first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(title)}
              >
                {title.name}
              </li>
            ))}
            {canAdd && (
              <li
                id={`${listId}-${matches.length}`}
                role="option"
                aria-selected={false}
                className={cn(
                  "cursor-pointer rounded-sm px-2 py-1.5 text-sm font-medium",
                  active === matches.length && "bg-accent text-accent-foreground",
                )}
                onMouseDown={(e) => e.preventDefault()}
                onClick={add}
              >
                Add &quot;{query.trim()}&quot; as a new Title
              </li>
            )}
            {matches.length === 0 && !canAdd && (
              <li className="px-2 py-1.5 text-sm text-muted-foreground">
                {canCreate || query.trim() === ""
                  ? "No Titles yet."
                  : "No Title matches. Ask a site admin to add it."}
              </li>
            )}
          </ul>
        )}
      </div>
      <SaveStatus state={state} onRetry={retry} savedLabel="Title added" />
    </div>
  );
}
