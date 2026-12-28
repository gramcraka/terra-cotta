import assert from "node:assert/strict";
import { test } from "node:test";
import {
  byPosition,
  defaultPasses,
  defaultSignals,
  exhaustiveMatcher,
  keysOnlyMatcher,
  layeredMatcher,
  pairKeys,
  pairRoots,
  positionalMatcher,
  type Pass,
  type Signal,
} from "../src/index.ts";
import type { Matcher, NodeSnapshot, TreeSnapshot } from "../src/types.ts";

type Spec = Partial<Omit<NodeSnapshot, "index" | "parent">> & { name?: string; children?: Spec[] };

/** Builds a snapshot from nested specs. Nodes are found again by `name`. */
function tree(root: Spec) {
  const nodes: NodeSnapshot[] = [];
  const names: string[] = [];
  const add = ({ name = "", children = [], ...rest }: Spec, parent: number) => {
    const index = nodes.length;
    names.push(name);
    nodes.push({
      index, parent, kind: rest.text ? "text" : "container", tag: "div", role: "", key: "", id: "", text: "", target: "",
      rect: { x: 0, y: index * 20, width: 100, height: 20 }, hasBox: false, ...rest,
    });
    for (const child of children) add(child, index);
  };
  add(root, -1);
  const snapshot: TreeSnapshot = { nodes, viewport: { width: 1000, height: 800 } };
  return { snapshot, names };
}

/** The mapping as { from name: to name }, for nodes that have names. */
function match(matcher: Matcher, from: Spec, to: Spec): Record<string, string> {
  const a = tree(from);
  const b = tree(to);
  const pairs = matcher(a.snapshot, b.snapshot);
  assert.equal(new Set(pairs.map((p) => p.from)).size, pairs.length, "a from node was used twice");
  assert.equal(new Set(pairs.map((p) => p.to)).size, pairs.length, "a to node was used twice");
  return Object.fromEntries(pairs.filter((p) => a.names[p.from]).map((p) => [a.names[p.from], b.names[p.to]]));
}

const layered = layeredMatcher();
const row = (id: string, tag = "tr"): Spec => ({
  name: `row-${id}`, tag,
  children: [{ name: `who-${id}`, tag: "td", text: `Customer ${id}` }, { name: `edit-${id}`, tag: "button", role: "button", text: "Edit" }],
});

test("repeated buttons follow their own row through a reorder and new tags", () => {
  const got = match(layered, { children: ["a", "b", "c"].map((i) => row(i)) }, { children: ["c", "a", "b"].map((i) => row(i, "li")) });
  for (const id of ["a", "b", "c"]) {
    assert.equal(got[`row-${id}`], `row-${id}`);
    assert.equal(got[`edit-${id}`], `edit-${id}`);
  }
});

test("a removed item is not turned into an added one", () => {
  const got = match(
    layered,
    { children: [row("a"), { name: "old", children: [{ name: "oldText", text: "Fix the drying shelf" }, { name: "oldBy", text: "Ines" }] }] },
    { children: [row("a"), { name: "new", children: [{ name: "newText", text: "Mix a batch of celadon" }, { name: "newBy", text: "Ines" }] }, { children: [{ text: "Ines" }] }] },
  );
  assert.equal(got.old, undefined);
  assert.equal(got.oldText, undefined);
  assert.equal(got.oldBy, undefined);
});

test("lightly edited text still matches, unrelated text does not", () => {
  const got = match(
    layered,
    { children: [{ name: "count", text: "5 jobs open" }, { name: "title", text: "Studio" }] },
    { children: [{ name: "count", text: "4 jobs open" }, { name: "other", text: "Language" }] },
  );
  assert.equal(got.count, "count");
  assert.equal(got.title, undefined);
});

test("a key overrides kind, text and size", () => {
  const got = match(
    layered,
    { children: [{ name: "button", key: "book", text: "Book a class", tag: "button" }] },
    { children: [{ text: "Book a class" }, { name: "dialog", key: "book", role: "dialog", children: [{ text: "Your name" }] }] },
  );
  assert.equal(got.button, "dialog");
});

test("keys used twice on one side are ignored", () => {
  const got = match(keysOnlyMatcher, { children: [{ name: "a", key: "k", text: "x" }] }, { children: [{ key: "k", text: "y" }, { key: "k", text: "z" }] });
  assert.equal(got.a, undefined);
});

test("a custom signal changes the outcome", () => {
  const from: Spec = { children: [{ name: "a", text: "alpha", tag: "p" }] };
  const to: Spec = { children: [{ name: "b", text: "beta", tag: "p" }] };
  assert.equal(match(layered, from, to).a, undefined);
  const always: Signal = { name: "always", weight: 50, compare: () => 1 };
  assert.equal(match(layeredMatcher({ signals: [...defaultSignals, always] }), from, to).a, "b");
});

test("a custom pass can claim nodes before the defaults, and is named as the reason", () => {
  const byTag: Pass = { name: "tag", run: (ctx) => ctx.pair(1, 2, 0.9) };
  const view = tree({ children: [{ text: "one" }, { text: "two" }] }).snapshot;
  const pairs = layeredMatcher({ passes: [pairRoots, byTag, ...defaultPasses.slice(1)] })(view, view);
  assert.deepEqual(pairs.find((p) => p.from === 1), { from: 1, to: 2, score: 0.9, reason: "tag" });
});

test("a weight of zero switches a signal off", () => {
  const far = { x: 900, y: 700, width: 100, height: 20 };
  const passes = [pairRoots, pairKeys, ...defaultPasses.slice(4)];
  const signals = [{ ...byPosition, weight: 0 }];
  assert.equal(match(layeredMatcher({ passes, signals }), { children: [{ name: "a", text: "a" }] }, { children: [{ name: "b", text: "a", rect: far }] }).a, undefined);
});

test("every matcher copes with a lone root and with sides of different size", () => {
  for (const matcher of [layered, keysOnlyMatcher, positionalMatcher, exhaustiveMatcher()]) {
    match(matcher, { name: "r" }, { name: "r", children: [row("a"), row("b")] });
    match(matcher, { name: "r", children: [row("a"), row("b")] }, { name: "r" });
    match(matcher, { name: "r" }, { name: "r" });
  }
});

test("the exhaustive matcher finds the best total, not the best first pick", () => {
  // Greedy would take a-x (0.9), leaving b-y (0). The best total is a-y + b-x.
  const table: Record<string, number> = { "a x": 0.9, "a y": 0.8, "b x": 0.8, "b y": 0 };
  const lookup: Signal = { name: "table", weight: 1, compare: (a, b) => table[`${a.text} ${b.text}`] ?? 0 };
  const got = match(
    exhaustiveMatcher({ signals: [lookup] }),
    { children: [{ name: "a", text: "a" }, { name: "b", text: "b" }] },
    { children: [{ name: "x", text: "x" }, { name: "y", text: "y" }] },
  );
  assert.deepEqual(got, { a: "y", b: "x" });
});
