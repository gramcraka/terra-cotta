import { centreDistance, score, type Side, type Signal } from "./signals.ts";
import type { NodeSnapshot, Pair } from "./types.ts";

/** What a pass can see and do. Pairs made by earlier passes are final. */
export interface MatchContext {
  from: Side;
  to: Side;
  signals: Signal[];
  /** Lowest score that counts as a match. Below it, nodes fade instead. */
  threshold: number;
  /** Partner index by node, or -1. Read only: use `pair`. */
  fromPartner: Int32Array;
  toPartner: Int32Array;
  /** Ignored if either node already has a partner. */
  pair(from: number, to: number, score: number): void;
}

/** One step of `layeredMatcher`. Passes run in order, most certain first. */
export interface Pass {
  name: string;
  run(ctx: MatchContext): void;
}

/** The two roots are what the caller asked to transform into each other. */
export const pairRoots: Pass = {
  name: "root",
  run: (ctx) => ctx.pair(0, 0, 1),
};

/** Same `data-tc-key`, or same id. Unlike the guesses below, this may pair any kind of node. */
export const pairKeys: Pass = {
  name: "key",
  run(ctx) {
    for (const field of ["key", "id"] as const) {
      const value = (node: NodeSnapshot) => node[field] || null;
      pairUnique(ctx, value, value, (a, b) => ctx.pair(a, b, 1));
    }
  },
};

/** Subtrees with equal structure, function and content that occur once on each side. */
export const pairIdentical: Pass = {
  name: "identical",
  run(ctx) {
    const hash = (side: Side) => (node: NodeSnapshot) =>
      side.index.hasContent[node.index] ? side.index.hash[node.index] : null;
    // Document order reaches a parent first, so whole subtrees are taken at once.
    pairUnique(ctx, hash(ctx.from), hash(ctx.to), (a, b) => {
      const length = ctx.from.index.end[a] - a;
      for (let i = 0; i < length; i++) ctx.pair(a + i, b + i, 1);
    });
  },
};

/** Text or targets that occur once on each side, whatever element holds them. */
export const pairUniqueContent: Pass = {
  name: "content",
  run(ctx) {
    const content = (node: NodeSnapshot) =>
      node.kind === "container" ? null : node.text ? `${node.kind}:${node.text}` : node.target ? `>${node.target}` : null;
    pairUnique(ctx, content, content, (a, b) => {
      const s = scorePair(ctx, a, b);
      if (s >= ctx.threshold) ctx.pair(a, b, s);
    });
  },
};

/** Containers whose contents mostly went to the same place, clearest first. */
export const pairContainers: Pass = {
  name: "container",
  run(ctx) {
    const { from, to } = ctx;
    const paired = (partner: Int32Array) => {
      const sums = new Int32Array(partner.length + 1);
      for (let i = 0; i < partner.length; i++) sums[i + 1] = sums[i] + (partner[i] >= 0 ? 1 : 0);
      return sums;
    };
    const fromSums = paired(ctx.fromPartner);
    const toSums = paired(ctx.toPartner);
    const found: Omit<Pair, "reason">[] = [];

    for (let a = from.tree.nodes.length - 1; a > 0; a--) {
      if (ctx.fromPartner[a] >= 0 || from.tree.nodes[a].kind !== "container") continue;
      const votes = new Map<number, number>();
      for (let i = a + 1; i < from.index.end[a]; i++) {
        let up = ctx.fromPartner[i];
        while (up > 0) {
          up = to.tree.nodes[up].parent;
          if (up > 0) votes.set(up, (votes.get(up) ?? 0) + 1);
        }
      }
      for (const [b, common] of votes) {
        if (ctx.toPartner[b] >= 0 || to.tree.nodes[b].kind !== "container") continue;
        const inA = fromSums[from.index.end[a]] - fromSums[a];
        const inB = toSums[to.index.end[b]] - toSums[b];
        const overlap = Math.min(1, (2 * common) / (inA + inB));
        // Nested wrappers often hold the same contents, so likeness picks between them.
        const s = 0.7 * overlap + 0.3 * scorePair(ctx, a, b);
        if (overlap > 0.5 && s > 0.5) found.push({ from: a, to: b, score: s });
      }
    }
    // On a tie, the outer container wins.
    found.sort((x, y) => y.score - x.score || x.from - y.from || x.to - y.to);
    for (const { from: a, to: b, score: s } of found) ctx.pair(a, b, s);
  },
};

/**
 * Leftovers that share the same nearest paired ancestor. This tells apart repeated
 * things, like the Edit button in each row, that look the same across the whole page.
 */
export const pairWithinParents: Pass = {
  name: "context",
  run(ctx) {
    const groups = new Map<number, [number[], number[]]>();
    const collect = (side: Side, partner: Int32Array, slot: 0 | 1) => {
      const nearest = new Int32Array(partner.length);
      for (const node of side.tree.nodes) {
        const i = node.index;
        if (partner[i] >= 0) {
          nearest[i] = i;
          continue;
        }
        nearest[i] = i === 0 ? -1 : nearest[node.parent];
        if (nearest[i] < 0) continue;
        const group = slot === 0 ? nearest[i] : partner[nearest[i]];
        if (!groups.has(group)) groups.set(group, [[], []]);
        groups.get(group)![slot].push(i);
      }
    };
    collect(ctx.from, ctx.fromPartner, 0);
    collect(ctx.to, ctx.toPartner, 1);
    for (const [group, [a, b]] of groups) {
      // The root's group is the whole page: leave that to the last pass, which limits its work.
      if (group === 0 || !a.length || !b.length || a.length * b.length > 4096) continue;
      const clearA = a.filter(isUnrepeated(ctx.from, group));
      const clearB = b.filter(isUnrepeated(ctx.to, ctx.fromPartner[group]));
      pairBest(ctx, clearA, () => clearB);
    }
  },
};

