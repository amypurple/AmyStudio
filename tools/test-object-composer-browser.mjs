#!/usr/bin/env node
// Object Composer in a real browser: draw with mouse and with touch, send the
// object to a live Studio tab through the tool bridge, compile it there, and
// load it back. Needs Playwright with Chromium; skips cleanly without it.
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
  console.log("SKIP object composer browser test: Playwright is not installed.");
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
  // ---- Desktop: mouse drawing, Studio round trip ----
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const studio = await context.newPage();
  studio.on("pageerror", (error) => errors.push(`studio: ${error.message}`));
  await studio.goto(`${base}/`);
  await studio.waitForFunction(() => document.getElementById("sourceEditor")?.value.length > 0 || document.getElementById("status"), null, { timeout: 30000 });
  await studio.waitForTimeout(1500);
  const program = [
    'project "Composer Browser Test"',
    "u8 Pose = 0",
    "sub start:",
    "  tile screen",
    "  sprites 16x16",
    "  clear sprites",
    "  set sprite count 2",
    "  LoadHeroGraphics",
    "  draw object Hero frame Pose at 14,10 using sprite 0",
    "  update sprites",
    "  screen on",
    "  loop forever",
    "end sub",
    ""
  ].join("\n");
  await studio.evaluate((text) => {
    const editor = document.getElementById("sourceEditor");
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, program);

  const composer = await context.newPage();
  composer.on("pageerror", (error) => errors.push(`composer: ${error.message}`));
  await composer.goto(`${base}/object-composer/`);
  await composer.waitForFunction(() => window.__amyObjectComposer);
  await composer.evaluate(() => localStorage.removeItem("amy_object_composer_v1"));
  await composer.reload();
  await composer.waitForFunction(() => window.__amyObjectComposer);

  const cell = async (x, y) => {
    const box = await composer.locator("#stageCanvas").boundingBox();
    const zoom = await composer.evaluate(() => window.__amyObjectComposer.state.zoom);
    return { x: box.x + (x + 16 + 0.5) * zoom, y: box.y + (y + 16 + 0.5) * zoom };
  };
  const drag = async (fromX, fromY, toX, toY) => {
    const from = await cell(fromX, fromY);
    const to = await cell(toX, toY);
    await composer.mouse.move(from.x, from.y);
    await composer.mouse.down();
    await composer.mouse.move(to.x, to.y, { steps: 6 });
    await composer.mouse.up();
  };
  const tilePixel = (x, y) => composer.evaluate(([px, py]) => {
    const { state, core } = window.__amyObjectComposer;
    return core.tilePixelColor(state.model, state.model.frames[state.frame], px, py);
  }, [x, y]);

  await composer.locator('.swatch[aria-label^="9 "]').click();
  await drag(2, 2, 13, 2);
  await drag(2, 13, 13, 13);
  await drag(2, 2, 2, 13);
  await drag(13, 2, 13, 13);
  assert.equal(await tilePixel(7, 2), 9, "a fast mouse drag draws an unbroken line");
  assert.equal(await tilePixel(13, 8), 9);
  await composer.locator('[data-tool="fill"]').click();
  await composer.locator('.swatch[aria-label^="4 "]').click();
  const inside = await cell(8, 8);
  await composer.mouse.click(inside.x, inside.y);
  assert.equal(await tilePixel(8, 8), 4, "fill colours the inside");
  assert.equal(await tilePixel(7, 2), 9, "fill keeps the outline");
  assert.equal(await tilePixel(0, 0), 0, "fill stays inside the outline");

  // Sprite layer: draw a diagonal, then move the layer with the nudge pad.
  await composer.locator("#targets .target", { hasText: "Sprite 1" }).click();
  await composer.locator('[data-tool="pencil"]').click();
  await composer.locator('.swatch[aria-label^="11 "]').click();
  await drag(0, 0, 15, 15);
  await composer.locator('[data-nudge="0,-1"]').click({ clickCount: 1 });
  await composer.locator('[data-nudge="0,-1"]').click();
  let layer = await composer.evaluate(() => window.__amyObjectComposer.state.model.frames[0].layers[0]);
  assert.equal(layer.color, 11);
  assert.equal(layer.dy, -2);
  assert.ok(layer.rows.every((row, index) => row === (0x8000 >> index)), "the diagonal is stored in the sprite layer");

  // Undo and redo.
  await composer.locator("#btnUndo").click();
  assert.equal(await composer.evaluate(() => window.__amyObjectComposer.state.model.frames[0].layers[0].dy), -1);
  await composer.locator("#btnRedo").click();
  assert.equal(await composer.evaluate(() => window.__amyObjectComposer.state.model.frames[0].layers[0].dy), -2);

  // Second frame, then send.
  await composer.locator("#btnCopyFrame").click();
  await composer.locator('[data-nudge="1,0"]').click();
  assert.equal(await composer.locator("#frames .frame").count(), 2);
  assert.match(await composer.locator("#code").textContent(), /data Hero object size 2,2 sprites 1\n {2}frame tiles 128,129,130,131 sprites 0,11,0,-2\n {2}frame tiles 128,129,130,131 sprites 0,11,1,-2/);
  if (screenshotDir) await composer.screenshot({ path: join(screenshotDir, "object-composer-desktop.png") });
  await composer.locator("#btnSendStudio").click();
  await composer.waitForFunction(() => document.getElementById("status").dataset.kind !== "");
  assert.match(await composer.locator("#status").textContent(), /Sent Hero to .*1 source block \(0 replaced, 1 added\) and 1 project file/);

  const studioSource = await studio.evaluate(() => document.getElementById("sourceEditor").value);
  assert.match(studioSource, /' >>> amy-tool object-composer:Hero/);
  assert.ok(studioSource.indexOf("sub LoadHeroGraphics:") < studioSource.indexOf("sub start:"), "the block lands before the program's routines");

  // Sending again replaces the block instead of adding a second copy.
  await composer.locator("#btnSendStudio").click();
  await composer.waitForFunction(() => /1 replaced/.test(document.getElementById("status").textContent));
  const resent = await studio.evaluate(() => document.getElementById("sourceEditor").value);
  assert.equal(resent.split("' >>> amy-tool object-composer:Hero").length, 2, "exactly one managed block");

  // Studio compiles the program with the received object.
  await studio.bringToFront();
  await studio.locator("#btnCompile").click();
  try {
    await studio.waitForFunction(() => !document.getElementById("btnDownloadRom").disabled, null, { timeout: 60000 });
  } catch (error) {
    const status = await studio.evaluate(() => document.getElementById("status")?.textContent || document.querySelector("[id*=tatus]")?.textContent || "");
    if (screenshotDir) await studio.screenshot({ path: join(screenshotDir, "studio-compile-failed.png") });
    throw new Error(`Studio did not finish compiling the received object. Status: ${status.slice(0, 600)}`);
  }
  if (screenshotDir) await studio.screenshot({ path: join(screenshotDir, "studio-after-send.png") });

  // The drawing comes back from the project.
  await composer.bringToFront();
  await composer.locator("#btnNew").click();
  assert.equal(await tilePixel(8, 8), 0);
  await composer.locator("#btnOpenStudio").click();
  await composer.locator("#studioFiles button", { hasText: "objects/Hero.amyobj.json" }).click();
  await composer.waitForFunction(() => /Opened objects\/Hero/.test(document.getElementById("status").textContent));
  assert.equal(await tilePixel(8, 8), 4, "Open from Studio restores the drawing");
  await context.close();

  // ---- Phone: touch drawing and layout ----
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const touchPage = await phone.newPage();
  touchPage.on("pageerror", (error) => errors.push(`phone: ${error.message}`));
  await touchPage.goto(`${base}/object-composer/`);
  await touchPage.waitForFunction(() => window.__amyObjectComposer);
  const overflow = await touchPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `the page must not scroll sideways on a phone (overflow ${overflow}px)`);
  const smallest = await touchPage.evaluate(() => Math.min(...[...document.querySelectorAll(".tool, .swatch, .target")].map((element) => element.getBoundingClientRect().height)));
  assert.ok(smallest >= 44, `touch targets are at least 44px tall (found ${smallest})`);
  await touchPage.locator("#stageCanvas").scrollIntoViewIfNeeded();
  const box = await touchPage.locator("#stageCanvas").boundingBox();
  const zoom = await touchPage.evaluate(() => window.__amyObjectComposer.state.zoom);
  const scale = box.width / await touchPage.evaluate(() => document.getElementById("stageCanvas").width);
  await touchPage.touchscreen.tap(box.x + (5 + 16 + 0.5) * zoom * scale, box.y + (6 + 16 + 0.5) * zoom * scale);
  const tapped = await touchPage.evaluate(() => {
    const { state, core } = window.__amyObjectComposer;
    return core.tilePixelColor(state.model, state.model.frames[0], 5, 6);
  });
  assert.equal(tapped, 15, "a finger tap paints the pixel under it");
  if (screenshotDir) await touchPage.screenshot({ path: join(screenshotDir, "object-composer-phone.png"), fullPage: true });
  await Promise.all([
    touchPage.waitForURL(`${base}/`),
    touchPage.locator("#backToStudio").tap()
  ]);
  await phone.close();

  assert.deepEqual(errors, [], "no uncaught page errors");
  console.log("object composer browser (mouse, touch, Studio round trip, compile): PASS");
} finally {
  await browser.close();
  server.close();
}
