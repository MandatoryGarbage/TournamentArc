import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { CONTACT_DISCORD, TERMS_PATH } from "@/lib/site-info";

// The privacy policy (#145). Its wording is the site owner's: change it only with them, and update
// POLICIES_UPDATED when it changes.

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        TournamentArc is in beta. It&apos;s run by one person in Canada, <strong>{CONTACT_DISCORD}</strong> on
        Discord. This page explains what TournamentArc keeps about you, why it keeps it, who can see it, and
        how to get it deleted.
      </p>

      <h2>What&apos;s kept</h2>
      <p>
        <strong>When you sign in with Discord</strong>, Discord sends TournamentArc your:
      </p>
      <ul>
        <li>Discord display name</li>
        <li>Discord user ID</li>
        <li>profile picture (avatar)</li>
        <li>email address</li>
      </ul>
      <p>
        <strong>If you upload your own avatar</strong>, TournamentArc keeps the picture instead of using your
        Discord one. It&apos;s cropped by you, re-encoded as a smaller image, and all of its metadata (such as
        the camera and where a photo was taken) is removed. The original file isn&apos;t kept. Anyone can see
        an avatar by its link. Removing it, or deleting your account, stops it being shown straight away, and
        the files are deleted from storage within about a week.
      </p>
      <p>
        <strong>If you add pictures to a Tournament or Event</strong> (a banner, a logo or an image in a
        description), TournamentArc keeps them, along with which account uploaded each one. As with avatars,
        they&apos;re re-encoded with all of their metadata removed, and the original file isn&apos;t kept.
        Anyone who has an image&apos;s link can see it, even while the Tournament or Event is Unpublished. A
        banner or logo that&apos;s replaced or removed stops being shown straight away and is deleted from
        storage within about a week. An image taken out of a description is deleted within about two weeks.
      </p>
      <p>
        TournamentArc doesn&apos;t send email. Discord includes your email address when you sign in, and
        it&apos;s stored with your account, but nothing uses it.
      </p>
      <p>
        <strong>While you&apos;re signed in</strong>, your session stores your IP address and your
        browser&apos;s user agent (the name and version of your browser and operating system). They help keep
        your account secure.
      </p>
      <p>
        <strong>When you use the site</strong>, it keeps what you and other people put into it: Tournaments
        and Events, Players and the names they&apos;re entered under, who has registered and checked in,
        Seeds, Match results, and who runs each Tournament.
      </p>
      <p>
        <strong>When something breaks</strong>, an error report goes to Sentry, an error-tracking service.
        It&apos;s set up not to include personal details such as your name, email address or IP address.
      </p>
      <p>
        TournamentArc doesn&apos;t use advertising, analytics or tracking cookies. The only cookie is the one
        that keeps you signed in.
      </p>

      <h2>Why</h2>
      <ul>
        <li>Your Discord details let you sign in and show who you are on the site.</li>
        <li>Your session details keep your account secure.</li>
        <li>Tournament data is the point of the site: running brackets and showing their results.</li>
        <li>Error reports help fix bugs.</li>
      </ul>
      <p>Your information isn&apos;t sold or shared for marketing.</p>

      <h2>Who can see what</h2>
      <ul>
        <li>
          A <strong>Published</strong> Tournament or Event can be seen by anyone with the link, signed in or
          not. That includes its Players&apos; names, Seeds, the Bracket and every result.
        </li>
        <li>
          An <strong>Unpublished</strong> Tournament or Event can only be seen by the people running it. Its
          images are the exception: anyone with an image&apos;s link can see it.
        </li>
        <li>
          Your email address, IP address and session details are never shown to anyone. Only the person who
          runs TournamentArc can see them, in the database.
        </li>
        <li>
          Pages are kept out of search engines during the beta, but anyone you or others share a link with can
          open a Published Tournament.
        </li>
      </ul>

      <h2>Where it&apos;s stored</h2>
      <p>
        The site, its database and uploaded images are hosted by Railway. Railway, Discord and Sentry may
        store and process data outside Canada, including in the United States, where it&apos;s subject to the
        laws of that country.
      </p>

      <h2>How long it&apos;s kept</h2>
      <ul>
        <li>
          Your account and Tournament data are kept until you ask for your account to be deleted, or until the
          data is reset during the beta (see the <Link href={TERMS_PATH}>terms</Link>).
        </li>
        <li>A session ends after about a week without use, or when you sign out.</li>
      </ul>

      <h2>Deleting your account and your other rights</h2>
      <p>
        To delete your account, message <strong>{CONTACT_DISCORD}</strong> on Discord. It&apos;s done by hand,
        usually within 30 days.
      </p>
      <p>
        Deleting your account removes your Discord details, email address and sessions. Your results stay in
        the Brackets you played in, because a Bracket can&apos;t lose people partway through, but they&apos;re
        no longer linked to your account. If you&apos;d like your name taken off them as well, say so when you
        ask.
      </p>
      <p>
        Banners, logos and description images you added to a Tournament or Event stay with it when your
        account is deleted. Deleting a Tournament or Event doesn&apos;t delete its banner or logo from
        storage. If you&apos;d like any of these removed, say so when you ask.
      </p>
      <p>You can also ask, the same way, to see what&apos;s kept about you or to have something corrected.</p>
      <p>
        If you&apos;re not happy with how your information is handled, message{" "}
        <strong>{CONTACT_DISCORD}</strong> first. You can also complain to the{" "}
        <a href="https://www.priv.gc.ca/" rel="noopener noreferrer">
          Office of the Privacy Commissioner of Canada
        </a>
        .
      </p>

      <h2>Age</h2>
      <p>You must be at least 13 to use TournamentArc, which is the same as Discord&apos;s minimum age.</p>

      <h2>Changes</h2>
      <p>
        If this policy changes, the new version is posted here with a new date. If a change affects how your
        information is used, the site will say so before it takes effect.
      </p>
    </LegalPage>
  );
}
