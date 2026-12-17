import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * The red asterisk after a required field's label. It's decoration, drawn by CSS so it isn't part of the label's text: screen readers get "required" from
 * the input's own `required`, so the asterisk is hidden from them to avoid saying it twice.
 */
export function RequiredMark({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      aria-hidden="true"
      data-slot="required-mark"
      className={cn("ml-0.5 font-semibold text-destructive after:content-['*']", className)}
      {...props}
    />
  );
}

/** "* Required", at the top of a form that has any required field. */
export function RequiredNote({ className, ...props }: ComponentProps<"p">) {
  return (
    <p data-slot="required-note" className={cn("text-sm text-muted-foreground", className)} {...props}>
      <RequiredMark className="ml-0 mr-0.5" /> Required
    </p>
  );
}

/**
 * Why Submit is disabled, in text next to the button (never only the `title`). Renders nothing when
 * there's no reason. Give the button `aria-describedby={id}` so it's read with it.
 */
export function SubmitReason({
  id,
  reason,
  className,
}: {
  id: string;
  reason: string | null;
  className?: string;
}) {
  if (!reason) return null;
  return (
    <p id={id} data-slot="submit-reason" className={cn("text-sm text-muted-foreground", className)}>
      {reason}
    </p>
  );
}
