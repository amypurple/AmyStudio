#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const root = join(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "amy-box-list-"));
const bios = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
const command = "box XPos,YPos size Width,Height overlaps boxes WX,WY size BoxW,BoxH count Limit";
const program = `
u16 XPos = 0, YPos = 0, Width = 0, Height = 0, BoxW = 0, BoxH = 0, Limit = 0
u16 WX[3], WY[2]
u8 BX[3], BY[2]
u8 Mode = 0, Hit = 0, LocalHit = 0
screen on
LocalProbe
Ready:
Hit = 0
if Mode = 0 then
  if ${command} then Hit = 1
else
  if Mode = 1 then
    if not (box XPos,YPos size Width,Height overlaps boxes WX,BY size BoxW,BoxH count Limit) then goto Done
    Hit = 1
  else
    if Mode = 2 then
      if box XPos,YPos size Width,Height overlaps boxes BX,WY size BoxW,BoxH count Limit then Hit = 1
    else
      if box XPos,YPos size Width,Height overlaps boxes BX,BY size BoxW,BoxH count Limit then Hit = 1
    end if
  end if
end if
Done:
goto Ready

sub LocalProbe:
  u16 LocalX[2]
  u8 LocalY[2]
  LocalX[0] = 726
  LocalY[0] = 100
  if box 721,102 size 10,10 overlaps boxes LocalX,LocalY size 16,16 count 1 then LocalHit = 1
  return
`;

function compile(source, profile = "off") {
  const input = join(work, "boxes.amy");
  const rom = join(work, "boxes.rom");
  const sym = join(work, "boxes.sym");
  writeFileSync(input, source);
  const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), input, "--opt", profile,
    "--output", rom, "--symbols", sym], { cwd: root, encoding: "utf8" });
  return { result, rom, sym, log: result.error?.message || result.stdout + result.stderr };
}

function stop(core, address) {
  core.setExecuteBreakpoint(address);
  for (let i = 0; i < 20; i += 1) {
    if (core.runFrame().breakpointHit) {
      core.clearExecuteBreakpoint(address);
      return;
    }
  }
  assert.fail("Missing collision breakpoint " + address.toString(16));
}

const cases = [
  [65535, 65535, 2, 2, 2, 2, 1, [65535, 10, 0], [65535, 10]],
  [65530, 65530, 20, 20, 2, 2, 1, [0, 10, 0], [0, 10]],
  [65535, 65535, 1, 1, 10, 10, 1, [65530, 10, 0], [65530, 10]],
  [0, 0, 1, 1, 65535, 65535, 1, [65535, 10, 0], [65535, 10]],
  [256, 512, 5, 5, 5, 5, 2, [251, 261, 5], [511, 516]],
  [256, 512, 5, 5, 5, 5, 2, [252, 261, 5], [511, 516]],
  [257, 513, 9, 7, 14, 20, 256, [0, 260, 0], [0, 518]],
  [257, 513, 9, 7, 14, 20, 0, [260, 260, 0], [518, 518]],
  [257, 513, 0, 7, 14, 20, 2, [260, 260, 0], [518, 518]],
  [257, 513, 9, 7, 14, 0, 2, [260, 260, 0], [518, 518]],
  [52, 76, 4, 4, 5, 5, 1, [45, 52, 52], [76, 76]],
  [52, 76, 4, 4, 5, 5, 3, [45, 40, 52], [76, 76]],
  [52, 76, 4, 4, 5, 5, 255, [45, 52, 0], [76, 76]]
];
let seed = 0x7832;
const random = (max) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed >>> 12) % max;
};
for (let i = 0; i < 70; i += 1) {
  const x = random(i < 35 ? 230 : 65536);
  const y = random(i < 35 ? 230 : 65536);
  cases.push([x, y, random(30), random(30), random(30), random(30), random(4),
    [Math.max(0, x + random(41) - 20), Math.max(0, x + random(41) - 20), x],
    [Math.max(0, y + random(41) - 20), Math.max(0, y + random(41) - 20)]]);
}

try {
  for (const [invalid, expected] of [
    [command.replace("count Limit", "count 3"), /exceeds the available 2/],
    [command.replace("count Limit", "count -1"), /unsigned integers/],
    [command.replace("boxes WX,WY", "boxes XPos,WY"), /u8 or u16 coordinate arrays/],
    [command.replace("XPos,YPos", "65536,YPos"), /unsigned integers/]
  ]) {
    const { result, log } = compile(program.replace(command, invalid));
    assert.notEqual(result.status, 0);
    assert.match(log, expected);
  }

  if (!existsSync(bios)) {
    console.log("Box-list diagnostics: PASS. Runtime SKIP (set AMY_COLECO_BIOS or COLECO_BIOS).");
  } else {
    for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
      const { result, rom, sym, log } = compile(program, profile);
      assert.equal(result.status, 0, log);
      const listing = readFileSync(sym, "utf8");
      const address = (name) => {
        const match = listing.match(new RegExp(`^${name}:\\s+equ\\s+\\$([0-9a-f]+)`, "im"));
        assert.ok(match, name);
        return Number.parseInt(match[1], 16);
      };
      const variable = (name) => address("AMY_UVAR_" + name);
      const ready = address("AMY_ULBL_Ready");
      const done = address("AMY_ULBL_Done");
      for (const region of profile === "off" ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
        const core = await GearcolecoTestCore.create({ seed: 0x423137 });
        core.loadBios(readFileSync(bios));
        core.loadRom(readFileSync(rom), { region });
        const pack = (words) => words.flatMap((word) => [word & 255, (word >> 8) & 255]);
        let hits = 0;
        for (const [x, y, w, h, bw, bh, n, xx, yy] of cases) {
          for (let mode = 0; mode < 4; mode += 1) {
            stop(core, ready);
            const { sp, ix, iy } = core.getCpuState();
            assert.equal(core.readRam(variable("LocalHit"), 1)[0], 1, "stack-local list missed");
            for (const [i, name] of ["XPos", "YPos", "Width", "Height", "BoxW", "BoxH", "Limit"].entries()) {
              core.writeRam(variable(name), pack([[x, y, w, h, bw, bh, n][i]]));
            }
            core.writeRam(variable("WX"), pack(xx));
            core.writeRam(variable("WY"), pack(yy));
            core.writeRam(variable("BX"), xx.map((value) => value & 255));
            core.writeRam(variable("BY"), yy.map((value) => value & 255));
            core.writeRam(variable("Mode"), [mode]);
            stop(core, done);
            assert.equal(core.getCpuState().sp, sp, "box-list leaked stack bytes");
            assert.equal(core.getCpuState().ix, ix, "box-list changed caller IX");
            assert.equal(core.getCpuState().iy, iy, "box-list changed caller IY");
            const hit = Boolean(w && h && bw && bh && xx.slice(0, Math.min(2, n)).some((cx, i) => {
              const tx = cx & (mode & 2 ? 255 : 65535);
              const ty = yy[i] & (mode & 1 ? 255 : 65535);
              return x < tx + bw && tx < x + w && y < ty + bh && ty < y + h;
            }));
            assert.equal(core.readRam(variable("Hit"), 1)[0], Number(hit),
              JSON.stringify({ mode, x, y, w, h, bw, bh, n, xx, yy }));
            hits += Number(hit);
          }
        }
        assert.ok(hits > 20);
        console.log(`${profile} ${region === Region.NTSC ? "NTSC" : "PAL"}: ${cases.length * 4} box-list cases matched, stack unchanged`);
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
