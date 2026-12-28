// Runs the built library in Chromium. Playwright is found wherever it is installed (see README).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, test } from "node:test";
import { readFile } from "node:fs/promises";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = new URL("..", import.meta.url).pathname;
const css = await readFile(`${root}demo/style.css`, "utf8");
const lib = await readFile(`${root}dist/lib.js`, "utf8");

let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser.close());

async function open(options = {}) {
  const page = await browser.newPage({ viewport: { width: 900, height: 620 }, ...options });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent(`<style>${css}</style><div id="stage" style="width:800px"></div><script>${lib}</script>`);
  await page.evaluate(() => {
    window.show = (id, side) => {
      const view = tc.render(tc.scenarios.find((s) => s.id === id), side);
      document.getElementById("stage").replaceChildren(view);
      return view;
    };
    window.other = (id, side) => tc.render(tc.scenarios.find((s) => s.id === id), side);
    /** Freeze every animation at a time in ms, so checks don't race the clock. */
    window.seek = (ms) => {
      for (const a of document.getAnimations()) {
        if (!a.effect.getTiming().duration) continue;
        a.pause();
        a.currentTime = ms;
      }
    };
  });
  return { page, errors };
}

// [wrong, missed] allowed. A miss fades, which is safe; a wrong match never is.
const expected = { gallery: [0, 1], table: [0, 0], tasks: [0, 1], dialog: [0, 0], unrelated: [0, 0], tiles: [0, 0] };