/**
 * Within one paired parent, content that appears several times says nothing about which
 * is which. Fading is safer than guessing. Nodes without content are left to position.
 */
function isUnrepeated({ index }: Side, root: number): (node: number) => boolean {
  const count = new Map<number, number>();
  for (let i = root; i < index.end[root]; i++) count.set(index.hash[i], (count.get(index.hash[i]) ?? 0) + 1);
  return (node) => !index.hasContent[node] || count.get(index.hash[node]) === 1;
}

/** Whatever is left, compared only with nodes that share a word, a target or a role. */
export function pairSimilar({ maxCandidates = 32 } = {}): Pass {
  return {
    name: "similar",
    run(ctx) {
      const buckets = new Map<string, number[]>();
      const free: number[] = [];
      const clearFrom = isUnrepeated(ctx.from, 0);
      const clearTo = isUnrepeated(ctx.to, 0);
      for (const node of ctx.to.tree.nodes) {
        if (ctx.toPartner[node.index] >= 0 || !clearTo(node.index)) continue;
        for (const key of bucketsOf(node, ctx.to)) {
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key)!.push(node.index);
        }
      }
      for (const node of ctx.from.tree.nodes) {
        if (ctx.fromPartner[node.index] < 0 && clearFrom(node.index)) free.push(node.index);
      }

      pairBest(ctx, free, (a) => {
        const found = new Set<number>();
        const lists = bucketsOf(ctx.from.tree.nodes[a], ctx.from)
          .map((key) => buckets.get(key) ?? [])
          .sort((x, y) => x.length - y.length); // rarest first: they say the most
        for (const list of lists) {
          for (const b of nearestInOrder(list, a, maxCandidates - found.size)) found.add(b);
          if (found.size >= maxCandidates) break;
        }
        return found;
      });
    },
  };
}

function bucketsOf(node: NodeSnapshot, side: Side): string[] {
  const keys = [`role:${node.kind}:${node.role || node.tag}`];
  if (node.kind === "container") return keys;
  if (node.target) keys.push(`target:${node.target}`);
  for (const word of side.index.words[node.index]) keys.push(`word:${word}`);
  return keys;
}

/** Up to `limit` entries of a sorted list, around `value`. */
function nearestInOrder(list: number[], value: number, limit: number): number[] {
  if (list.length <= limit) return list;
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.max(0, Math.min(list.length - limit, lo - (limit >> 1)));
  return list.slice(start, start + limit);
}

/** Guesses may only pair nodes that paint the same way. */
export function compatible(a: NodeSnapshot, b: NodeSnapshot): boolean {
  return a.kind === b.kind;
}

function scorePair(ctx: MatchContext, a: number, b: number): number {
  return score(ctx.signals, ctx.from.tree.nodes[a], ctx.to.tree.nodes[b], ctx.from, ctx.to);
}

/** Score the candidates and accept the best first. */
function pairBest(ctx: MatchContext, froms: number[], candidates: (a: number) => Iterable<number>): void {
  const found: (Pair & { distance: number })[] = [];
  for (const from of froms) {
    const a = ctx.from.tree.nodes[from];
    for (const to of candidates(from)) {
      const b = ctx.to.tree.nodes[to];
      if (ctx.toPartner[to] >= 0 || !compatible(a, b)) continue;
      const s = scorePair(ctx, from, to);
      if (s >= ctx.threshold) found.push({ from, to, score: s, reason: "", distance: centreDistance(a, b) });
    }
  }
  found.sort((x, y) => y.score - x.score || x.distance - y.distance || x.from - y.from || x.to - y.to);
  for (const { from, to, score: s } of found) ctx.pair(from, to, s);
}

/** Calls `accept` for each value held by exactly one unpaired node on each side. */
function pairUnique(
  ctx: MatchContext,
  fromValue: (node: NodeSnapshot) => string | number | null,
  toValue: (node: NodeSnapshot) => string | number | null,
  accept: (from: number, to: number) => void,
): void {
  const unique = (side: Side, partner: Int32Array, valueOf: typeof fromValue) => {
    const seen = new Map<string | number, number>();
    for (const node of side.tree.nodes) {
      if (partner[node.index] >= 0) continue;
      const value = valueOf(node);
      if (value !== null) seen.set(value, seen.has(value) ? -1 : node.index);
    }
    return seen;
  };
  const tos = unique(ctx.to, ctx.toPartner, toValue);
  for (const [value, a] of unique(ctx.from, ctx.fromPartner, fromValue)) {
    const b = tos.get(value) ?? -1;
    if (a >= 0 && b >= 0 && ctx.fromPartner[a] < 0 && ctx.toPartner[b] < 0) accept(a, b);
  }
}
