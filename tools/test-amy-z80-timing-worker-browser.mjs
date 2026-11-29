import assert from "node:assert/strict";
import path from "node:path";
import { launchBrowser, loadPlaywright, serveRepository } from "./browser-test-support.mjs";

const root = path.resolve(process.argv[2] || ".");
const playwright = loadPlaywright("Amy Studio timing worker");
const server = await serveRepository(root);
let browser;
try {
  browser = await launchBrowser(playwright);
  const page = await browser.newPage();
  await page.route(`${server.base}/timing-test`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Timing test</title>" }));
  await page.goto(`${server.base}/timing-test`);
  const result = await page.evaluate(async () => {
    const worker = new Worker("/studio/core/pictureCompressionWorker.js", { type: "module" });
    const tables = [
      { name: "pattern", bytes: new Uint8Array(6144).fill(65) },
      { name: "color", bytes: new Uint8Array(6144).fill(48) },
      { name: "name", bytes: new Uint8Array(768).fill(32) }
    ];
    const evaluate = (id, data) => new Promise((resolve, reject) => {
      worker.onmessage = ({ data: reply }) => reply.id === id && resolve(reply);
      worker.onerror = (event) => reject(new Error(event.message));
      worker.postMessage({ id, codec: "mdkrle", ...data });
    });
    try {
      return [
        await evaluate(1, { pattern: tables[0].bytes, color: tables[1].bytes }),
        await evaluate(2, { components: tables })
      ];
    } finally {
      worker.terminate();
    }
  });
  for (const reply of result) {
    assert.equal(reply.candidate?.verified, true, JSON.stringify(reply).slice(0, 200));
    const timing = reply.candidate.z80DecodeTiming;
    assert.ok(timing.direct.patternCycles > 0);
    assert.ok(timing.direct.colorCycles > 0);
    assert.equal(timing["ram-upload"].stagingBytes, 6144);
  }
  assert.ok(result[1].candidate.z80DecodeTiming.direct.nameCycles > 0);
  console.log("Amy Studio console timing worker: PASS");
} finally {
  await browser?.close();
  server.close();
}
