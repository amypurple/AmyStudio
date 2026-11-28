#!/usr/bin/env node
// Context help in the real Studio page: the strip under the editor follows the
// cursor, F1 searches the language reference, and an SGM program typed into
// the editor compiles. Needs Playwright with Chromium; skips cleanly without it.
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
  console.log("SKIP context help browser test: Playwright is not installed.");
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
  for (const viewport of [{ width: 1360, height: 860, name: "desktop" }, { width: 390, height: 780, name: "phone", hasTouch: true, isMobile: true }]) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: !!viewport.hasTouch, isMobile: !!viewport.isMobile });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${viewport.name}: ${error.message}`));
    await page.goto(`${base}/`);
    await page.waitForSelector("#sourceHelp .source-help__detail", { state: "attached", timeout: 30000 });
    await page.waitForTimeout(1500);
    const program = [
      'project "Help Test"',
      'memory "colecovision-sgm"',
      "u8 Map[6000]",
      "text screen",
      "ay mix tone 1 noise 0",
      "ay tone 0, hz 440",
      "ay volume 0, 12",
      'print at 6,10, "HELLO SGM"',
      "screen on",
      "loop forever",
      ""
    ].join("\n");
    const placeCaret = (needle) => page.evaluate(([text, find]) => {
      const editor = document.getElementById("sourceEditor");
      if (editor.value !== text) { editor.value = text; editor.dispatchEvent(new Event("input", { bubbles: true })); }
      const at = text.indexOf(find) + 3;
      editor.focus();
      editor.setSelectionRange(at, at);
      editor.dispatchEvent(new Event("keyup", { bubbles: true }));
    }, [program, needle]);
    const strip = async () => {
      await page.waitForTimeout(120);
      return { syntax: await page.locator("#sourceHelp .source-help__syntax").textContent(), detail: await page.locator("#sourceHelp .source-help__detail").textContent() };
    };

    await placeCaret("ay tone 0, hz 440");
    let help = await strip();
    assert.equal(help.syntax, "ay tone 0, hz 440", `${viewport.name}: the strip shows the statement's form`);
    assert.match(help.detail, /frequency in hertz/);
    await placeCaret('memory "colecovision-sgm"');
    help = await strip();
    assert.match(help.detail, /20 KB of variables/, `${viewport.name}: the SGM memory line explains itself`);
    await placeCaret("u8 Map[6000]");
    await page.waitForTimeout(120);

    if (viewport.name === "desktop") {
      await placeCaret("ay volume 0, 12");
      await strip();
      await page.locator("#sourceEditor").press("F1");
      await page.waitForFunction(() => document.getElementById("docsSearch")?.value === "ay volume", null, { timeout: 5000 });
      try {
        await page.waitForFunction(() => /0 to 15, or 16 to follow the envelope/.test(document.getElementById("docsContent")?.textContent || ""), null, { timeout: 10000 });
      } catch {
        throw new Error(`Docs search did not show the AY section: ${(await page.locator("#docsContent").textContent()).slice(0, 400)}`);
      }
      assert.equal(await page.locator("#docsSelect").inputValue(), "language", "F1 opens the language reference");
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "studio-context-help.png") });
      await page.locator("#btnCompile").click();
      try {
        await page.waitForFunction(() => !document.getElementById("btnDownloadRom").disabled, null, { timeout: 60000 });
      } catch {
        throw new Error(`Studio did not compile the SGM program: ${(await page.locator("#status").textContent()).slice(0, 500)}`);
      }
      assert.match(await page.locator("#status").textContent(), /window \$2000-\$6FFF/, "the browser build uses the module RAM window");
    } else {
      await placeCaret("ay volume 0, 12");
      await strip();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `phone: the help strip must not widen the page (overflow ${overflow}px)`);
      const height = await page.locator("#sourceHelp .source-help__docs").evaluate((element) => element.getBoundingClientRect().height);
      assert.ok(height >= 40, `phone: the Docs button is a touch-sized target (found ${height})`);
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "studio-context-help-phone.png") });
    }
    await context.close();
  }
  assert.deepEqual(errors, [], "no uncaught page errors");
  console.log("context help in Studio (cursor, F1, SGM compile, phone layout): PASS");
} finally {
  await browser.close();
  server.close();
}
