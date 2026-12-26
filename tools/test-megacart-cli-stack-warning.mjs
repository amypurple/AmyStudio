import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-megacart-stack-"));
try {
  const project = join(temp, "stack.amy.json");
  const report = join(temp, "report.json");
  writeFileSync(project, JSON.stringify({
    version: 2,
    projectName: "Stack warning",
    target: { platform: "colecovision-megacart", romSizeKb: 64 },
    outputs: [{ name: "FIXED", type: "fixed-bank", sources: [{ path: "main.amy", kind: "amy" }] }]
  }));

  for (const [size, headroom] of [[907, 14], [857, 64]]) {
    writeFileSync(join(temp, "main.amy"), `u8 Scratch[${size}]\nloop forever\n`);
    const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), project,
      "--report-json", report, "--opt", "off"], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
    assert.match(result.stdout, new RegExp(`${headroom}-byte stack headroom`));
    const build = JSON.parse(readFileSync(report, "utf8"));
    assert.equal(build.ramUsage.stackHeadroomBytes, headroom);
    const warning = build.diagnostics.find(({ severity, message }) =>
      severity === "warning" && /stack pointer/.test(message));
    if (headroom === 14) {
      assert.match(result.stderr, /WARN Only 14 byte.*overlap: Scratch/);
      assert.match(warning?.message || "", /Only 14 byte.*overlap: Scratch/);
    } else {
      assert.doesNotMatch(result.stderr, /WARN.*stack pointer/);
      assert.equal(warning, undefined);
    }
  }
  console.log("MegaCart CLI stack warning: PASS (14-byte warning, 64-byte boundary)");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
