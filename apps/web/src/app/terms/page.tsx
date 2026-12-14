import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { CONTACT_DISCORD, PRIVACY_PATH } from "@/lib/site-info";

// The terms of use for the beta (#145). Their wording is the site owner's: change it only with them,
// and update POLICIES_UPDATED when it changes.

export const metadata: Metadata = { title: "Terms of use" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of use">
      <p>
        TournamentArc is in beta. It&apos;s run by one person in Canada, <strong>{CONTACT_DISCORD}</strong> on
        Discord. By using it you agree to these terms.
      </p>

      <h2>It&apos;s a beta</h2>
      <ul>
        <li>
          TournamentArc is provided as it is, with no guarantees. It might go down, break or lose data,
          including in the middle of a Tournament. There are no backups yet, so lost data may not come back.
          Keep your own record of anything that matters.
        </li>
        <li>Features can change or be removed at any time.</li>
        <li>
          <strong>Data may be reset.</strong> Tournaments, results and accounts might be wiped during the
          beta. When possible, the site will say so first.
        </li>
        <li>The beta can end at any time.</li>
      </ul>

      <h2>Your account</h2>
      <ul>
        <li>
          You sign in with Discord. You must be at least 13 and follow{" "}
          <a href="https://discord.com/terms" rel="noopener noreferrer">
            Discord&apos;s terms
          </a>
          .
        </li>
        <li>You&apos;re responsible for what&apos;s done with your account.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>Don&apos;t use TournamentArc to:</p>
      <ul>
        <li>
          post anything illegal, hateful, harassing, sexually explicit or threatening, including in
          Tournament, Event or Player names
        </li>
        <li>pretend to be someone else, or enter people who haven&apos;t agreed to be entered</li>
        <li>spam, or create Tournaments or Events that aren&apos;t real</li>
        <li>
          try to break, overload or get around the limits of the site, or reach data that isn&apos;t yours
        </li>
      </ul>
      <p>Each account can create 100 Tournaments and Events in any 24 hours.</p>

      <h2>Taking things down</h2>
      <p>
        Any Tournament or Event that breaks these terms can be taken down without warning. Accounts used to
        break them can lose access, and sign-up can be closed if the beta is abused.
      </p>

      <h2>What you put in</h2>
      <p>
        You own what you put into TournamentArc. You let TournamentArc store it and show it as the site works:
        for example, a Published Tournament&apos;s names and results can be seen by anyone with the link.
      </p>

      <h2>Liability</h2>
      <p>
        As far as the law allows, the person who runs TournamentArc isn&apos;t liable for any loss that comes
        from using TournamentArc, including lost data and lost or disrupted Tournaments.
      </p>

      <h2>Privacy</h2>
      <p>
        What&apos;s kept about you, and how to have it deleted, is covered in the{" "}
        <Link href={PRIVACY_PATH}>privacy policy</Link>.
      </p>

      <h2>Changes and contact</h2>
      <p>These terms can change. The new version is posted here with a new date.</p>
      <p>
        Questions, feedback or reports of abuse go to <strong>{CONTACT_DISCORD}</strong> on Discord.
      </p>
      <p>These terms are governed by the laws of Alberta and of Canada.</p>
    </LegalPage>
  );
}
