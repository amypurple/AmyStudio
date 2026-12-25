#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP Mode 2 define transfer: set AMY_COLECO_BIOS or COLECO_BIOS to a ColecoVision OS7 dump.");
  process.exit(0);
}
const bios = readFileSync(biosPath);
const work = mkdtempSync(join(tmpdir(), "amy-mode2-define-"));
const cases = [
  { start: 0, count: 31, expression: "31" },
  { start: 32, count: 32, expression: "32" },
  { start: 64, count: 33, expression: "33" },
  { start: 100, count: 53, expression: "TileCount" },
  { start: 160, count: 64, expression: "64" }
].map((entry, index) => ({
  ...entry,
  pattern: Array.from({ length: entry.count * 8 }, (_, offset) => (offset * 13 + index * 17) & 255),
  colors: Array.from({ length: entry.count * 8 }, (_, offset) => (offset * 11 + index * 19) & 255)
}));

try {
  const lines = ["u8 TileCount = 53", "mode 2 screen"];
  for (const [index, item] of cases.entries()) {
    lines.push(`define chars Patterns${index} at ${item.start} count ${item.expression}`);
    lines.push(`define colors Colors${index} at ${item.start} count ${item.expression}`);
  }
  lines.push("loop forever");
  for (const [index, item] of cases.entries()) {
    lines.push(`data Patterns${index} bytes ${item.pattern.join(",")}`);
    lines.push(`data Colors${index} bytes ${item.colors.join(",")}`);
  }
  const source = join(work, "mode2.alexis");
  writeFileSync(source, lines.join("\n") + "\n");
  for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    const romPath = join(work, "mode2.rom");
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source, "--rom", romPath, "--opt", profile], {
      cwd: root, encoding: "utf8"
    });
    assert.equal(build.status, 0, build.error?.message || build.stderr);
    const core = await GearcolecoTestCore.create({ seed: 0x5652414d });
    try {
      core.loadBios(bios);
      core.loadRom(readFileSync(romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
      for (let frame = 0; frame < 30; frame++) core.runFrame();
      for (const item of cases) {
        for (const [base, expected, kind] of [[0x0000, item.pattern, "chars"], [0x2000, item.colors, "colors"]]) {
          for (let third = 0; third < 3; third++) {
            const address = base + third * 0x800 + item.start * 8;
            const actual = core.readVram(address, expected.length);
            const mismatch = expected.findIndex((value, offset) => actual[offset] !== value);
            assert.equal(mismatch, -1, `${profile}: define ${kind} count ${item.count}, third ${third}, first mismatch ${mismatch}`);
          }
        }
      }
    } finally {
      core.destroy();
    }
  }
  console.log("Mode 2 define transfer: PASS (all three thirds, 5 optimizer profiles)");
} finally {
  rmSync(work, { recursive: true, force: true });
}
