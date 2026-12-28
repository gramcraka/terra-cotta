import {
  defaultChoreographer,
  defaultSignals,
  exhaustiveMatcher,
  explain,
  indexTree,
  keysOnlyMatcher,
  layeredMatcher,
  positionalMatcher,
  transform,
  type Matcher,
  type Pair,
  type Signal,
  type Transformation,
} from "../src/index.ts";
import { render, scenarios } from "./scenarios.ts";
import { labelsOf, markPairs } from "./truth.ts";

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const DEFAULT_THRESHOLD = 0.65;

const weights = new Map(defaultSignals.map((s) => [s.name, s.weight]));
let threshold = DEFAULT_THRESHOLD;
const signals = (): Signal[] => defaultSignals.map((s) => ({ ...s, weight: weights.get(s.name)! }));

const matchers: Record<string, { label: string; make: () => Matcher }> = {
  layered: { label: "Layered (default)", make: () => layeredMatcher({ signals: signals(), threshold }) },
  keys: { label: "Keys and ids only", make: () => keysOnlyMatcher },
  positional: { label: "Same place in the tree", make: () => positionalMatcher },
  exhaustive: { label: "Exhaustive (slow)", make: () => exhaustiveMatcher({ signals: signals(), threshold }) },
};

let scenario = scenarios[0];
let side: "from" | "to" = "from";
let view = render(scenario, side);
let last: NonNullable<Transformation["detail"]> | null = null;
let pairs: Pair[] = [];

$("stage").append(view);

function play(): void {
  side = side === "from" ? "to" : "from";
  const next = render(scenario, side);
  const slow = Number($<HTMLSelectElement>("speed").value);
  const result = transform(view, next, {
    matcher: matchers[$<HTMLSelectElement>("matcher").value].make(),
    choreograph(change) {
      const { duration, delay = 0, easing } = defaultChoreographer(change);
      return { duration: duration * slow, delay: delay * slow, easing };
    },
  });
  view = next;
  $("play").textContent = side === "from" ? "Play" : "Play back";
  if (!result.detail) {
    $("why").textContent = "Your system asks for reduced motion, so views cross-fade and nothing is matched.";
    return;
  }
  last = result.detail;
  pairs = result.pairs;
  report();
  showTimes(last.timings);
}

/** Matching needs only the snapshots, so tuning can redo it without touching the page. */
function rematch(): void {
  if (!last) return;
  const start = performance.now();
  pairs = matchers[$<HTMLSelectElement>("matcher").value].make()(last.from.tree, last.to.tree);
  last.timings.match = performance.now() - start;
  report();
  showTimes(last.timings);
}

function report(): void {
  if (!last) return;
  const { from, to } = last;
  const marks = markPairs(pairs, labelsOf(from.sources), labelsOf(to.sources));
  const wrong = new Set(marks.wrong);
  const figures: [number | string, string, boolean?][] = [
    [`${from.tree.nodes.length} / ${to.tree.nodes.length}`, "nodes before / after"],
    [marks.correct, "matched correctly"],
    [marks.wrong.length, "matched wrongly", marks.wrong.length > 0],
    [marks.missed.length, "missed", marks.missed.length > 0],
  ];
  $("figures").innerHTML = figures.map(([n, label, alarm]) => `<div class="${alarm ? "alarm" : ""}"><b>${n}</b>${label}</div>`).join("");

  const draw = (id: string, own: "from" | "to") => {
    const { nodes } = last![own].tree;
    const root = nodes[0].rect;
    const height = Math.max(root.height, 1);
    const byNode = new Map(pairs.map((p) => [p[own], p]));
    const svg = $<SVGSVGElement>(id);
    svg.setAttribute("viewBox", `-2 -2 ${root.width + 4} ${height + 4}`);
    svg.replaceChildren(
      ...nodes.flatMap((node) => {
        if (!node.rect.width || !node.rect.height) return [];
        const pair = byNode.get(node.index);
        const x = node.rect.x - root.x;
        const y = node.rect.y - root.y;
        const kind = !pair ? "none" : wrong.has(pair) ? "bad" : ["context", "similar", "container", "exhaustive", "position"].includes(pair.reason) ? "guess" : "sure";
        const rect = make("rect", { x, y, width: node.rect.width, height: node.rect.height, class: `${kind} ${node.kind === "container" ? "" : "leaf"}` });
        rect.dataset.node = String(node.index);
        if (!node.text || node.rect.width < 24) return [rect];
        const size = Math.min(13, node.rect.height * 0.8);
        const room = Math.floor(node.rect.width / (size * 0.52));
        const text = make("text", { x: x + 2, y: y + Math.min(node.rect.height / 2, 20) + size * 0.35, "font-size": size });
        text.textContent = node.text.length > room ? `${node.text.slice(0, Math.max(1, room - 1))}…` : node.text;
        return [rect, text];
      }),
    );
  };
  draw("mapFrom", "from");
  draw("mapTo", "to");
}

