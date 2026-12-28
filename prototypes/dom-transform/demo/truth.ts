import type { Pair } from "../src/types.ts";

export interface Marks {
  correct: number;
  /** Pairs that join two different things, or a labelled thing to an unlabelled one. */
  wrong: Pair[];
  /** Things on both sides that were left to fade. */
  missed: { from: number; to: number }[];
}

/** Marks a mapping against the labels, given in node order ("" for no label). */
export function markPairs(pairs: Pair[], from: string[], to: string[]): Marks {
  const marks: Marks = { correct: 0, wrong: [], missed: [] };
  const paired = new Map(pairs.map((p) => [p.from, p.to]));
  for (const pair of pairs) {
    const [a, b] = [from[pair.from], to[pair.to]];
    if (!a && !b) continue;
    if (a === b) marks.correct++;
    else marks.wrong.push(pair);
  }
  from.forEach((label, i) => {
    const j = label ? to.indexOf(label) : -1;
    if (j >= 0 && paired.get(i) !== j) marks.missed.push({ from: i, to: j });
  });
  return marks;
}

export const labelsOf = (sources: (Element | Text)[]) =>
  sources.map((s) => (s instanceof Element ? (s.getAttribute("data-truth") ?? "") : ""));
