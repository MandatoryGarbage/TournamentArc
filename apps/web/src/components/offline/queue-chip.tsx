"use client";

import { AlertTriangleIcon, CloudOffIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { signInHref } from "@/lib/auth/return-path";
import { cn } from "@/lib/utils";
import { useOfflineState } from "./offline-reporting";
import { QueueList } from "./queue-list";

// The counter chip (ui-core §6.9): "N not sent" on every `manage` screen while reports wait. Opens
// the Queue list. When the session ended, it says so and offers sign-in without leaving the page.

/**
 * Sign-in that doesn't leave the page. Discord's OAuth can't run in an iframe, so it opens in a
 * popup; the queue is sent again when the popup closes, when this window gets focus back, or when
 * the Organizer says they've signed in.
 */
function useSignInAgain(resume: () => unknown, active: boolean) {
  const popup = useRef<Window | null>(null);
  const [waiting, setWaiting] = useState(false);

  const listening = waiting && active;
  useEffect(() => {
    if (!listening) return;
    const done = () => {
      setWaiting(false);
      void resume();
    };
    const timer = setInterval(() => {
      if (popup.current?.closed) done();
    }, 500);
    window.addEventListener("focus", done);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", done);
    };
  }, [listening, resume]);

  return {
    waiting: listening,
    open() {
      // Back to the site root afterwards: the popup is only there to set the session cookie.
      const url = signInHref("/");
      popup.current = window.open(url, "tournamentarc-sign-in", "popup,width=520,height=720");
      popup.current ??= window.open(url, "_blank");
      setWaiting(true);
    },
    signedIn() {
      setWaiting(false);
      void resume();
    },
  };
}

export function QueueChip({ className }: { className?: string }) {
  const offline = useOfflineState();
  const [open, setOpen] = useState(false);
  const paused = offline?.paused ?? null;
  const signIn = useSignInAgain(() => offline?.resume(), paused !== null);
  if (!offline || offline.counts.notSent === 0) return null;
  const { notSent, conflict } = offline.counts;
  const reports = (n: number) => `${n} ${n === 1 ? "report" : "reports"}`;
  const text = paused
    ? paused.otherUser
      ? `Signed in as someone else. Sign in as ${paused.owner} to send ${reports(paused.count)}.`
      : `Sign in again to send ${reports(paused.count)}`
    : offline.resultsPaused
      ? `${notSent} held, results paused until Published`
      : `${notSent} not sent`;
  const warn = paused !== null || conflict > 0;

  return (
    <>
      <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
        <button
          type="button"
          data-offline-chip
          data-state={paused ? "paused" : conflict > 0 ? "conflict" : "queued"}
          aria-haspopup="dialog"
          aria-label={`${text}${conflict > 0 ? `, ${conflict} in conflict` : ""}. Open the list`}
          onClick={() => setOpen(true)}
          className={cn(
            "inline-flex min-h-8 items-center gap-1.5 rounded-full border border-dashed px-3 py-0.5 text-xs font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            warn
              ? "border-destructive bg-destructive/10 text-destructive"
              : "provisional-surface text-foreground",
          )}
        >
          {warn ? (
            <AlertTriangleIcon aria-hidden className="size-3.5" />
          ) : (
            <CloudOffIcon aria-hidden className="size-3.5" />
          )}
          <span aria-live="polite" aria-atomic>
            {text}
            {conflict > 0 && !paused ? ` · ${conflict} in conflict` : ""}
          </span>
        </button>
        {paused && (
          <>
            <Button type="button" size="sm" onClick={signIn.open}>
              Sign in
            </Button>
            {signIn.waiting && (
              <Button type="button" size="sm" variant="outline" onClick={signIn.signedIn}>
                I&apos;ve signed in
              </Button>
            )}
          </>
        )}
      </span>
      <QueueList open={open} onClose={() => setOpen(false)} />
    </>
  );
}
