import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-rom-usage-"));
try {
  const source = join(temp, "main.amy");
  const manifest = join(temp, "banked.amy.json");
  const report = join(temp, "report.json");
  const rom = join(temp, "game.rom");
  writeFileSync(source, "loop forever\n");
  writeFileSync(manifest, JSON.stringify({
    version: 2,
    projectName: "ROM usage",
    target: { platform: "colecovision-megacart", romSizeKb: 64 },
    outputs: [{ name: "FIXED", type: "fixed-bank", sources: [{ path: "main.amy", kind: "amy" }] }]
  }));
  for (const [input, options, capacityBytes, imageBytes] of [
    [source, [], 32768, null],
    [source, ["--target", "colecovision-fujinet"], 30720, 32768],
    [manifest, [], 65536 - 3 * 64, 65536]
  ]) {
    const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), input, ...options,
      "--rom", rom, "--report-json", report, "--opt", "off"], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
    const output = JSON.parse(readFileSync(report, "utf8"));
    const { usedBytes, freeBytes } = output.romUsage;
    assert.ok(usedBytes > 0);
    assert.equal(output.romUsage.capacityBytes, capacityBytes);
    assert.equal(freeBytes, capacityBytes - usedBytes);
    assert.equal(output.romBytes, imageBytes ?? usedBytes);
    assert.equal(readFileSync(rom).length, output.romBytes);
    assert.match(result.stdout, new RegExp("^ROM  " + output.romBytes + " bytes .*" + capacityBytes + ".*" + freeBytes + " free", "m"));
  }
  console.log("CLI ROM usage: PASS (32K, FujiNet, MegaCart)");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
