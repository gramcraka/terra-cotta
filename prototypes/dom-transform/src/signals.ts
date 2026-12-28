import type { TreeIndex } from "./tree.ts";
import type { NodeSnapshot, TreeSnapshot } from "./types.ts";

export interface Side {
  tree: TreeSnapshot;
  index: TreeIndex;
}

/** One way to compare two nodes. Add your own to `layeredMatcher({ signals })`. */
export interface Signal {
  name: string;
  weight: number;
  /** 0 (nothing alike) to 1 (the same), or null when the signal says nothing about this pair. */
  compare(a: NodeSnapshot, b: NodeSnapshot, from: Side, to: Side): number | null;
}

/** Roles that people would read as versions of the same thing. */
const RELATED_ROLES = [
  ["button", "link", "tab", "menuitem"],
  ["listitem", "row", "article", "option"],
  ["list", "table", "grid", "rowgroup", "listbox", "feed"],
  ["textbox", "searchbox", "combobox", "spinbutton"],
  ["checkbox", "switch", "radio"],
  ["heading", "cell", "columnheader", "rowheader", "paragraph", "term", "definition", ""],
  ["dialog", "region", "form", "article", "main", "complementary"],
];

/** What the node is for. */
export const byFunction: Signal = {
  name: "function",
  weight: 2,
  compare(a, b) {
    if (a.role === b.role) return a.role || a.tag === b.tag ? 1 : 0.8;
    return RELATED_ROLES.some((g) => g.includes(a.role) && g.includes(b.role)) ? 0.6 : 0;
  },
};

/** What the node says or points to. */
export const byContent: Signal = {
  name: "content",
  weight: 5,
  compare(a, b, from, to) {
    const wa = from.index.words[a.index];
    const wb = to.index.words[b.index];
    if (a.kind === "container" && (!wa.size || !wb.size)) return null;
    if (!wa.size && !wb.size && a.text === b.text && !a.target && !b.target) return null;
    const text = a.kind !== "container" && a.text === b.text ? (a.text ? 1 : 0) : overlap(wa, wb);
    // Differing targets don't count against a pair: links often change address between views.
    const target = a.target && a.target === b.target ? 1 : 0;
    return Math.max(text, target);
  },
};

/** Shared words, from 0 to 1 (Dice coefficient). */
function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return (2 * common) / (a.size + b.size);
}

export const bySize: Signal = {
  name: "size",
  weight: 1,
  compare(a, b) {
    return Math.sqrt(ratio(a.rect.width, b.rect.width) * ratio(a.rect.height, b.rect.height));
  },
};

const ratio = (a: number, b: number) => (a === b ? 1 : Math.min(a, b) / Math.max(a, b));

export const byPosition: Signal = {
  name: "position",
  weight: 1,
  compare(a, b, from) {
    const { width, height } = from.tree.viewport;
    return Math.max(0, 1 - centreDistance(a, b) / (Math.hypot(width, height) / 2));
  },
};

export function centreDistance(a: NodeSnapshot, b: NodeSnapshot): number {
  return Math.hypot(
    a.rect.x + a.rect.width / 2 - b.rect.x - b.rect.width / 2,
    a.rect.y + a.rect.height / 2 - b.rect.y - b.rect.height / 2,
  );
}

export const defaultSignals: Signal[] = [byFunction, byContent, bySize, byPosition];

export interface ScorePart {
  name: string;
  weight: number;
  value: number;
}

/** The parts behind a score, for tuning. */
export function explain(signals: Signal[], a: NodeSnapshot, b: NodeSnapshot, from: Side, to: Side): ScorePart[] {
  const parts: ScorePart[] = [];
  for (const { name, weight, compare } of signals) {
    const value = weight > 0 ? compare(a, b, from, to) : null;
    if (value !== null) parts.push({ name, weight, value });
  }
  return parts;
}

/** Weighted average of the signals that apply. */
export function score(signals: Signal[], a: NodeSnapshot, b: NodeSnapshot, from: Side, to: Side): number {
  let sum = 0;
  let total = 0;
  for (const signal of signals) {
    if (signal.weight <= 0) continue;
    const value = signal.compare(a, b, from, to);
    if (value === null) continue;
    sum += value * signal.weight;
    total += signal.weight;
  }
  return total ? sum / total : 0;
}
