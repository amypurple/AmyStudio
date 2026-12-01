#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];
const counts = [0, 1, 5, 7, 8, 9, 11, 15, 16];
const checks = [];
const source = ["u16 U = $A55A", "i16 S = -12345"];
for (const count of counts) {
  for (const [type, name, expression, expected] of [
    ["u16", `UL${count}`, `U << ${count}`, (0xA55A << count) & 0xFFFF],
    ["u16", `UR${count}`, `U >> ${count}`, 0xA55A >>> count],
    ["i16", `SR${count}`, `S >> ${count}`, (-12345 >> count) & 0xFFFF]
  ]) {
    source.push(`${type} ${name} = 0`);
    checks.push({ name, expression, expected });
  }
}
source.push("u8 HistoryByte = $EF", "u16 HistoryReadA = $42A5", "u8 Complete = 0", "", "sub start:");
for (const check of checks) source.push(`  ${check.name} = ${check.expression}`);
source.push("  HistoryReadA += HistoryByte << 8");
checks.push({ name: "HistoryReadA", expression: "HistoryReadA += HistoryByte << 8", expected: 0x31A5 });
source.push("  Complete = 1", "  loop forever", "end sub", "");

function addressOf(asm, symbol) {
  const match = asm.match(new RegExp(`^${symbol}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})$`, "m"));
  assert.ok(match, `missing ${symbol}`);
  return Number.parseInt(match[1], 16);
}

const temp = mkdtempSync(join(tmpdir(), "amy-shift16-constant-"));
try {
  const sourcePath = join(temp, "shift16.alexis");
  writeFileSync(sourcePath, source.join("\n"), "utf8");
  const bios = readFileSync(process.env.AMY_COLECO_BIOS || resolve(root, "studio/bios/colecovision.rom"));
  for (const profile of profiles) {
    const asmPath = join(temp, `${profile}.asm`);
    const romPath = join(temp, `${profile}.rom`);
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), sourcePath, "--asm", asmPath, "--rom", romPath, "--opt", profile], {
      cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024
    });
    assert.equal(build.status, 0, `${profile}: ${build.stdout || ""}${build.stderr || ""}`);
    const asm = readFileSync(asmPath, "utf8");
    assert.doesNotMatch(asm, /AMY_SHIFT16_LOOP/, `${profile}: constant shift retained a runtime loop`);
    const ur11Store = asm.indexOf("ld (AMY_UVAR_UR11),hl");
    const ur11Load = asm.lastIndexOf("ld hl,(AMY_UVAR_U)", ur11Store);
    const optimizedUnsigned = ur11Load >= 0 && ur11Store >= 0 ? asm.slice(ur11Load, ur11Store) : "";
    assert.match(optimizedUnsigned, /ld l,h\s+ld h,0\s+srl l\s+srl l\s+srl l/i,
      `${profile}: u16 >> 11 did not use the high-byte specialization`);
    assert.doesNotMatch(optimizedUnsigned, /srl h\s+rr l/i,
      `${profile}: u16 >> 11 retained full-width shift pairs`);
    const historyStart = asm.indexOf("ld a,(AMY_UVAR_HistoryByte)");
    const historyEnd = asm.indexOf("ld (AMY_UVAR_HistoryReadA),hl", historyStart);
    assert.ok(historyStart >= 0 && historyEnd > historyStart, `${profile}: missing history update`);
    const history = asm.slice(historyStart, historyEnd);
    assert.match(history, /ld h,l\s+ld l,0/i, `${profile}: missing byte placement for compound shift`);
    assert.doesNotMatch(history, /add hl,hl/i, `${profile}: compound shift still doubles HL`);
    const core = await GearcolecoTestCore.create({ seed: 0x53484946 });
    try {
      core.loadBios(bios);
      core.loadRom(readFileSync(romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
      const complete = addressOf(asm, "AMY_UVAR_Complete");
      for (let frame = 0; frame < 120 && core.readRam(complete, 1)[0] !== 1; frame += 1) core.runFrame();
      assert.equal(core.readRam(complete, 1)[0], 1, `${profile}: ROM did not complete`);
      for (const check of checks) {
        const bytes = core.readRam(addressOf(asm, `AMY_UVAR_${check.name}`), 2);
        assert.equal(bytes[0] | (bytes[1] << 8), check.expected, `${profile}: ${check.expression}`);
      }
    } finally {
      core.destroy();
    }
  }
  console.log(`Constant 16-bit shifts: PASS (${checks.length} cases x ${profiles.length} profiles)`);
} finally {
  if (process.env.AMY_KEEP_TEST_TEMP) console.log(`Kept test files: ${temp}`);
  else rmSync(temp, { recursive: true, force: true });
}
