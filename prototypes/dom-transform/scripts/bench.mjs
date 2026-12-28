// Median time of each step in Chromium, for the demo's examples and larger synthetic views.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = new URL("..", import.meta.url).pathname;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const css = await readFile(`${root}demo/style.css`, "utf8");
await page.setContent(`<style>${css}</style><div id="stage" style="height:880px"></div><script>${await readFile(`${root}dist/lib.js`, "utf8")}</script>`);

const steps = await page.evaluate(async () => {
  const stage = document.getElementById("stage");
  const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  const out = {};
  for (const s of tc.scenarios) {
    const runs = [];
    let nodes = 0;
    for (let i = 0; i < 23; i++) {
      const view = tc.render(s, "from");
      stage.replaceChildren(view);
      await new Promise(requestAnimationFrame);
      const run = tc.transform(view, tc.render(s, "to"));
      nodes = run.detail.from.tree.nodes.length;
      if (i >= 3) runs.push(run.detail.timings); // the first runs are not yet compiled
      run.settle();
    }
    const row = { nodes };
    for (const key of Object.keys(runs[0])) row[key] = +median(runs.map((r) => r[key])).toFixed(2);
    row.total = +Object.keys(runs[0]).reduce((sum, key) => sum + row[key], 0).toFixed(1);
    out[s.id] = row;
  }
  return out;
});
console.log("Median ms per step, 20 runs");
console.table(steps);

const matching = await page.evaluate(() => {
  // Rows of a name, a repeated status and a repeated button, reordered, with a tenth of the names edited.
  const view = (rows) => {
    const nodes = [];
    const add = (n) => nodes.push({ index: nodes.length, kind: "text", tag: "span", role: "", key: "", id: "", text: "", target: "", hasBox: false, ...n }) - 1;
    const rect = (x, y, width) => ({ x, y, width, height: 20 });
    add({ parent: -1, kind: "container", tag: "div", rect: rect(0, 0, 1000) });
    rows.forEach(({ id, name }, y) => {
      const row = add({ parent: 0, kind: "container", tag: "li", role: "listitem", rect: rect(0, y * 24, 1000) });
      add({ parent: row, text: name, rect: rect(0, y * 24, 300) });
      add({ parent: row, text: ["Paid", "Sent", "Packed"][id % 3], rect: rect(400, y * 24, 80) });
      add({ parent: row, tag: "button", role: "button", text: "Edit", rect: rect(800, y * 24, 60) });
    });
    return { nodes, viewport: { width: 1280, height: 900 } };
  };
  const out = {};
  for (const count of [100, 1000, 2000, 5000, 10000]) {
    const rows = Array.from({ length: count / 4 }, (_, id) => ({ id, name: `Order ${id} for customer ${(id * 7919) % 9973}` }));
    const later = rows.map((r) => (r.id % 10 ? r : { ...r, name: `${r.name} updated` }));
    const a = view(rows);
    const b = view(later.sort((x, y) => ((x.id * 31) % 97) - ((y.id * 31) % 97)));
    const time = (matcher, runs) => {
      const times = [];
      for (let i = 0; i < runs; i++) {
        const start = performance.now();
        matcher(a, b);
        times.push(performance.now() - start);
      }
      return +times.sort((x, y) => x - y)[runs >> 1].toFixed(2);
    };
    time(tc.layeredMatcher(), 5);
    out[count] = { layered: time(tc.layeredMatcher(), 15), exhaustive: count <= 2000 ? time(tc.exhaustiveMatcher(), 3) : "not run" };
  }
  return out;
});
console.log("Matching alone, by node count, in ms");
console.table(matching);
await browser.close();
