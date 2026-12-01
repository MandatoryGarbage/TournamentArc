/** One box in a tree drawing, with the boxes drawn feeding into it from the left. */
export interface TreeNode {
  key: string;
  /** Keys of the nodes that feed this one, top first. Keys that aren't nodes are ignored. */
  feeders: readonly string[];
}

/**
 * Works out each node's row in a compact tree drawing (a row is one box tall, rows run from 0).
 *
 * The roots (nodes that feed nothing) are drawn top to bottom in the order given. Walking each
 * root's feeders top first, every node without feeders takes the next free row, and every other
 * node sits midway between its first and last feeder. So a Participant with a Bye, who has no Match
 * feeding their slot, leaves no empty row behind, and a Match fed by just one other Match lines up
 * with it.
 */
export function treeRows(nodes: readonly TreeNode[]): Map<string, number> {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const fed = new Set(nodes.flatMap((n) => n.feeders.filter((f) => byKey.has(f) && f !== n.key)));
  const rows = new Map<string, number>();
  const visiting = new Set<string>();
  let next = 0;

  const place = (node: TreeNode): number => {
    const known = rows.get(node.key);
    if (known !== undefined) return known;
    visiting.add(node.key);
    const feeders = [...new Set(node.feeders)].flatMap((f) => {
      const feeder = byKey.get(f);
      return feeder && !visiting.has(f) ? [place(feeder)] : [];
    });
    visiting.delete(node.key);
    const row = feeders.length === 0 ? next++ : (feeders[0]! + feeders[feeders.length - 1]!) / 2;
    rows.set(node.key, row);
    return row;
  };

  for (const node of nodes) if (!fed.has(node.key)) place(node);
  // Only a cycle leaves nodes unplaced, which a Bracket never has. Place them anyway.
  for (const node of nodes) place(node);
  return rows;
}
