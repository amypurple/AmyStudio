#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { compressBytes, decompressBytes } from "../studio/core/compression.js";
import { compressTiny, decompressTiny, expandTable, fitGroupAMYZ } from "../studio/vendor/retrocompress-lite/js/codecs/amyz.js";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-amyz-vram-"));
const bytes = Uint8Array.from({ length: 768 }, (_, i) => ((i >> 3) ^ (i * 13) ^ (i % 29)) & 0xFF);
const standalone = await compressBytes("amyz", bytes);
const tiny = compressTiny(bytes);
const shared = fitGroupAMYZ([bytes]);
const sharedStream = shared.streams[0];
const fastTable = expandTable(shared.table);
assert.deepEqual(await decompressBytes("amyz", standalone), bytes);
assert.deepEqual(decompressTiny(tiny), bytes);

function dataTable(name, values) {
  const rows = [];
  for (let offset = 0; offset < values.length; offset += 16) {
    rows.push(`  ${[...values.subarray(offset, offset + 16)].map((v) => `$${v.toString(16).padStart(2, "0")}`).join(",")}`);
  }
  return `data ${name} bytes\n${rows.join("\n")}\nend data\n`;
}

const source = `${dataTable("PackedAMYZ", standalone)}\n${dataTable("PackedTiny", tiny)}
${dataTable("PackedShared", sharedStream)}\n${dataTable("AMYZWidths", shared.table)}
${dataTable("AMYZFastTable", fastTable)}
screen off
decompress amyz PackedAMYZ to vram $2000
decompress amyzt PackedTiny to vram $2400
decompress amyzshared PackedShared with table AMYZWidths to vram $2800
decompress amyzfast PackedShared with table AMYZFastTable to vram $2C00
loop forever
`;

try {
  const sourcePath = join(temp, "amyz-vram.alexis");
  const romPath = join(temp, "amyz-vram.rom");
  writeFileSync(sourcePath, source);
  const result = spawnSync(process.execPath, [
    resolve(root, "tools/amyc.mjs"), sourcePath, "--rom", romPath, "--opt", "balanced"
  ], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.error?.stack || result.stdout || result.stderr);

  for (const accurate of [false, true]) {
    const core = await GearcolecoTestCore.create({ seed: 0x414D595A });
    const mode = accurate ? "realistic" : "compatible";
    try {
      core.loadBios(readFileSync(process.env.AMY_COLECO_BIOS || resolve(root, "studio/bios/colecovision.rom")));
      core.loadRom(readFileSync(romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
      core.setAccurateVdpTiming(accurate);
      for (let frame = 0; frame < 90; frame += 1) core.runFrame();
      assert.deepEqual(core.readVram(0x2000, bytes.length), bytes, `AMYZ standalone VRAM output (${mode})`);
      assert.deepEqual(core.readVram(0x2400, bytes.length), bytes, `AMYZ tiny VRAM output (${mode})`);
      assert.deepEqual(core.readVram(0x2800, bytes.length), bytes, `AMYZ shared-table VRAM output (${mode})`);
      assert.deepEqual(core.readVram(0x2C00, bytes.length), bytes, `AMYZ fast VRAM output (${mode})`);
    } finally {
      core.destroy();
    }
  }
  console.log(`AMYZ VRAM runtime: PASS (four variants, both VDP timing modes; ${bytes.length} bytes)`);
} finally {
  if (process.env.AMY_KEEP_TEST_TEMP) console.log(`Kept test files: ${temp}`);
  else rmSync(temp, { recursive: true, force: true });
}
