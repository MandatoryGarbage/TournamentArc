import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { isSiteAdmin } from "@/server/titles";
import {
  takeDownEventAction,
  takeDownTournamentAction,
  lookUpTakeDownTargetAction,
} from "../../take-down-actions";
import { takeDownImageAction } from "../../image-actions";
import { TakeDownPage } from "./take-down-page";

export const metadata: Metadata = { title: "Take down", robots: { index: false } };
export const dynamic = "force-dynamic";

// `/admin/take-down` (ADR-0005, ADR-0006): a site admin pastes a link or a slug and takes down what it
// points to, Published or not. Anyone else, signed in or not, gets the normal 404, so the page doesn't
// reveal that it exists.
export default async function TakeDownRoute() {
  const user = await getCurrentUser();
  if (!user || !(await isSiteAdmin(getDb(), user.id))) notFound();
  return (
    <TakeDownPage
      actions={{
        lookUp: lookUpTakeDownTargetAction,
        tournament: takeDownTournamentAction,
        event: takeDownEventAction,
        image: takeDownImageAction,
      }}
    />
  );
}
