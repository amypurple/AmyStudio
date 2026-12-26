#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP scrolling runtime: set AMY_COLECO_BIOS or COLECO_BIOS.");
  process.exit(0);
}

const planes = [
  { name: "Stars", columns: 8, rows: 2, slot: 128, line: 2, end: 4, divisor: 8 },
  { name: "Ridge", columns: 16, rows: 2, slot: 144, line: 4, end: 6, divisor: 4 },
  { name: "Mesas", columns: 16, rows: 1, slot: 176, line: 7, end: 8, divisor: 2 },
  { name: "Ground", columns: 8, rows: 2, slot: 192, line: 8, end: 24, divisor: 1 }
];
const artFile = process.env.AMY_SCROLL_PROTOTYPE_ART;
const prototype = artFile ? JSON.parse(readFileSync(artFile, "utf8")) : null;
const names = new Array(768).fill(0);
const colors = new Array(86 * 8).fill(0xF1);
function data(name, bytes) {
  const lines = ["data " + name + " bytes"];
  for (let i = 0; i < bytes.length; i += 16) lines.push(bytes.slice(i, i + 16).join(","));
  return [...lines, "end data"];
}
for (const [index, plane] of planes.entries()) {
  plane.art = prototype?.[index] ?? Array.from({ length: plane.columns * plane.rows * 8 }, (_, i) =>
    (i * 37 + Math.floor(i / 7) * 39 + index * 49) & 255);
  for (let row = plane.line; row < plane.end; row += 1) {
    for (let col = 0; col < 32; col += 1) {
      names[row * 32 + col] = plane.slot + (col % plane.columns) * plane.rows + (row - plane.line) % plane.rows;
    }
  }
}
const objectArt = Array.from({ length: 32 }, (_, i) => i < 16 ? 0xB6 : 0x5B);
const program = [
  'project "Native scroll runtime"',
  "u16 Camera = 0", "u8 Speed = 2", "u8 Count = 0", "u8 Ready = 0",
  ...planes.map(({ name, columns, rows, slot }) => "strip " + name + " from " + name + "Art columns " + columns + " rows " + rows + " at " + slot),
  "shifted tiles Dome from DomeArt size 16,16 at 208",
  "on vblank Upload",
  "tile screen shared", "screen off", "nmi off",
  "copy Names count 768 to vram.name",
  "copy Colors count 688 to vram.color + 1024",
  "copy EmptySprites count 1 to vram.spr_attr",
  "put shifted Dome at 5,17",
  ...planes.map(({ name }) => "scroll strip " + name + " to 0"),
  "shift tiles Dome to 0",
  "flush vram", "screen on", "Ready = 1",
  "ScrollAgain:",
  "Camera = Camera + Speed", "inc Count",
  "if Count = 0 then Speed = 4",
  "if Count = 64 then Speed = 1",
  "if Count = 128 then Speed = 254",
  "if Count = 192 then Speed = 252",
  "if Speed >= 252 then Camera = Camera - 256",
  ...planes.map(({ name, divisor }) => "scroll strip " + name + " to Camera" + (divisor > 1 ? " >> " + Math.log2(divisor) : "")),
  "shift tiles Dome to -Camera",
  "wait", "goto ScrollAgain",
  "sub Upload:", "  flush vram", "end sub",
  ...planes.flatMap(({ name, art }) => data(name + "Art", art)),
  ...data("DomeArt", objectArt),
  ...data("Names", names), ...data("Colors", colors), ...data("EmptySprites", [208]), ""
].join("\n");

