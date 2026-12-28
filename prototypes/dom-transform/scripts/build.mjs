// Bundles the demo into one HTML file: dist/index.html. With --serve, rebuilds on each request.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";

const root = new URL("..", import.meta.url).pathname;

async function page() {
  const bundle = async (entry, globalName) => {
    const result = await build({ entryPoints: [root + entry], bundle: true, format: globalName ? "iife" : "esm", globalName, target: "es2022", write: false });
    return result.outputFiles[0].text;
  };
  const html = await readFile(`${root}demo/index.html`, "utf8");
  const css = await readFile(`${root}demo/style.css`, "utf8");
  const js = (await bundle("demo/main.ts")).replaceAll("</script", "<\\/script");
  return { html: html.replace("/*STYLE*/", () => css).replace("/*SCRIPT*/", () => js), lib: await bundle("test/browser-entry.ts", "tc") };
}

if (process.argv.includes("--serve")) {
  createServer(async (_, response) => {
    try {
      const { html } = await page();
      response.setHeader("content-type", "text/html").end(html);
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  }).listen(5173, "127.0.0.1", () => console.log("http://localhost:5173"));
} else {
  const { html, lib } = await page();
  await mkdir(`${root}dist`, { recursive: true });
  await writeFile(`${root}dist/index.html`, html);
  await writeFile(`${root}dist/lib.js`, lib); // for test/browser.test.mjs
}
