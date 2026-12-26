#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lowerTimedQuanta } from "../studio/core/compiler/timedQuantum.js";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const lower = (body, budget = 93) => lowerTimedQuanta(
  [`timed asm quantum ${budget} {`, ...body.split("\n"), "}"], (line) => line
);
assert.throws(() => lower("xor a\njp z,Join\nnop\nJoin:\n.quantum"), /paths arrive at/);
assert.throws(() => lower("dec a\n.quantum\njp nz,Join\nJoin:\nret"), /flags from before/);
assert.throws(() => lower("ld a,1\n.quantum", 9), /cannot pad exactly/);
assert.throws(() => lower("ld a,1\n.quantum", 5), /exceeds/);
assert.throws(() => lower("jp Elsewhere"), /same timed block/);
assert.throws(() => lower("jr Nearby\nNearby:\nret"), /cannot prove/);
assert.throws(() => lower("ldir"), /cannot prove/);
assert.throws(() => lower("ld iyl,2"), /cannot prove/);
assert.equal(lower("out ($FF),a\n.quantum", 44).slots.get(3)[0],
  "; quantum 44 + 0 pad = 44 T-states, sample slot +21 when not due");

const root = join(import.meta.dirname, "..");
const bios = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(bios)) {
  console.log("Timed quantum validation: PASS. Runtime SKIP (set AMY_COLECO_BIOS or COLECO_BIOS).");
  process.exit(0);
}
const source = `
u8 RaysDrawn = 0
screen on
nmi off
call asm InitProbe
call asm RenderProbe
loop forever
asm {
InitProbe:
  ld iy,2
  ret
ProbeEmit:
  push af
  ld a,$d7
  out ($ff),a
  ld iyl,2
  pop af
  ret
}
timed asm quantum 94 using ProbeEmit {
RenderProbe:
  jp RayLoop
RayLoop:
  ld a,(RaysDrawn)
  inc a
  ld (RaysDrawn),a
  bit 0,a
  jp z,RayEven
  ld b,a
  jp RayJoin
RayEven:
  nop
  jp $+3
RayJoin:
  .quantum
  jp RayLoop
}
`;
const work = mkdtempSync(join(tmpdir(), "amy-timed-quantum-"));
try {
  const path = join(work, "probe.amy");
  const rom = join(work, "probe.rom");
  const sym = join(work, "probe.sym");
  const asm = join(work, "probe.asm");
  writeFileSync(path, source);
  for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), path, "--opt", profile,
      "--output", rom, "--symbols", sym, "--asm", asm], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
    assert.match(readFileSync(asm, "utf8"), /quantum 81 \+ 13 pad = 94 T-states/);
    const listing = readFileSync(sym, "utf8");
    const address = (label) => Number.parseInt(listing.match(new RegExp(`^${label}:\\s+equ\\s+\\$([0-9a-f]+)`, "im"))[1], 16);
    for (const region of profile === "off" ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
      const core = await GearcolecoTestCore.create({ seed: 0x5155414e });
      core.loadBios(readFileSync(bios));
      core.loadRom(readFileSync(rom), { region });
      core.setExecuteBreakpoint(address("ProbeEmit"));
      const times = [];
      for (let event = 0; event < 250 && times.length < 100; event += 1) {
        if (core.runFrame().breakpointHit) times.push(core.getMasterClockCycles());
      }
      assert.equal(times.length, 100);
      assert.equal(core.readRam(address("AMY_UVAR_RaysDrawn"), 1)[0], 200);
      assert.deepEqual([...new Set(times.slice(1).map((time, i) => time - times[i]))], [336]);
      console.log(`${profile} ${region === Region.NTSC ? "NTSC" : "PAL"}: 99 sample intervals of exactly 336 T-states`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
