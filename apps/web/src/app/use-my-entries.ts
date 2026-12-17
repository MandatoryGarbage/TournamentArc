"use client";

import type { MyEntries, MyEntriesInput } from "@tournamentarc/shared";
import { useCallback, useEffect, useState } from "react";
import { useLiveTick } from "@/components/live/live-context";
import type { ActionResult } from "@/lib/operations/result";

export type EntriesLoader = (input: MyEntriesInput) => Promise<ActionResult<MyEntries>>;

/** Who's looking: not known yet, nobody signed in, or their entry rows. */
export type Viewer = "loading" | "signed-out" | MyEntries;

/**
 * The signed-in Player's entry rows for a page (registration spec §5.1, §8), read from the server and
 * read again whenever the page's live updates say something changed, and after each action (`reload`).
 * The page itself renders the same for everyone, so who's looking is asked after load, like the header's
 * sign-in button. A read that fails once rows are showing keeps them: the rows only say "signed out"
 * when the server says nobody is signed in.
 */
export function useMyEntries(
  load: EntriesLoader,
  scope: MyEntriesInput,
): { viewer: Viewer; reload: () => void } {
  const tick = useLiveTick();
  const [viewer, setViewer] = useState<Viewer>("loading");
  const [version, setVersion] = useState(0);
  const scopeKey = JSON.stringify(scope);

  useEffect(() => {
    let current = true;
    void load(JSON.parse(scopeKey) as MyEntriesInput).then(
      (result) => {
        if (!current) return;
        if (result.ok) setViewer(result.value);
        else if (result.error.kind === "SignedOutError") setViewer("signed-out");
        else setViewer((was) => (was === "loading" ? "signed-out" : was));
      },
      () => {
        if (current) setViewer((was) => (was === "loading" ? "signed-out" : was));
      },
    );
    return () => {
      current = false;
    };
  }, [load, scopeKey, tick, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { viewer, reload };
}