function make(name: string, attributes: Record<string, string | number>): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  return el;
}

function inspect(own: "from" | "to", event: Event): void {
  const index = Number((event.target as SVGElement).dataset?.node ?? -1);
  document.querySelectorAll(".maps .on").forEach((el) => el.classList.remove("on"));
  if (index < 0 || !last) return;
  const pair = pairs.find((p) => p[own] === index);
  const light = (map: string, node: number) => document.querySelector(`#${map} [data-node="${node}"]`)?.classList.add("on");
  light(own === "from" ? "mapFrom" : "mapTo", index);
  const name = (node: { tag: string; role: string; text: string }) =>
    `<${node.tag}>${node.role ? ` ${node.role}` : ""}${node.text ? ` “${node.text.slice(0, 40)}”` : ""}`;
  if (!pair) {
    $("why").textContent = `${name(last[own].tree.nodes[index])} has no partner, so it fades ${own === "from" ? "out" : "in"}.`;
    return;
  }
  light(own === "from" ? "mapTo" : "mapFrom", own === "from" ? pair.to : pair.from);
  const [a, b] = [last.from.tree.nodes[pair.from], last.to.tree.nodes[pair.to]];
  const parts = explain(signals(), a, b, { tree: last.from.tree, index: indexTree(last.from.tree) }, { tree: last.to.tree, index: indexTree(last.to.tree) });
  $("why").textContent = `${name(a)} pairs with ${name(b)}. Decided by the ${pair.reason} step, score ${pair.score.toFixed(2)}. Likeness: ${parts
    .map((p) => `${p.name} ${p.value.toFixed(2)}`)
    .join(", ")}.`;
}

function showTimes(t: NonNullable<Transformation["detail"]>["timings"]): void {
  const rows: [string, number][] = [
    ["Read the old view", t.readFrom],
    ["Swap views and lay out", t.layout],
    ["Read the new view", t.readTo],
    ["Match nodes", t.match],
    ["Start animations", t.start],
  ];
  const max = Math.max(...rows.map(([, ms]) => ms));
  $("times").innerHTML = rows.map(([label, ms]) => `<div class="time"><span>${label}</span><b>${ms.toFixed(1)} ms</b><i style="--w:${(100 * ms) / max}%"></i></div>`).join("");
}

function choose(id: string): void {
  scenario = scenarios.find((s) => s.id === id) ?? scenarios[0];
  side = "from";
  const next = render(scenario, side);
  view.parentElement!.querySelectorAll("tc-ghosts").forEach((el) => el.remove());
  view.replaceWith(next);
  view = next;
  $("note").textContent = scenario.note;
  for (const button of $("scenarios").children) button.setAttribute("aria-pressed", String((button as HTMLElement).dataset.id === scenario.id));
  play();
}

function sliders(): void {
  const rows = [...weights].map(([name, value]) => ({ name, value, max: 10, step: 0.5 }));
  rows.push({ name: "threshold", value: threshold, max: 1, step: 0.05 });
  $("sliders").innerHTML = rows
    .map((r) => `<label class="slide"><span>${r.name[0].toUpperCase()}${r.name.slice(1)}</span><input id="w-${r.name}" type="range" min="0" max="${r.max}" step="${r.step}" value="${r.value}"><output>${r.value}</output></label>`)
    .join("");
}

$("scenarios").innerHTML = scenarios.map((s) => `<button data-id="${s.id}">${s.name}</button>`).join("");
$("scenarios").addEventListener("click", (e) => {
  const id = (e.target as HTMLElement).dataset.id;
  if (id) choose(id);
});
$("matcher").innerHTML = Object.entries(matchers).map(([id, m]) => `<option value="${id}">${m.label}</option>`).join("");
$("matcher").addEventListener("change", rematch);
$("play").addEventListener("click", play);
$("stage").addEventListener("click", (e) => {
  const target = e.target as Element;
  if (target.closest("a")) e.preventDefault();
  if (target.closest("[data-go]")) play();
});
$("sliders").addEventListener("input", (e) => {
  const input = e.target as HTMLInputElement;
  const name = input.id.slice(2);
  if (name === "threshold") threshold = Number(input.value);
  else weights.set(name, Number(input.value));
  input.nextElementSibling!.textContent = input.value;
  rematch();
});
$("reset").addEventListener("click", () => {
  for (const s of defaultSignals) weights.set(s.name, s.weight);
  threshold = DEFAULT_THRESHOLD;
  sliders();
  rematch();
});
for (const [id, own] of [["mapFrom", "from"], ["mapTo", "to"]] as const) {
  for (const type of ["pointerover", "click"]) $(id).addEventListener(type, (e) => inspect(own, e));
}
sliders();
choose(scenarios[0].id);
