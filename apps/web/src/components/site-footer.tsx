import Link from "next/link";
import { CONTACT_DISCORD, PRIVACY_PATH, TERMS_PATH } from "@/lib/site-info";
import { cn } from "@/lib/utils";

/** The footer on every page: the privacy and terms pages, and where Beta feedback goes (#145). */
export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 text-xs text-muted-foreground">
        <Link href={PRIVACY_PATH} className="underline-offset-4 hover:underline">
          Privacy
        </Link>
        <Link href={TERMS_PATH} className="underline-offset-4 hover:underline">
          Terms
        </Link>
        <p className="sm:ml-auto">
          Beta feedback: message <strong className="font-medium text-foreground">{CONTACT_DISCORD}</strong> on
          Discord
        </p>
      </div>
    </footer>
  );
}

/** The line under a sign-in prompt that points at the terms and privacy policy. */
export function SignInAgreement({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      By signing in, you agree to the{" "}
      <Link href={TERMS_PATH} className="underline underline-offset-4">
        Terms
      </Link>{" "}
      and{" "}
      <Link href={PRIVACY_PATH} className="underline underline-offset-4">
        Privacy policy
      </Link>
      .
    </p>
  );
}