describe("browser", { concurrency: 4 }, () => {
  for (const [id, [wrong, missed]] of Object.entries(expected)) {
    for (const [from, to] of [["from", "to"], ["to", "from"]]) {
      test(`${id} (${from} first): pairs the right nodes, and the copies land exactly on the real view`, async () => {
        const { page, errors } = await open();
        const marks = await page.evaluate(([id, from, to]) => {
          window.run = tc.transform(show(id, from), other(id, to));
          const { from: a, to: b } = run.detail;
          const { correct, wrong, missed } = tc.markPairs(run.pairs, tc.labelsOf(a.sources), tc.labelsOf(b.sources));
          seek(1e6 - 1); // past the end but still held, as fill is "both"
          return { correct, wrong: wrong.length, missed: missed.length };
        }, [id, from, to]);
        assert.deepEqual([marks.wrong, marks.missed], [wrong, missed]);

        const flying = await page.locator("#stage").screenshot();
        assert.equal(await page.locator("tc-ghosts").count(), 1);
        await page.evaluate(() => run.settle());
        const settled = await page.locator("#stage").screenshot();
        assert.equal(await page.locator("tc-ghosts").count(), 0);
        const share = await differing(page, flying, settled);
        assert.ok(share < 0.003, `${(share * 100).toFixed(2)}% of pixels jump when the copies are removed`);
        assert.deepEqual(errors, []);
        await page.close();
      });
    }
  }

  test("starts from exactly what was on screen", async () => {
    const { page } = await open();
    await page.evaluate(() => (window.view = show("gallery", "from")));
    const still = await page.locator("#stage").screenshot();
    await page.evaluate(() => {
      tc.transform(view, other("gallery", "to"));
      seek(0);
    });
    const share = await differing(page, still, await page.locator("#stage").screenshot());
    assert.ok(share < 0.003, `${(share * 100).toFixed(2)}% of pixels jump at the start`);
    await page.close();
  });

  test("an interrupted flight continues from where things are", async () => {
    const { page } = await open();
    const [was, is] = await page.evaluate(() => {
      const view = show("gallery", "from");
      const next = other("gallery", "to");
      tc.transform(view, next);
      seek(200);
      const image = () => {
        const all = [...document.querySelectorAll("tc-ghost > img[alt='Ember bowl']")];
        const { x, y, width, height } = all.at(-1).getBoundingClientRect();
        return [x, y, width, height];
      };
      const was = image();
      tc.transform(next, other("gallery", "from"));
      seek(0);
      return [was, image()];
    });
    was.forEach((v, i) => assert.ok(Math.abs(v - is[i]) < 1, `${was} became ${is}`));
    await page.close();
  });

  test("clears up after itself, including after interruptions", async () => {
    const { page, errors } = await open();
    await page.evaluate(async () => {
      let view = show("tasks", "from");
      let last;
      for (let i = 0; i < 5; i++) {
        const next = other("tasks", i % 2 ? "from" : "to");
        last = tc.transform(view, next);
        view = next;
        await new Promise((r) => setTimeout(r, 60));
      }
      await last.finished;
      await new Promise((r) => setTimeout(r, 500));
      window.view = view;
    });
    assert.equal(await page.locator("tc-ghosts").count(), 0);
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    assert.equal(await page.evaluate(() => getComputedStyle(view).opacity), "1");
    assert.equal(await page.evaluate(() => view.getAttribute("style")), null);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("the new view takes a click mid-flight, and the click settles it", async () => {
    const { page } = await open();
    const at = await page.evaluate(() => {
      window.clicks = 0;
      const next = other("dialog", "to");
      next.addEventListener("click", (e) => e.target.textContent === "Cancel" && clicks++);
      tc.transform(show("dialog", "from"), next, { choreograph: () => ({ duration: 60000 }) });
      const { x, y, width, height } = [...next.querySelectorAll("button")].find((b) => b.textContent === "Cancel").getBoundingClientRect();
      return [x + width / 2, y + height / 2];
    });
    await page.mouse.click(...at);
    assert.equal(await page.evaluate(() => clicks), 1);
    assert.equal(await page.locator("tc-ghosts").count(), 0);
    await page.close();
  });

  test("focus follows its element, and copies stay out of the accessibility tree", async () => {
    const { page } = await open();
    const result = await page.evaluate(() => {
      const view = show("table", "from");
      view.querySelectorAll("tbody button")[2].focus();
      tc.transform(view, other("table", "to"));
      const layer = document.querySelector("tc-ghosts");
      return {
        row: document.activeElement.closest("li")?.dataset.truth,
        hidden: layer.getAttribute("aria-hidden"),
        inert: layer.inert,
        ids: layer.querySelectorAll("[id], [name], [data-tc-key]").length,
      };
    });
    assert.deepEqual(result, { row: "order-1050", hidden: "true", inert: true, ids: 0 });
    await page.close();
  });

  test("reduced motion fades without copies", async () => {
    const { page } = await open({ reducedMotion: "reduce" });
    const result = await page.evaluate(async () => {
      const run = tc.transform(show("gallery", "from"), other("gallery", "to"));
      const layers = document.querySelectorAll("tc-ghosts").length;
      await run.finished;
      return { layers, pairs: run.pairs.length };
    });
    assert.deepEqual(result, { layers: 0, pairs: 0 });
    await page.close();
  });

  test("snapshots are plain data, so a matcher can run elsewhere", async () => {
    const { page } = await open();
    const same = await page.evaluate(() => {
      const run = tc.transform(show("table", "from"), other("table", "to"));
      const copy = (x) => JSON.parse(JSON.stringify(x));
      const again = tc.layeredMatcher()(copy(run.detail.from.tree), copy(run.detail.to.tree));
      return JSON.stringify(again) === JSON.stringify(run.pairs);
    });
    assert.ok(same);
    await page.close();
  });
});

/**
 * Share of pixels that moved between two screenshots by more than a pixel. One pixel is
 * allowed because browsers place text more finely in a transformed layer than in the page.
 */
function differing(page, a, b) {
  return page.evaluate(async (urls) => {
    const [x, y] = await Promise.all(
      urls.map(async (url) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      }),
    );
    const { width, height } = x;
    const close = (i, j) => [0, 1, 2].reduce((sum, c) => sum + Math.abs(x.data[i + c] - y.data[j + c]), 0) <= 90;
    let count = 0;
    for (let py = 1; py < height - 1; py++) {
      for (let px = 1; px < width - 1; px++) {
        const i = 4 * (py * width + px);
        if (close(i, i)) continue;
        let near = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) near ||= close(i, i + 4 * (dy * width + dx));
        if (!near) count++;
      }
    }
    return count / (width * height);
  }, [a, b].map((buffer) => `data:image/png;base64,${buffer.toString("base64")}`));
}
