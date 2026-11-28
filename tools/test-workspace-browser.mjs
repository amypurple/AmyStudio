#!/usr/bin/env node
// The whole workspace in a real browser: a picture imported into the Object
// Composer, music sent from the tracker, both listed in Studio's Assets panel,
// played, used in the source, compiled, reopened in their tools, and removed.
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
  console.log("SKIP workspace browser test: Playwright is not installed.");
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
const browser = await chromium.launch({ executablePath: process.env.AMY_CHROMIUM_PATH || undefined,
  args: ["--autoplay-policy=no-user-gesture-required"] });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const studio = await context.newPage();
  studio.on("pageerror", (error) => errors.push(`studio: ${error.message}`));
  await studio.goto(`${base}/`);
  await studio.waitForSelector("#projectPanelTabAssets", { timeout: 30000 });
  await studio.waitForTimeout(1500);
  const program = ['project "Workspace Test"', "sub start:", "  tile screen", "  sprites 16x16", "  clear sprites", "  set sprite count 4", "  screen on", "  loop forever", "end sub", ""].join("\n");
  await studio.evaluate((text) => {
    const editor = document.getElementById("sourceEditor");
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, program);

  // ---- Object Composer: import a picture ----
  const composer = await context.newPage();
  composer.on("pageerror", (error) => errors.push(`composer: ${error.message}`));
  await composer.goto(`${base}/object-composer/?new=1`);
  await composer.waitForFunction(() => window.__amyObjectComposer);
  await composer.locator("#objectName").fill("Gem");
  await composer.locator("#objectName").press("Tab");
  await composer.locator("#layerCount").selectOption("2");
  // A 24x16 picture: a red block with a white shine and a yellow spark.
  const png = await composer.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 24; canvas.height = 16;
    const context2d = canvas.getContext("2d");
    context2d.fillStyle = "rgb(219,101,89)"; context2d.fillRect(3, 3, 18, 10);
    context2d.fillStyle = "rgb(255,255,255)"; context2d.fillRect(4, 4, 3, 3);
    context2d.fillStyle = "rgb(222,208,135)"; context2d.fillRect(17, 9, 2, 2);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await composer.locator("#pictureInput").setInputFiles({ name: "gem.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await composer.waitForFunction(() => /Imported gem\.png/.test(document.getElementById("status").textContent));
  const imported = await composer.evaluate(() => {
    const { state, core } = window.__amyObjectComposer;
    const shown = core.renderFrame(state.model, state.model.frames[0]);
    const at = (x, y) => shown.pixels[(y + core.STAGE_MARGIN) * shown.width + x + core.STAGE_MARGIN];
    return { width: state.model.width, height: state.model.height, body: at(10, 8), shine: at(5, 5), spark: at(17, 9), outside: at(0, 0), status: document.getElementById("status").textContent };
  });
  assert.deepEqual([imported.width, imported.height], [3, 2], "an untouched object takes the picture's size");
  assert.deepEqual([imported.body, imported.shine, imported.spark, imported.outside], [8, 15, 11, 0], "red body, white shine, yellow spark and transparent surround all survive");
  assert.match(imported.status, /sprite layers now show them/, "the status says what the sprite layers did");

  // Flip twice, copy to a second frame, onion skin, demo program.
  const snapshot = () => composer.evaluate(() => JSON.stringify(window.__amyObjectComposer.state.model.frames[window.__amyObjectComposer.state.frame].cells));
  const original = await snapshot();
  await composer.locator('[data-transform="flip-h"]').click();
  assert.notEqual(await snapshot(), original, "Flip changes the tiles");
  await composer.locator('[data-transform="flip-h"]').click();
  assert.equal(await snapshot(), original, "flipping back restores them");
  await composer.locator("#btnCopyLayer").click();
  await composer.locator("#btnAddFrame").click();
  await composer.locator("#btnPasteLayer").click();
  assert.equal(await snapshot(), original, "the tiles paste into the new frame");
  await composer.locator('[data-transform="down"]').click();
  await composer.locator("#btnOnion").click();
  assert.equal(await composer.locator("#btnOnion").getAttribute("aria-pressed"), "true");
  await composer.locator("#btnDemo").click();
  assert.match(await composer.locator("#demoCode").textContent(), /project "Gem demo"[\s\S]*draw object Gem frame Pose at X,Y using sprite 0/);
  if (screenshotDir) await composer.screenshot({ path: join(screenshotDir, "composer-import-demo.png") });
  await composer.locator("#demoDialog button[type=submit]").click();
  if (screenshotDir) await composer.screenshot({ path: join(screenshotDir, "composer-imported-picture.png") });
  await composer.locator("#btnSendStudio").click();
  await composer.waitForFunction(() => /Sent Gem/.test(document.getElementById("status").textContent));

  // ---- Music tracker: send the project ----
  const tracker = await context.newPage();
  tracker.on("pageerror", (error) => errors.push(`tracker: ${error.message}`));
  await tracker.goto(`${base}/os7-tracker/`);
  await tracker.waitForSelector("#mToStudio");
  await tracker.locator("#mToStudio").click();
  await tracker.waitForFunction(() => /Sent \d+ songs and \d+ effects/.test(document.getElementById("status").textContent), null, { timeout: 10000 });
  assert.match(await tracker.locator("#status").textContent(), /Sent 7 songs and 14 effects to .*set sound table FzSoundTable areas 6/);

  // ---- Studio: the Assets panel ----
  await studio.bringToFront();
  const source = () => studio.evaluate(() => document.getElementById("sourceEditor").value);
  assert.match(await source(), /' >>> amy-tool object-composer:Gem[\s\S]*' >>> amy-tool os7-tracker:Sound/);
  await studio.locator("#projectPanelTabAssets").click();
  await studio.waitForSelector('#assetHub .asset-card[data-asset="Gem"] canvas');
  await studio.waitForSelector('#assetHub .asset-row[data-sound="Pups on Parade"]');
  assert.equal(await studio.locator("#assetHub .asset-row[data-sound]").count(), 21, "seven songs and fourteen effects are listed");
  assert.match(await studio.locator('#assetHub .asset-card[data-asset="Gem"]').textContent(), /3x2 tiles, 2 sprites, 2 frames, \d+ bytes/);
  const thumbnailLit = await studio.locator('#assetHub .asset-card[data-asset="Gem"] canvas').evaluate((canvas) => {
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let red = 0;
    for (let index = 0; index < data.length; index += 4) if (data[index] === 219 && data[index + 1] === 101) red += 1;
    return red;
  });
  assert.ok(thumbnailLit > 100, "the thumbnail shows the object");

  // Click to hear: a song, then an effect; starting one stops the other.
  const songPlay = studio.locator('#assetHub .asset-row[data-sound="Pups on Parade"] .asset-row__play');
  const effectPlay = studio.locator('#assetHub .asset-row[data-sound="Jump"] .asset-row__play');
  await songPlay.click();
  await studio.waitForFunction(() => document.querySelector('#assetHub .asset-row[data-sound="Pups on Parade"] .asset-row__play').textContent === "Stop");
  // An effect lasts a fraction of a second, so click and read in one step.
  const afterEffect = await studio.evaluate(() => {
    const song = document.querySelector('#assetHub .asset-row[data-sound="Pups on Parade"] .asset-row__play');
    const effect = document.querySelector('#assetHub .asset-row[data-sound="Jump"] .asset-row__play');
    effect.click();
    return { song: song.textContent, effect: effect.textContent };
  });
  assert.deepEqual(afterEffect, { song: "Play", effect: "Stop" }, "starting an effect stops the song");
  await studio.waitForFunction(() => document.querySelector('#assetHub .asset-row[data-sound="Jump"] .asset-row__play').textContent === "Play", null, { timeout: 5000 });
  void effectPlay;

  // Use: put the cursor on "screen on" and insert the lines above it.
  await studio.evaluate(() => {
    const editor = document.getElementById("sourceEditor");
    const at = editor.value.indexOf("  screen on") + 4;
    editor.focus();
    editor.setSelectionRange(at, at);
  });
  await studio.locator("#assetHub .asset-row:has(code) button").click();
  await studio.locator('#assetHub .asset-row[data-sound="Pups on Parade"] button:text-is("Use")').click();
  await studio.locator('#assetHub .asset-card[data-asset="Gem"] button:text-is("Use")').click();
  const used = await source();
  assert.match(used, /  set sprite count 4\n  set sound table FzSoundTable areas 6\n  play sounds SndTiLead, SndTiTwo, SndTiNoise, SndTiPitch\n  LoadGemGraphics\n  draw object Gem frame 0 at 14,10 using sprite 0\n  update sprites\n  screen on\n/, "the lines land above the cursor line, indented like it");
  if (screenshotDir) await studio.screenshot({ path: join(screenshotDir, "studio-assets-panel.png") });
  await studio.locator("#btnCompile").click();
  try {
    await studio.waitForFunction(() => !document.getElementById("btnDownloadRom").disabled, null, { timeout: 90000 });
  } catch {
    throw new Error(`Studio did not compile the project with the object and the music: ${(await studio.locator("#status").textContent()).slice(0, 600)}`);
  }

  // Edit opens the object in the composer; the tracker reloads the project's music.
  const editHref = await studio.locator('#assetHub .asset-card[data-asset="Gem"] a').getAttribute("href");
  assert.match(editHref, /object-composer\/\?open=objects%2FGem\.amyobj\.json/);
  const reopened = await context.newPage();
  reopened.on("pageerror", (error) => errors.push(`reopened: ${error.message}`));
  await reopened.goto(`${base}/${editHref.replace(/^\.\//, "")}`);
  await reopened.waitForFunction(() => /Opened objects\/Gem/.test(document.getElementById("status").textContent), null, { timeout: 10000 });
  assert.equal(await reopened.locator("#objectName").inputValue(), "Gem");
  const trackerAgain = await context.newPage();
  await trackerAgain.goto(`${base}/os7-tracker/?from=studio`);
  await trackerAgain.waitForFunction(() => /Loaded the music of the project/.test(document.getElementById("status").textContent), null, { timeout: 10000 });

  // Remove asks twice, then takes the block and the file away.
  await studio.bringToFront();
  const remove = studio.locator('#assetHub .asset-card[data-asset="Gem"] button:text-is("Remove")');
  await remove.click();
  assert.match(await source(), /amy-tool object-composer:Gem/, "the first click only arms the button");
  await studio.locator('#assetHub .asset-card[data-asset="Gem"] button:text-is("Remove for good?")').click();
  await studio.waitForFunction(() => !document.querySelector('#assetHub .asset-card[data-asset="Gem"]'));
  assert.doesNotMatch(await source(), /amy-tool object-composer:Gem|GemTilePattern/);
  assert.match(await source(), /amy-tool os7-tracker:Sound/, "the music is untouched");
  // ---- New project from the Game starter ----
  await studio.locator("#btnNew").click();
  await studio.locator('input[name="newProjectTarget"][value="starter"]').check();
  await studio.locator("#newProjectName").fill("starter-test");
  await studio.locator("#btnCreateProject").click();
  await studio.waitForFunction(() => /draw object Hero frame Pose at X,Y/.test(document.getElementById("sourceEditor").value), null, { timeout: 10000 });
  await studio.locator("#projectPanelTabAssets").click();
  await studio.waitForSelector('#assetHub .asset-card[data-asset="Hero"] canvas');
  assert.match(await studio.locator('#assetHub .asset-card[data-asset="Hero"]').textContent(), /2x2 tiles, 3 sprites, 2 frames/);
  await studio.locator("#btnCompile").click();
  try {
    await studio.waitForFunction(() => !document.getElementById("btnDownloadRom").disabled && /Compile OK/.test(document.getElementById("status").textContent), null, { timeout: 90000 });
  } catch {
    throw new Error(`The Game starter did not compile in Studio: ${(await studio.locator("#status").textContent()).slice(0, 600)}`);
  }
  if (screenshotDir) await studio.screenshot({ path: join(screenshotDir, "studio-game-starter.png") });
  await context.close();

  // ---- Phone: the Assets panel fits ----
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on("pageerror", (error) => errors.push(`phone: ${error.message}`));
  await small.goto(`${base}/`);
  await small.waitForSelector("#projectPanelTabAssets", { timeout: 30000 });
  await small.waitForTimeout(1200);
  await small.locator("#projectPanelTabAssets").click();
  await small.waitForSelector("#assetHub .asset-hub__section");
  const overflow = await small.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `phone: the Assets tab must not widen the page (overflow ${overflow}px)`);
  if (screenshotDir) await small.screenshot({ path: join(screenshotDir, "studio-assets-phone.png") });
  // WAV import: the level choice exists and defaults to normalizing.
  const levelChoice = await small.evaluate(() => {
    const box = document.getElementById("wavPsgCapture");
    return box ? { checked: box.checked, label: box.closest("label")?.textContent.trim() } : null;
  });
  assert.ok(levelChoice, "the WAV import panel has the level choice");
  assert.equal(levelChoice.checked, false);
  assert.match(levelChoice.label, /Emulator recording/);
  await phone.close();

  assert.deepEqual(errors, [], "no uncaught page errors");
  console.log("workspace (picture import, tracker, Assets panel, click to hear, use, compile, reopen, remove, game starter): PASS");
} finally {
  await browser.close();
  server.close();
}
