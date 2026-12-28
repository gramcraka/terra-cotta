import {
  compatible,
  pairContainers,
  pairIdentical,
  pairKeys,
  pairRoots,
  pairSimilar,
  pairUniqueContent,
  pairWithinParents,
  type MatchContext,
  type Pass,
} from "./passes.ts";
import { defaultSignals, score, type Side, type Signal } from "./signals.ts";
import { indexTree } from "./tree.ts";
import type { Matcher, Pair, TreeSnapshot } from "./types.ts";

export const defaultPasses: Pass[] = [
  pairRoots,
  pairKeys,
  pairIdentical,
  pairUniqueContent,
  pairContainers,
  pairWithinParents,
  pairSimilar(),
  // Leaves paired just now can settle containers that had too little to go on.
  pairContainers,
  pairWithinParents,
];

export interface LayeredOptions {
  passes?: Pass[];
  signals?: Signal[];
  threshold?: number;
}

/** The default: certain pairs first, then guesses that build on them. */
export function layeredMatcher({
  passes = defaultPasses,
  signals = defaultSignals,
  threshold = 0.65,
}: LayeredOptions = {}): Matcher {
  return (fromTree, toTree) => {
    const pairs: Pair[] = [];
    let reason = "";
    const ctx: MatchContext = {
      from: side(fromTree),
      to: side(toTree),
      signals,
      threshold,
      fromPartner: new Int32Array(fromTree.nodes.length).fill(-1),
      toPartner: new Int32Array(toTree.nodes.length).fill(-1),
      pair(from, to, s) {
        if (ctx.fromPartner[from] >= 0 || ctx.toPartner[to] >= 0) return;
        ctx.fromPartner[from] = to;
        ctx.toPartner[to] = from;
        pairs.push({ from, to, score: s, reason });
      },
    };
    for (const pass of passes) {
      reason = pass.name;
      pass.run(ctx);
    }
    return pairs;
  };
}

/** Only what the author marked with a key or id, as the View Transitions API works. */
export const keysOnlyMatcher: Matcher = layeredMatcher({ passes: [pairRoots, pairKeys] });

/** Same place in the tree and same tag, as frameworks compare children without keys. */
export const positionalMatcher: Matcher = (from, to) => {
  const pairs: Pair[] = [];
  const a = indexTree(from).children;
  const b = indexTree(to).children;
  const visit = (i: number, j: number) => {
    pairs.push({ from: i, to: j, score: 1, reason: "position" });
    for (let k = 0; k < Math.min(a[i].length, b[j].length); k++) {
      const x = from.nodes[a[i][k]];
      const y = to.nodes[b[j][k]];
      if (x.tag === y.tag && x.kind === y.kind) visit(x.index, y.index);
    }
  };
  visit(0, 0);
  return pairs;
};

/**
 * Scores every pair of nodes and finds the assignment with the highest total
 * (Hungarian algorithm). Its cost grows with the cube of the node count. It is
 * here to measure the default against, not to ship.
 */
export function exhaustiveMatcher({ signals = defaultSignals, threshold = 0.65 } = {}): Matcher {
  return (fromTree, toTree) => {
    const from = side(fromTree);
    const to = side(toTree);
    const swap = fromTree.nodes.length > toTree.nodes.length;
    const rows = swap ? toTree.nodes : fromTree.nodes;
    const cols = swap ? fromTree.nodes : toTree.nodes;
    const scores = rows.map((r) =>
      Float64Array.from(cols, (c) => {
        const [a, b] = swap ? [c, r] : [r, c];
        const s = compatible(a, b) ? score(signals, a, b, from, to) : 0;
        return s >= threshold ? s : 0;
      }),
    );
    const pairs: Pair[] = [];
    assign(scores, cols.length).forEach((c, r) => {
      const s = scores[r][c];
      if (s > 0) pairs.push({ from: swap ? c : r, to: swap ? r : c, score: s, reason: "exhaustive" });
    });
    return pairs;
  };
}

/** For each row, the column that maximises the total. Needs rows <= columns. */
function assign(scores: Float64Array[], m: number): Int32Array {
  const n = scores.length;
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const rowOf = new Int32Array(m + 1);
  const way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    rowOf[0] = i;
    let j0 = 0;
    const min = new Float64Array(m + 1).fill(Infinity);
    const used = new Uint8Array(m + 1);
    do {
      used[j0] = 1;
      const i0 = rowOf[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cost = -scores[i0 - 1][j - 1] - u[i0] - v[j];
        if (cost < min[j]) {
          min[j] = cost;
          way[j] = j0;
        }
        if (min[j] < delta) {
          delta = min[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[rowOf[j]] += delta;
          v[j] -= delta;
        } else min[j] -= delta;
      }
      j0 = j1;
    } while (rowOf[j0] !== 0);
    while (j0) {
      rowOf[j0] = rowOf[way[j0]];
      j0 = way[j0];
    }
  }
  const result = new Int32Array(n);
  for (let j = 1; j <= m; j++) if (rowOf[j]) result[rowOf[j] - 1] = j - 1;
  return result;
}

function side(tree: TreeSnapshot): Side {
  return { tree, index: indexTree(tree) };
}
