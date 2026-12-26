#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const root = join(import.meta.dirname, "..");
const bios = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
const work = mkdtempSync(join(tmpdir(), "amy-raycast-"));
const map = Array.from({ length: 9 }, (_, y) => Array.from({ length: 32 }, (_, x) => {
  if (y === 0 || y === 8 || x === 0 || x === 31) return (x + y) % 5;
  if (x === 8 && y >= 3 && y <= 6) return 3;
  return 255;
}));
const palette = Array.from({ length: 30 }, (_, index) => 2 + index % 13);
const program = `
u16 CameraX = $0380, CameraY = $0480
u8 Bearing = 0, Presented = 0
mode 2 screen
screen on
nmi off
RenderLoop:
raycast view map Room at CameraX, CameraY heading Bearing into Columns
draw columns Columns with variants Walls
inc Presented
Bearing = Bearing + 17
goto RenderLoop
data Room bytes
${map.map((row) => row.join(",")).join("\n")}
end data
data Walls bytes ${palette.join(",")}
`;

function compile(source, profile = "off") {
  const path = join(work, "view.amy");
  const rom = join(work, "view.rom");
  const sym = join(work, "view.sym");
  writeFileSync(path, source);
  const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), path, "--opt", profile,
    "--output", rom, "--symbols", sym], { cwd: root, encoding: "utf8" });
  return { result, rom, sym, log: result.error?.message || result.stdout + result.stderr };
}

function until(core, address) {
  core.setExecuteBreakpoint(address);
  for (let frame = 0; frame < 120; frame += 1) {
    if (core.runFrame().breakpointHit) {
      core.clearExecuteBreakpoint(address);
      return;
    }
  }
  assert.fail("Breakpoint not reached at " + address.toString(16));
}

function nametable(columns) {
  const output = new Uint8Array(640);
  for (let row = 0; row < 10; row += 1) {
    const depth = 72 - row * 8;
    for (let x = 0; x < 32; x += 1) {
      const height = Math.max(0, Math.min(8, columns[x * 2] - depth));
      const color = columns[x * 2 + 1];
      output[row * 32 + x] = color + height;
      const lower = 19 - row;
      output[lower * 32 + x] = lower < 16
        ? height ? color + 8 + (height & 7) : 1
        : height ? 128 + (color >> 1) + (height & 7) : 128;
    }
  }
  return output;
}

try {
  for (const [source, diagnostic] of [
    [program.replace("nmi off\n", ""), /Use nmi off/],
    [program.replace(map[0].join(","), [255, ...map[0].slice(1)].join(",")), /closed border/],
    [program.replace(palette.join(","), "1,2"), /30 color nibbles/],
    [program.replace("mode 2 screen", "text screen"), /requires mode 2 screen/]
  ]) {
    const { result, log } = compile(source);
    assert.notEqual(result.status, 0);
    assert.match(log, diagnostic);
  }
  if (!existsSync(bios)) {
    console.log("Raycast diagnostics: PASS. Runtime SKIP (set AMY_COLECO_BIOS or COLECO_BIOS).");
    process.exitCode = 0;
  } else {
    for (const [profile, banked] of [
      ["off", false], ["safe", false], ["balanced", false], ["aggressive", false], ["experimental", false], ["off", true]
    ]) {
      const { result, log, rom, sym } = compile((banked ? "bank rom 64\n" : "") + program, profile);
      assert.equal(result.status, 0, log);
      const listing = readFileSync(sym, "utf8");
      const address = (label) => {
        const match = listing.match(new RegExp(`^${label}:\\s+equ\\s+\\$([0-9a-f]+)`, "im"));
        assert.ok(match, label);
        return Number.parseInt(match[1], 16);
      };
      for (const region of profile === "off" && !banked ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
        const core = await GearcolecoTestCore.create({ seed: 0x52415931 });
        core.loadBios(readFileSync(bios));
        core.loadRom(readFileSync(rom), { region });
        core.setAccurateVdpTiming(true);
        const view = address("AMY_RAY_VIEW");
        const draw = address("AMY_RAY_DRAW");
        const wait = address("AMY_RAY_WAIT");
        const columns = address("AMY_RAY_COLUMNS");
        const patterns = new Set();
        until(core, view);
        for (let update = 0; update < 8; update += 1) {
          if (update === 7) core.writeRam(address("AMY_RAY_PX"), [0, 0]);
          until(core, draw);
          const cast = core.readRam(columns, 64);
          if (update === 7) assert.ok(cast.every((value) => value === 0), "origin on a wall");
          else {
            assert.equal(cast.filter((value, index) => index % 2 === 0 && value >= 1 && value <= 80).length, 32);
            patterns.add(cast.join(","));
          }
          const front = core.getVdpRegisters()[2] & 15;
          const previous = core.readVram(front * 1024, 640);
          until(core, wait);
          assert.equal(core.getVdpRegisters()[2] & 15, front);
          const back = core.readRam(address("AMY_RAY_PAGE"), 1)[0] << 8;
          assert.ok(back === 0x1800 || back === 0x1C00);
          assert.notEqual(back, front * 1024);
          if (update) assert.deepEqual(core.readVram(front * 1024, 640), previous, "draw changed the visible page");
          const expected = nametable(cast);
          assert.deepEqual(core.readVram(back, 640), expected, "hidden page differs from the column model");
          until(core, view);
          assert.equal((core.getVdpRegisters()[2] & 15) * 1024, back);
          assert.deepEqual(core.readVram(back, 640), expected, "displayed page differs after flip");
          assert.equal(core.getVdpRegisters()[1] & 0x60, 0x40, "display on and VDP NMI off");
        }
        assert.ok(patterns.size > 4, "heading changes did not produce distinct views");
        assert.equal(core.getDroppedVramAccesses(), 0);
        console.log(`${profile} ${banked ? "MegaCart" : "32K"} ${region === Region.NTSC ? "NTSC" : "PAL"}: 8 complete flips, visible page intact, 0 dropped VRAM accesses`);
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
