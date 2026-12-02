"use client";

import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  createContext,
  useContext,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Dialog, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** Tailwind's `md`: from here up a panel is a centered dialog, below it a bottom sheet. */
export const DESKTOP_QUERY = "(min-width: 768px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Whether the window is desktop width (768px and up). `false` on the server and before hydration. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
}

/**
 * Set by a panel's contents that are kept mounted but not shown (the Match behind a Participant
 * opened from it): their title and description render as plain text, so the dialog is labelled by
 * what's showing.
 */
const PanelInactive = createContext(false);
export const PanelInactiveProvider = PanelInactive.Provider;

/**
 * A staff panel (ui-core spec §6.4, §6.6): a bottom sheet on a phone, a centered dialog from 768px
 * up. It's one dialog either way, restyled at the breakpoint, so resizing the window while it's open
 * keeps whatever was entered in it. Esc, the backdrop and ✕ close it, focus stays inside while it's
 * open and goes back to what opened it on close.
 */
export function Panel({
  open,
  onClose,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const desktop = useIsDesktop();
  // Screens open a panel by setting an id, not through a DialogTrigger, so Radix has nothing to
  // return focus to: remember what had it when the panel opened.
  const returnFocus = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          data-slot="panel"
          data-layout={desktop ? "dialog" : "sheet"}
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (returnFocus.current?.isConnected) returnFocus.current.focus();
          }}
          className={cn(
            "fixed z-50 flex flex-col overflow-y-auto bg-background shadow-lg outline-none data-[state=closed]:animate-out data-[state=open]:animate-in",
            desktop
              ? "top-[50%] left-[50%] max-h-[85dvh] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] rounded-lg border duration-200 data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 sm:max-w-lg"
              : "inset-x-0 bottom-0 max-h-[90dvh] border-t transition ease-in-out data-[state=closed]:duration-300 data-[state=closed]:slide-out-to-bottom data-[state=open]:duration-500 data-[state=open]:slide-in-from-bottom",
            className,
          )}
        >
          {children}
          <DialogPrimitive.Close className="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

export function PanelHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-header"
      className={cn("flex flex-col gap-1.5 p-4 md:px-6 md:pt-6", className)}
      {...props}
    />
  );
}

/** The panel's title, which labels the dialog. Plain text in contents that aren't showing. */
export function PanelTitle({ className, ...props }: ComponentProps<typeof DialogTitle>) {
  const inactive = useContext(PanelInactive);
  const classes = cn("text-base leading-normal font-semibold text-foreground md:text-lg", className);
  if (inactive) return <h2 className={classes}>{props.children}</h2>;
  return <DialogTitle className={classes} {...props} />;
}

export function PanelDescription({ className, ...props }: ComponentProps<typeof DialogDescription>) {
  const inactive = useContext(PanelInactive);
  if (inactive) return <p className={cn("text-sm text-muted-foreground", className)}>{props.children}</p>;
  return <DialogDescription className={className} {...props} />;
}

/** Everything under the header. */
export function PanelBody({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="panel-body" className={cn("space-y-4 px-4 pb-6 md:px-6", className)} {...props} />;
}

/**
 * A row of actions: full width on a phone, where they're big tap targets, and aligned right in the
 * dialog, where that's where actions read naturally.
 */
export function PanelActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-actions"
      className={cn(
        "grid auto-cols-fr grid-flow-col gap-3 md:flex md:flex-row-reverse md:flex-wrap md:justify-start md:[&>*]:w-auto",
        className,
      )}
      {...props}
    />
  );
}
