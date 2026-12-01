import { loadStagePage } from "../route-data";
import { PoolView } from "../stage-view";

// The Pool page (ui-core spec §4, §7.2): the Pool by its label, or else its number.

export default async function PoolPageRoute({ params }: PageProps<"/t/[tournament]/[stage]/[pool]">) {
  const { tournament, stage, pool } = await params;
  return <PoolView view={await loadStagePage({ tournament, stage, pool })} />;
}
