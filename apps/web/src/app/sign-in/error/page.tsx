import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SignInAgreement } from "@/components/site-footer";
import { CLOSED_BETA_ERROR } from "@/server/auth/config";

// Where a failed Discord sign-in lands (errorCallbackURL in server/auth/routes.ts), with ?error=
// naming why. The one that matters during the closed beta (ADR-0004): the person's Discord account
// isn't on BETA_ALLOWED_DISCORD_IDS, so no User was created.

export const metadata = { title: "Sign-in" };

export default async function SignInErrorPage({ searchParams }: PageProps<"/sign-in/error">) {
  const { error } = await searchParams;
  const closedBeta = error === CLOSED_BETA_ERROR;

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={1}>
            {closedBeta ? "TournamentArc is in a closed beta" : "Couldn't sign you in"}
          </CardTitle>
          <CardDescription>
            {closedBeta
              ? "Only invited people can create an account right now. Your Discord account isn't on the list, so nothing was created. Published Tournaments are still open to everyone."
              : "Something went wrong signing in with Discord. Try again."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Link href="/" className="text-sm underline underline-offset-4">
            Back to the home page
          </Link>
          <SignInAgreement />
        </CardContent>
      </Card>
    </main>
  );
}
