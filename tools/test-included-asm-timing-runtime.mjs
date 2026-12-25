#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-include-timing-"));
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
const bios = existsSync(biosPath) ? readFileSync(biosPath) : null;
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];

function symbol(symbols, name) {
  const address = symbols.get(name.toLowerCase());
  assert.ok(Number.isInteger(address), "Missing symbol " + name);
  return address;
}

async function measureEngine(rom, start, profile) {
  const core = await GearcolecoTestCore.create({ seed: 0x41534d49 });
  try {
    core.loadBios(bios);
    core.loadRom(rom, { region: GEARCOLECO_TEST_REGION.NTSC });
    core.setExecuteBreakpoint(start);
    let reached = false;
    for (let frame = 0; frame < 8 && !reached; frame++) reached = core.runFrame().breakpointHit;
    assert.ok(reached, profile + ": Engine entry");
    core.clearAllBreakpoints();
    const sp = core.getCpuState().sp;
    const [lo, hi] = core.readRam(sp, 2);
    const before = core.getMasterClockCycles();
    for (const offset of [3, 4, 7, 11, 13, 16]) {
      assert.equal(core.stepInstruction().pc, start + offset, profile + ": executed branch path");
    }
    assert.equal(core.stepInstruction().pc, lo + (hi << 8), profile + ": Engine return");
    const cycles = core.getMasterClockCycles() - before;
    assert.equal(core.readRam(0x7100, 1)[0], 0x5a, profile + ": Engine result");
    assert.ok(cycles > 0, profile + ": valid cycle measurement");
    return cycles;
  } finally {
    core.destroy();
  }
}

try {
  const source = join(temp, "main.alexis");
  writeFileSync(source, [
    "sub start:", "  call asm Engine", "  call asm Leaf", "  loop forever", "end sub",
    'include asm "@project/engine.inc"', 'include "@project/other.inc"'
  ].join("\n") + "\n");
  writeFileSync(join(temp, "engine.inc"), [
    "Engine:", '  include "@project/timing.inc"', "  jr .jump", "  nop",
    ".jump:", "  jp .done", "  nop", ".done:", "  ld a,$5A", "  ld ($7100),a", "  ret"
  ].join("\n") + "\n");
  writeFileSync(join(temp, "timing.inc"), "  jr $+3\n  inc hl\n  dec hl\n");
  writeFileSync(join(temp, "other.inc"), [
    "Leaf:", "  inc de", "  dec de", "  ret",
    "BiosCalls:", "  call $1FDC", "  call $1FDC", "  ret"
  ].join("\n") + "\n");

  let offCycles;
  for (const profile of profiles) {
    const romPath = join(temp, profile + ".rom");
    const symPath = join(temp, profile + ".sym");
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source,
      "--project-dir", temp, "--rom", romPath, "--symbols", symPath, "--opt", profile],
    { cwd: root, encoding: "utf8" });
    assert.equal(build.status, 0, build.error?.message || build.stderr || build.stdout);
    const rom = readFileSync(romPath);
    const symbols = new Map([...readFileSync(symPath, "utf8").matchAll(/^(\S+): equ \$([\dA-F]+)$/gim)]
      .map(([, name, address]) => [name.toLowerCase(), Number.parseInt(address, 16)]));
    const engine = symbol(symbols, "Engine");
    const target = symbol(symbols, "Engine.done");
    const bytesAt = (address, size) => [...rom.subarray(address - 0x8000, address - 0x8000 + size)];
    assert.equal(target, engine + 11, profile + ": local label within expanded include");
    assert.deepEqual(bytesAt(engine, 17), [
      0x18, 0x01, 0x23, 0x2b, 0x18, 0x01, 0x00, 0xc3, target & 0xff, target >> 8, 0x00,
      0x3e, 0x5a, 0x32, 0x00, 0x71, 0xc9
    ], profile + ": nested include instructions");
    const leaf = symbol(symbols, "Leaf");
    assert.deepEqual(bytesAt(leaf, 3), [0x13, 0x1b, 0xc9], profile + ": included leaf");
    assert.ok(rom.includes(Buffer.from([0xcd, leaf & 0xff, leaf >> 8])), profile + ": included leaf still called");
    assert.deepEqual(bytesAt(symbol(symbols, "BiosCalls"), 7), [0xcd, 0xdc, 0x1f, 0xcd, 0xdc, 0x1f, 0xc9],
      profile + ": included BIOS calls cannot become RST");
    if (bios) {
      const cycles = await measureEngine(rom, engine, profile);
      if (profile === "off") offCycles = cycles;
      assert.equal(cycles, offCycles, profile + ": Engine timing matches Off");
    }
  }
  console.log("Included ASM bytes and jump targets: PASS (5 profiles)");
  console.log(bios ? "Included ASM runtime: PASS (" + offCycles + " master clock cycles in every profile)"
    : "SKIP included ASM runtime: set AMY_COLECO_BIOS or COLECO_BIOS.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
