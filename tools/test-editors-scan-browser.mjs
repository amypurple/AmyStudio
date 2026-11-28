#!/usr/bin/env node
// "Scan/init editors.json" in a real browser: a program with inline tiles,
// colours, sprites and a HUD row gets working editors without any hand-written
// JSON, and scanning again adds nothing.
// Needs Playwright with Chromium; skips cleanly without it.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  console.log("SKIP editors scan browser test: Playwright is not installed.");
  process.exit(0);
}
const mime = new Map([[".html", "text/html"], [".js", "text/javascript"], [".css", "text/css"], [".json", "application/json"], [".wasm", "application/wasm"], [".ico", "image/x-icon"]]);
const server = createServer(async (request, response) => {
  try {
    const requested = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    let file = resolve(root, `.${requested}`);
    if (!file.startsWith(root)) throw new Error("outside root");
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    response.setHeader("Content-Type", mime.get(extname(file).toLowerCase()) || "application/octet-stream");
    response.end(await readFile(file));
  } catch {
    response.statusCode = 404;
    response.end("Not found");
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}/studio`;
const screenshotDir = process.env.AMY_TEST_SCREENSHOTS || "";
const browser = await chromium.launch();
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(`${base}/`);
  await page.waitForSelector("#btnScanEditorsJson", { state: "attached", timeout: 30000 });
  await page.waitForTimeout(1500);
  const program = [
    'project "Scan Test"',
    "data BrickPat bytes",
    "  $FF,$81,$BD,$A5,$A5,$BD,$81,$FF",
    "  $18,$3C,$7E,$FF,$FF,$7E,$3C,$18",
    "end data",
    "data BrickCol bytes",
    "  $61 count 8",
    "  $A1 count 8",
    "end data",
    "data Ship sprite16",
    ...Array.from({ length: 16 }, (_, row) => '  "' + (row < 8 ? "......XXXX......" : "..XXXXXXXXXXXX..") + '"'),
    "end data",
    "data Floor bytes",
    "  128 count 32",
    "  129 count 32",
    "end data",
    "sub start:",
    "  tile screen",
    "  sprites 16x16",
    "  copy BrickPat count 16 to vram.pattern + 1024",
    "  copy BrickCol count 16 to vram.color + 1024",
    "  copy Ship count 32 to vram.spr_pat",
    "  copy Floor count 64 to vram.name + 704",
    "  copy Scratch count 8 to vram.pattern + Slot * 8",
    "  screen on",
    "  loop forever",
    "end sub",
    ""
  ].join("\n");
  await page.evaluate((text) => {
    const editor = document.getElementById("sourceEditor");
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, program);
  await page.waitForTimeout(400);
  await page.evaluate(() => document.getElementById("btnScanEditorsJson").click());
  await page.waitForTimeout(1200);

  const config = await page.evaluate(() => window.__amyStudioGraphicsEditors.config());
  assert.ok(config, "editors.json was created");
  const kinds = config.editors.map((editor) => editor.kind).sort();
  assert.deepEqual(kinds, ["charset", "sprite-patterns", "tilemap"], JSON.stringify(config.editors.map((editor) => editor.name)));
  const tiles = config.editors.find((editor) => editor.kind === "charset");
  assert.equal(tiles.baseTile, 128);
  assert.deepEqual(tiles.color, { from: "inline", name: "BrickCol" });
  const map = config.editors.find((editor) => editor.kind === "tilemap");
  assert.deepEqual(map.canvas, [32, 2]);
  assert.deepEqual(map.screenAt, [0, 22]);
  assert.equal(config.unresolved.length, 1, "the run-time buffer upload is reported, not guessed");
  assert.match(config.unresolved[0].reason, /run-time buffer/);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "editors-scan.png") });

  // Scanning again changes nothing.
  await page.evaluate(() => document.getElementById("btnScanEditorsJson").click());
  await page.waitForTimeout(800);
  const again = await page.evaluate(() => window.__amyStudioGraphicsEditors.config().editors.length);
  assert.equal(again, 3);
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log("PASS: editors.json scan in the browser (tiles at 128 with colours, 16x16 sprites, HUD rows at 0,22; 1 run-time upload reported)");
} finally {
  await browser.close();
  server.close();
}
