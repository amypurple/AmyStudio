#!/usr/bin/env node
// Autocomplete in a real browser: word matching, project names, context
// slots, "<" shown as text, and Tab walking through the placeholders.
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
  console.log("SKIP autocomplete browser test: Playwright is not installed.");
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
  await page.waitForSelector("#sourceEditor", { timeout: 30000 });
  await page.waitForTimeout(1500);
  const program = ['project "Complete"', "u8 PlayerX = 10", "u8 Pose = 0", "data Hero object size 2,2 sprites 1", "  frame tiles 128,129,130,131 sprites 0,15,0,0", "end data", "sub LoadGraphics:", "end sub", "sub start:", "  tile screen", "  ", "  loop forever", "end sub", ""].join("\n");
  const caretAt = program.indexOf("  \n  loop forever") + 2;
  const reset = async () => {
    await page.evaluate(([text, caret]) => {
      const editor = document.getElementById("sourceEditor");
      editor.value = text;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.focus();
      editor.setSelectionRange(caret, caret);
    }, [program, caretAt]);
  };
  const rows = () => page.evaluate(() => [...document.querySelectorAll("#sourceAutocomplete .autocomplete__item")].map((row) => ({
    label: row.querySelector(".autocomplete__label").childNodes[0].textContent,
    kind: row.querySelector(".autocomplete__kind")?.textContent || "",
    html: row.querySelector(".autocomplete__label").innerHTML
  })));
  const selected = () => page.evaluate(() => {
    const editor = document.getElementById("sourceEditor");
    return editor.value.slice(editor.selectionStart, editor.selectionEnd);
  });
  const currentLine = () => page.evaluate(() => {
    const editor = document.getElementById("sourceEditor");
    const start = editor.value.lastIndexOf("\n", editor.selectionStart - 1) + 1;
    const end = editor.value.indexOf("\n", editor.selectionStart);
    return editor.value.slice(start, end);
  });

  // Project statement first, then Tab through its placeholders.
  await reset();
  await page.keyboard.type("draw");
  await page.waitForSelector("#sourceAutocomplete:not(.hidden)");
  let list = await rows();
  assert.equal(list[0].label, "draw object Hero frame 0 at 8,8 using sprite 0", JSON.stringify(list.map((row) => row.label)));
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "autocomplete-project-statement.png") });
  await page.keyboard.press("Tab");
  assert.equal(await currentLine(), "  draw object Hero frame 0 at 8,8 using sprite 0");
  assert.equal(await selected(), "0", "first placeholder (the frame) is selected; Hero is a real name and is skipped");
  await page.keyboard.type("Pose");
  await page.keyboard.press("Tab");
  assert.equal(await selected(), "8");
  await page.keyboard.type("PlayerX");
  await page.keyboard.press("Tab");
  assert.equal(await selected(), "8");
  assert.equal(await currentLine(), "  draw object Hero frame Pose at PlayerX,8 using sprite 0");

  // Word matching and "<" rendered as text.
  await reset();
  await page.keyboard.type("spr col");
  await page.waitForSelector("#sourceAutocomplete:not(.hidden)");
  list = await rows();
  assert.ok(list.length && list.every((row) => /sprite/i.test(row.label)), JSON.stringify(list.map((row) => row.label)));
  await reset();
  await page.keyboard.type("do wh");
  await page.waitForSelector("#sourceAutocomplete:not(.hidden)");
  list = await rows();
  assert.ok(list.some((row) => row.label === "do while Counter < 10"), JSON.stringify(list.map((row) => row.label)));
  assert.ok(list.some((row) => row.html.includes("&lt;")), "the '<' of a statement is text, not markup");

  // Context slot with kind badges.
  await reset();
  await page.keyboard.type("gosub ");
  await page.waitForSelector("#sourceAutocomplete:not(.hidden)");
  list = await rows();
  assert.deepEqual(list.map((row) => row.label + ":" + row.kind), ["LoadGraphics:sub", "start:sub"]);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "autocomplete-context-slot.png") });
  await page.keyboard.press("Enter");
  assert.equal(await currentLine(), "  gosub LoadGraphics");
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log("PASS: autocomplete in the browser (project statement first, Tab through placeholders, word matching, context slots)");
} finally {
  await browser.close();
  server.close();
}
