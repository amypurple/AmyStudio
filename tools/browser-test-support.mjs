// Shared launcher for the browser tests.
//
// Finding Playwright, in this order:
//   1. AMY_PLAYWRIGHT_DIR  a folder that contains node_modules/playwright
//   2. the repository's own node_modules (npm i -D playwright)
//   3. NODE_PATH / global installs
// Browser: bundled Chromium by default (npx playwright install chromium).
//   AMY_BROWSER_CHANNEL=msedge or chrome uses an installed browser instead,
//   which needs no download.
// AMY_REQUIRE_BROWSER=1 turns "Playwright not found" into a failure. Use it in
// any run whose result is reported as a pass: a skip is not a pass.
import { createRequire } from "node:module";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function loadPlaywright(testName) {
  const bases = [];
  if (process.env.AMY_PLAYWRIGHT_DIR) bases.push(pathToFileURL(join(resolve(process.env.AMY_PLAYWRIGHT_DIR), "x.mjs")).href);
  bases.push(import.meta.url);
  for (const base of bases) {
    try { return createRequire(base)("playwright"); } catch { /* next */ }
  }
  const message = `${testName}: Playwright was not found. Run "npm i -D playwright && npx playwright install chromium" in the repository, or set AMY_PLAYWRIGHT_DIR.`;
  if (process.env.AMY_REQUIRE_BROWSER === "1") {
    console.error("FAIL " + message);
    process.exit(1);
  }
  console.log("SKIP " + message);
  process.exit(0);
}

export async function launchBrowser(playwright) {
  const channel = process.env.AMY_BROWSER_CHANNEL || undefined;
  const browser = await playwright.chromium.launch(channel ? { channel } : {});
  console.log(`browser: ${channel || "chromium"} ${browser.version()}, playwright ${createRequireVersion(playwright)}`);
  return browser;
}

function createRequireVersion() {
  for (const base of [process.env.AMY_PLAYWRIGHT_DIR ? pathToFileURL(join(resolve(process.env.AMY_PLAYWRIGHT_DIR), "x.mjs")).href : null, import.meta.url]) {
    if (!base) continue;
    try { return createRequire(base)("playwright/package.json").version; } catch { /* next */ }
  }
  return "unknown";
}

const MIME = new Map([[".html", "text/html"], [".js", "text/javascript"], [".mjs", "text/javascript"], [".css", "text/css"], [".json", "application/json"],
  [".wasm", "application/wasm"], [".ico", "image/x-icon"], [".png", "image/png"], [".svg", "image/svg+xml"], [".md", "text/markdown"], [".rom", "application/octet-stream"]]);

// Static server for the repository root. Records every request that 404s.
export async function serveRepository(root) {
  const missing = [];
  const server = createServer(async (request, response) => {
    const requested = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    try {
      let file = resolve(root, `.${requested}`);
      if (!file.startsWith(root)) throw new Error("outside root");
      if ((await stat(file)).isDirectory()) file = join(file, "index.html");
      response.setHeader("Content-Type", MIME.get(extname(file).toLowerCase()) || "application/octet-stream");
      response.end(await readFile(file));
    } catch {
      missing.push(requested);
      response.statusCode = 404;
      response.end("Not found");
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${server.address().port}`, missing, close: () => server.close() };
}

// Collects everything that should make a run fail besides assertions.
// Requests to other hosts are listed in `external` instead: a test machine
// without internet must not fail for them, but the page should not need them.
export function watchPage(page, sink, external = []) {
  page.on("pageerror", (error) => sink.push(`uncaught: ${error.message}`));
  page.on("requestfailed", (request) => {
    const url = request.url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) sink.push(`request failed: ${url}`);
    else if (!external.includes(url)) external.push(url);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // The browser logs a generic line for every failed request; those are
    // already recorded above with their URL.
    if (/Failed to load resource/.test(message.text())) return;
    sink.push(`console.error: ${message.text()}`);
  });
  page.on("dialog", (dialog) => dialog.accept());
}
