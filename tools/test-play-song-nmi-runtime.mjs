import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP play song NMI runtime: set AMY_COLECO_BIOS or COLECO_BIOS.");
  process.exit(0);
}
const bios = readFileSync(biosPath);
const work = mkdtempSync(join(tmpdir(), "amy-song-nmi-"));
const allSlots = [0x41, 0x82, 0xc3, 0x04];

function reach(core, address, frames = 12) {
  core.clearAllBreakpoints();
  core.setExecuteBreakpoint(address);
  for (let i = 0; i < frames; i++) {
    if (core.runFrame().breakpointHit) {
      core.clearAllBreakpoints();
      return true;
    }
  }
  core.clearAllBreakpoints();
  return false;
}

function slots(core) {
  return Array.from({ length: 4 }, (_, index) => core.readRam(0x702b + index * 10, 1)[0]);
}

try {
  const source = join(work, "song.alexis");
  writeFileSync(source, [
    "set sound table SoundTable areas 4", "screen on", "wait", "call asm Delay",
    "play song SongRows", "loop forever", "asm {", "Delay:", "  ld bc,1",
    "DelayLoop:", "  dec bc", "  ld a,b", "  or c", "  jr nz,DelayLoop", "  ret",
    "SoundTable:", "  dw Voice1,$702B,Voice2,$7035,Voice3,$703F,Voice4,$7049",
    "SongRows:", "  dw 120", "  db $C1,2,3,4", "  dw 0",
    "Voice1:", "  db $40,$60,$30,30,$50",
    "Voice2:", "  db $80,$80,$30,30,$90",
    "Voice3:", "  db $C0,$A0,$30,30,$D0",
    "Voice4:", "  db $02,$34,30,0,0,$10", "}"
  ].join("\n") + "\n");

  for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    const output = join(work, "song.rom");
    const symbols = join(work, "song.sym");
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source,
      "--rom", output, "--symbols", symbols, "--opt", profile], { cwd: root, encoding: "utf8" });
    assert.equal(build.status, 0, build.error?.message || build.stderr || build.stdout);
    const listing = readFileSync(symbols, "utf8");
    const address = (label) => {
      const match = listing.match(new RegExp("^" + label + ": equ \\$([0-9a-f]+)$", "im"));
      assert.ok(match, label);
      return parseInt(match[1], 16);
    };
    const delay = address("Delay");
    const guard = address("NO_NMI");
    const rom = readFileSync(output);
    assert.equal(rom[delay - 0x8000], 0x01, "delay begins with LD BC,nn");
    const core = await GearcolecoTestCore.create({ seed: 0x534f4e47 });
    let overlap = false;
    try {
      core.loadBios(bios);
      for (let count = 1800; count <= 2150 && !overlap; count++) {
        rom.writeUInt16LE(count, delay - 0x8000 + 1);
        core.loadRom(rom, { region: GEARCOLECO_TEST_REGION.NTSC });
        assert.ok(reach(core, delay), profile + ": delay entry");
        assert.ok(reach(core, 0x0066, 3), profile + ": hardware NMI");
        const partial = slots(core).filter((value, index) => value === allSlots[index]).length;
        if (partial === 0 || partial === 4) continue;
        overlap = true;
        assert.equal(core.readRam(guard, 1)[0], 1, profile + ": NMI hit inside guarded row");
        assert.ok(reach(core, address("PLAY_SOUNDS"), 3), profile + ": next hardware sound update");
        assert.deepEqual(slots(core), allSlots, profile + ": all four slots published before playback");
        assert.deepEqual(Array.from({ length: 4 }, (_, index) => core.readRam(0x7030 + index * 10, 1)[0]),
          [30, 30, 30, 30], profile + ": all voices on the first tick");
        // The frame handler may set its own busy bit while servicing playback.
        assert.equal(core.readRam(guard, 1)[0] & 1, 0, profile + ": song suppression released");
        console.log(profile + ": NMI after " + partial + " of 4 slots, first playback received all four");
      }
      assert.ok(overlap, profile + ": swept delay must hit a partly loaded row");
    } finally {
      core.destroy();
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
