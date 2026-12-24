#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || resolve(root, "studio/bios/colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP MegaCart CLI runtime: set AMY_COLECO_BIOS or COLECO_BIOS to a ColecoVision OS7 dump.");
  process.exit(0);
}
const temp = mkdtempSync(join(tmpdir(), "amy-megacart-cli-"));
const source = `
project "MegaCart CLI runtime"
memory "colecovision-megacart"
bank rom 64
u8 Index = 1
u8 Done = 0
u8 FrameValue = 0
on vblank ReadFixed
bank select 2
Done = Shared[Index]
nmi on
loop forever
sub ReadFixed:
  FrameValue = Shared[Index]
end sub
data Shared in fixed bytes 44,77,99
`;

function addressOf(asm, name) {
  const match = asm.match(new RegExp(`^AMY_UVAR_${name}\\s+EQU\\s+\\$([0-9A-F]+)`, "im"));
  assert.ok(match, `missing ${name} address`);
  return Number.parseInt(match[1], 16);
}

try {
  const bios = readFileSync(biosPath);
  const sourcePath = join(temp, "case.alexis");
  writeFileSync(sourcePath, source);
  for (const profile of profiles) {
    const asmPath = join(temp, `case-${profile}.asm`);
    const romPath = join(temp, `case-${profile}.rom`);
    const result = spawnSync(process.execPath, [
      resolve(root, "tools/amyc.mjs"), sourcePath,
      "--asm", asmPath, "--rom", romPath, "--opt", profile
    ], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    assert.equal(result.status, 0, `${profile}: ${result.stdout || ""}${result.stderr || ""}`);
    const asm = readFileSync(asmPath, "utf8");
    const rom = readFileSync(romPath);
    assert.equal(rom.length, 64 * 1024, `${profile}: source-selected MegaCart image size`);
    assert.deepEqual([...rom.subarray(3 * 16384, 3 * 16384 + 2)], [0x55, 0xAA], `${profile}: fixed-bank header`);
    const core = await GearcolecoTestCore.create({ seed: 0x4D434C49 });
    try {
      core.loadBios(bios);
      core.loadRom(rom, { region: GEARCOLECO_TEST_REGION.NTSC });
      assert.equal(core.isMegaCart(), true, `${profile}: emulator did not detect MegaCart`);
      for (let frame = 0; frame < 8; frame += 1) core.runFrame();
      assert.equal(core.readRam(addressOf(asm, "Done"), 1)[0], 77, `${profile}: fixed bank did not execute`);
      assert.equal(core.getRomBank(), 1, `${profile}: logical bank 2 was not selected`);
      assert.equal(core.readRam(addressOf(asm, "FrameValue"), 1)[0], 77, `${profile}: NMI did not read fixed data`);
    } finally {
      core.destroy();
    }
  }
  console.log(`MegaCart CLI runtime: PASS (${profiles.length} profiles)`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