const temp = mkdtempSync(join(tmpdir(), "amy-scroll-"));
try {
  const source = join(temp, "scroll.amy");
  writeFileSync(source, program);
  const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];
  for (const profile of profiles) {
    const rom = join(temp, "scroll.rom");
    const symbols = join(temp, "scroll.sym");
    const args = [join(root, "tools/amyc.mjs"), source, "--opt", profile, "--output", rom, "--symbols", symbols];
    const build = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
    assert.equal(build.status, 0, build.error?.message || build.stdout + build.stderr);
    const map = new Map([...readFileSync(symbols, "utf8").matchAll(/^(\w+):\s+equ\s+\$([0-9a-f]+)/gim)]
      .map(([, label, address]) => [label.toLowerCase(), Number.parseInt(address, 16)]));
    const symbol = (label) => {
      assert.ok(map.has(label.toLowerCase()), "Missing symbol " + label);
      return map.get(label.toLowerCase());
    };
    for (const region of profile === "off" ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
      const core = await GearcolecoTestCore.create({ seed: 0x50345343 });
      try {
        core.loadBios(readFileSync(biosPath));
        core.loadRom(readFileSync(rom), { region });
        core.setAccurateVdpTiming(true);
        for (let f = 0; f < 30; f += 1) core.runFrame();
        assert.equal(core.readRam(symbol("AMY_UVAR_Ready"), 1)[0], 1, "Boot");
        const registers = core.getVdpRegisters();
        assert.equal(registers[4], 0, "Shared pattern table");
        const nameBase = (registers[2] & 15) << 10;
        const actualNames = core.readVram(nameBase, 768);
        for (let row = 0; row < 2; row += 1) {
          for (let col = 0; col < 3; col += 1) names[(17 + row) * 32 + 5 + col] = 208 + col * 2 + row;
        }
        assert.deepEqual(actualNames, Uint8Array.from(names), "NAME table is static");
        const entry = symbol("AMY_SCROLL_FLUSH");
        const exit = symbol("AMY_OPTIMIZER_TIMING_END_SCROLL_FLUSH");
        const nmi = symbol("Nmi");
        const wait = symbol("AMY_WAIT_FRAMES_SAFE");
        core.setExecuteBreakpoint(entry);
        core.setExecuteBreakpoint(exit);
        core.setExecuteBreakpoint(nmi);
        core.setExecuteBreakpoint(wait);
        const dropped = core.getDroppedVramAccesses();
        let start = null;
        let max = 0;
        let busyStart = null;
        let busyMax = 0;
        let transfers = 0;
        let previous = 0;
        const palette = new Map();
        const limit = profile === "off" ? 640 : 96;
        function checkFrame() {
          const patterns = core.readVram(0, 2048);
          const frame = core.getFramebufferView();
          for (let row = 2; row < 24; row += 1) {
            if (row === 6) continue;
            for (let col = 0; col < 32; col += 1) {
              const pattern = names[row * 32 + col] * 8;
              for (let y = 0; y < 8; y += 1) {
                const bits = patterns[pattern + y];
                for (let x = 0; x < 8; x += 1) {
                  const bit = Number(Boolean(bits & (128 >> x)));
                  const color = frame.pixels[(row * 8 + y) * 256 + col * 8 + x];
                  if (!palette.has(bit)) palette.set(bit, color);
                  assert.equal(color, palette.get(bit), "Raster disagrees with VRAM (tearing)");
                }
              }
            }
          }
        }

        let painted = 0;
        for (let event = 0; event < (limit + 3) * 7 && painted < limit; event += 1) {
          const result = core.runFrame();
          if (result.breakpointHit && result.pc === nmi) {
            assert.equal(busyStart, null, "The previous frame missed the wait");
            busyStart = core.getMasterClockCycles();
          } else if (result.breakpointHit && result.pc === wait && busyStart !== null) {
            busyMax = Math.max(busyMax, core.getMasterClockCycles() - busyStart);
            busyStart = null;
          } else if (result.breakpointHit && result.pc === entry) {
            assert.equal(start, null, "previous flush did not finish");
            start = core.getMasterClockCycles();
          } else if (result.breakpointHit && result.pc === exit && start !== null) {
            max = Math.max(max, core.getMasterClockCycles() - start);
            start = null;
            transfers += 1;
            const ram = core.readRam(symbol("AMY_UVAR_Camera"), 2);
            const camera = ram[0] + ram[1] * 256;
            assert.notEqual(camera, previous, "camera should advance between uploads");
            previous = camera;
            const object = core.readVram(208 * 8, 48);
            const objectPhase = (-camera) & 7;
            for (let col = 0; col < 3; col += 1) {
              for (let line = 0; line < 16; line += 1) {
                const left = col > 0 ? objectArt[(col - 1) * 16 + line] : 0;
                const right = col < 2 ? objectArt[col * 16 + line] : 0;
                assert.equal(object[col * 16 + line], ((left << (8 - objectPhase)) | (right >>> objectPhase)) & 255);
              }
            }
            for (const plane of planes) {
              const { divisor, art, columns, rows, slot } = plane;
              const shift = Math.floor(camera / divisor) % (columns * 8);
              const patterns = core.readVram(slot * 8, art.length);
              const columnBytes = rows * 8;
              for (let column = 0; column < columns; column += 1) {
                const from = (column + Math.floor(shift / 8)) % columns;
                const next = (from + 1) % columns;
                const fine = shift % 8;
                for (let line = 0; line < columnBytes; line += 1) {
                  const expected = ((art[from * columnBytes + line] << fine) | (art[next * columnBytes + line] >>> (8 - fine))) & 255;
                  assert.equal(patterns[column * columnBytes + line], expected, "Wrong pattern phase for " + plane.name);
                }
              }
            }
          } else if (!result.breakpointHit && transfers > 1) {
            checkFrame();
            painted += 1;
          }
        }
        assert.equal(painted, limit);
        assert.ok(transfers >= limit - 1 && transfers <= limit + 2, "Unexpected frame cadence");
        assert.equal(core.getDroppedVramAccesses(), dropped, "Dropped VRAM writes");
        const budget = core.getCyclesPerFrame();
        assert.ok(max > 0 && max < budget * 0.44, "Scrolling upload exceeded 44% of a frame");
        assert.ok(busyMax >= max && busyMax < budget * 0.50, "Active work exceeded half a frame");
        console.log(profile + " " + core.getRegionName() + ": " + limit + " frames, no tearing or drops; max upload " +
          max + "/" + budget + " cycles (" + (100 * max / budget).toFixed(1) + "%), max active " +
          busyMax + " cycles (" + (100 * busyMax / budget).toFixed(1) + "%)");
      } finally {
        core.destroy();
      }
    }
  }
  for (const [input, diagnostic] of [
    [program.replace("columns 8 rows 2 at 128", "columns 7 rows 2 at 128"), /invalid scroll geometry/i],
    [program.replace("rows 2 at 144", "rows 2 at 140"), /scroll tiles overlap/i],
    [program.replace("from StarsArt", "from MissingArt"), /requires 128 constant column-major pattern bytes/i]
  ]) {
    writeFileSync(source, input);
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source, "--opt", "off"], { cwd: root, encoding: "utf8" });
    assert.notEqual(build.status, 0);
    assert.match(build.stdout + build.stderr, diagnostic);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
