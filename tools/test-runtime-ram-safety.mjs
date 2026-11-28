#!/usr/bin/env node
// Four ways a program used to lose its variables or its mind, each run as a
// real ROM in every optimizer profile:
//   1. runtime cells placed on top of the first user variables when a
//      statement appears only after "then" on the same line
//   2. a data-only asm block inside a sub executed as code
//   3. str$ of an fp5 zero erasing RAM (LDIR with a zero count), and 0.5
//      printed as ".5"
//   4. a variable declared above the memory line sharing its address with
//      the first variable below it
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-ram-safety-"));
const bios = fs.readFileSync(path.join(root, "studio/bios/colecovision.rom"));
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];

async function run(name, source, profile, frames = 120) {
  const sourcePath = path.join(temp, `${name}.alexis`);
  const romPath = path.join(temp, `${name}-${profile}.rom`);
  const asmPath = path.join(temp, `${name}-${profile}.asm`);
  fs.writeFileSync(sourcePath, source);
  execFileSync(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--asm", asmPath, "--opt", profile], { cwd: root, stdio: "pipe" });
  const asm = fs.readFileSync(asmPath, "utf8");
  const rom = new Uint8Array(fs.readFileSync(romPath));
  rom[0] = 0x55; rom[1] = 0xAA;
  const core = await GearcolecoTestCore.create({ seed: 0x52414D53 });
  core.loadBios(bios);
  core.loadRom(rom, { region: GEARCOLECO_TEST_REGION.NTSC });
  for (let frame = 0; frame < frames; frame += 1) core.runFrame();
  const address = (symbol) => {
    const match = asm.match(new RegExp(`^${symbol}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})`, "m"));
    assert.ok(match, `${name}/${profile}: missing ${symbol}`);
    return parseInt(match[1], 16);
  };
  return {
    asm,
    ram: (variable, length = 1) => [...core.readRam(address(`AMY_UVAR_${variable}`), length)],
    text: (variable, length) => String.fromCharCode(...core.readRam(address(`AMY_UVAR_${variable}`), length)),
    address,
    destroy: () => core.destroy()
  };
}

try {
  for (const profile of profiles) {
    // 1. Inline statements still reserve their runtime cells.
    let result = await run("inline", [
      'project "Inline"', "u8 First = 0", "u8 Second = 0", "sub start:", "  text screen", "  cls with 0",
      "  First = 1", "  Second = 2",
      "  if First then put char 65 at 4,4", "  if First then backdrop blue", "  if First then fill 66 count 3 at 5,5",
      "  First += 10", "  Second += 10", "  screen on", "  loop forever", "end sub", ""
    ].join("\n"), profile);
    assert.deepEqual([result.ram("First")[0], result.ram("Second")[0]], [11, 12], `${profile}: user variables survive VDP statements written after "then"`);
    const firstUser = result.address("AMY_UVAR_First");
    for (const cell of ["VDP_GUARD_PENDING", "AMY_VDP_R7_SHADOW"]) {
      const match = result.asm.match(new RegExp(`^${cell}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})`, "m"));
      if (match) assert.ok(parseInt(match[1], 16) < firstUser, `${profile}: ${cell} is below the first user variable`);
    }
    result.destroy();

    // 2. Data inside a sub is not executed.
    result = await run("asmdata", [
      'project "AsmData"', "u8 Passed = 0", "sub start:", "  Worker", "  Passed += 4", "  loop forever", "end sub",
      "sub Worker:", "  Passed += 1", "  asm {", "WorkerTable:", "    db $C3,$00,$00", "  }", "  Passed += 2", "end sub", ""
    ].join("\n"), profile);
    assert.equal(result.ram("Passed")[0], 7, `${profile}: a data-only asm block inside a sub is skipped, and the sub continues`);
    result.destroy();

    // 3. fp5 text.
    result = await run("fp5", [
      'project "Fp5"', "u8 GuardBefore = 77", "fp5 Zero = 0", "fp5 Half = 0.5", "fp5 Neg = -0.25",
      "u8 ZeroText[16]", "u8 HalfText[16]", "u8 NegText[16]", "u8 GuardAfter = 88", "",
      "ZeroText = str$(Zero)", "HalfText = str$(Half)", "NegText = str$(Neg)", "loop forever", ""
    ].join("\n"), profile, 240);
    assert.deepEqual([result.ram("GuardBefore")[0], result.ram("GuardAfter")[0]], [77, 88], `${profile}: str$ of zero does not erase RAM`);
    assert.equal(result.text("ZeroText", 16), "0".padEnd(16), `${profile}: zero`);
    assert.equal(result.text("HalfText", 16), "0.5".padEnd(16), `${profile}: 0.5 keeps its leading zero`);
    assert.equal(result.text("NegText", 16), "-0.25".padEnd(16), `${profile}: -0.25 keeps its leading zero`);
    result.destroy();

    // 4. A variable above the memory line keeps its own address.
    result = await run("memory", [
      'project "Memory"', "u8 Before = 7", 'memory "colecovision_legacy_sdcc"', "u8 After = 9", "", "After = 3", "loop forever", ""
    ].join("\n"), profile);
    assert.notEqual(result.address("AMY_UVAR_Before"), result.address("AMY_UVAR_After"), `${profile}: distinct addresses`);
    assert.deepEqual([result.ram("Before")[0], result.ram("After")[0]], [7, 3], `${profile}: both values kept`);
    result.destroy();
  }
  console.log("PASS: runtime RAM safety (inline statements, asm data in subs, fp5 zero and small values, memory line; 5 profiles)");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
