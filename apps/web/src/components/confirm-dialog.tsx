"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";

/**
 * The confirmation for Unpublish, Publish and Delete of a Tournament or an Event (ui-core spec §5.2,
 * §5.3; events spec §2.3, §2.5). A simple confirm is a title, what will happen and two buttons. For
 * the strong one that can't be undone from the app, `typeToConfirm` adds a field where the name has
 * to be typed before the confirm button works.
 *
 * The caller keeps `open` and runs the operation from `onConfirm`; `status` shows its save state
 * inside the dialog. `busy` locks the dialog while it runs.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = false,
  typeToConfirm,
  busy = false,
  status,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  /** The name that has to be typed to confirm, and what to call it in the field's label. */
  typeToConfirm?: { value: string; label: string };
  busy?: boolean;
  status?: ReactNode;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  const reasonId = useId();
  const allowed = !typeToConfirm || typed === typeToConfirm.value;
  const reason = allowed ? null : "Type the name exactly to continue";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (allowed && !busy) onConfirm();
  }

  function change(next: boolean) {
    if (busy) return;
    onOpenChange(next);
    if (!next) setTyped("");
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription asChild>
              <div className="flex flex-col gap-2">{description}</div>
            </DialogDescription>
          </DialogHeader>
          {typeToConfirm && (
            <div className="flex flex-col gap-1.5">
              <RequiredNote />
              <Label htmlFor="confirm-dialog-name" required>
                {typeToConfirm.label}
              </Label>
              <Input
                id="confirm-dialog-name"
                required
                value={typed}
                autoComplete="off"
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          )}
          {status}
          <SubmitReason id={reasonId} reason={reason} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => change(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              disabled={!allowed || busy}
              aria-describedby={reasonId}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
