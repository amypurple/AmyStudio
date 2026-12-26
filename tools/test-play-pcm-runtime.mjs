import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_INPUT, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP PCM runtime: set AMY_COLECO_BIOS or COLECO_BIOS.");
  process.exit(0);
}
const bios = readFileSync(biosPath);
const work = mkdtempSync(join(tmpdir(), "amy-pcm-"));
const source = join(work, "pcm.amy");
const pcmSize = 800;
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];

function reach(core, address) {
  core.setExecuteBreakpoint(address);
  try {
    for (let frame = 0; frame < 12; frame++) {
      if (core.runFrame().breakpointHit) return;
    }
  } finally {
    core.clearAllBreakpoints();
  }
  throw new Error("Breakpoint not reached at $" + address.toString(16));
}

try {
  writeFileSync(join(work, "tone.pcm4"), Uint8Array.from({ length: pcmSize }, (_, index) => 0x10 | (index & 15)));
  writeFileSync(source, [
    'asset Clip from "@project/tone.pcm4"',
    "u8 Started = 0", "u8 Pressed = 0", "u8 ActiveAfterStop = 0",
    "set sound table MusicTable areas 2", "screen on", "play song SongRows",
    "play pcm Clip", "if pcm playing then Started = 1", "asm {", "BeforeZero:", "nop", "}",
    "wait 0 frames", "asm {", "AfterZero:", "nop", "}",
    "wait 2 frames", "if joypad(1).button1.pressed then Pressed = 1",
    "asm {", "AfterTwo:", "nop", "}",
    "nmi off", "wait", "asm {", "AfterDisabled:", "nop", "}",
    "if pcm playing then play pcm Clip count 31", "asm {", "AfterReplace:", "nop", "}",
    "stop pcm", "if pcm playing then ActiveAfterStop = 1", "asm {", "AfterStop:", "nop", "}",
    "nmi on", "play pcm Clip count 3", "wait", "asm {", "AfterFinish:", "nop", "}", "loop forever",
    "asm {",
    "MusicTable:", "dw Voice1,$702B,Voice2,$7035",
    "SongRows:", "dw 120", "db $41,2", "dw 0",
    "Voice1:", "db $40,$60,$30,100,$50",
    "Voice2:", "db $80,$80,$30,100,$90", "}"
  ].join("\n") + "\n");
  const cases = profiles.map((profile) => [profile, GEARCOLECO_TEST_REGION.NTSC]);
  cases.push(["off", GEARCOLECO_TEST_REGION.PAL]);
  for (const [profile, region] of cases) {
    const romPath = join(work, "pcm.rom");
    const symbols = join(work, "pcm.sym");
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source, "--project-dir", work,
      "--rom", romPath, "--symbols", symbols, "--opt", profile], { cwd: root, encoding: "utf8" });
    assert.equal(build.status, 0, build.error?.message || build.stderr || build.stdout);
    const rom = readFileSync(romPath);
    const listing = readFileSync(symbols, "utf8");
    const address = (label) => {
      const match = listing.match(new RegExp("^" + label + ": equ \\$([0-9a-f]+)$", "im"));
      assert.ok(match, label);
      return parseInt(match[1], 16);
    };
    const core = await GearcolecoTestCore.create({ seed: 0x50434d34 });
    try {
      core.loadBios(bios);
      core.loadRom(rom, { region });
      const word = (location) => {
        const bytes = core.readRam(location, 2);
        return bytes[0] + 256 * bytes[1];
      };
      const remaining = () => word(address("AMY_PCM_REMAINING"));
      reach(core, address("BeforeZero"));
      assert.equal(remaining(), pcmSize, profile + ": start is non-blocking");
      assert.equal(core.readRam(address("AMY_UVAR_Started"), 1)[0], 1, profile + ": active query");
      reach(core, address("AfterZero"));
      assert.equal(remaining(), pcmSize, profile + ": wait 0 did not pump");
      core.setControllerMask(0, GEARCOLECO_TEST_INPUT.FIRE_LEFT);
      const writes = new Set();
      for (let pc = address("AMY_PCM_PAIR"); pc < address("AMY_PCM_FRAME_READY"); pc++) {
        const offset = pc - 0x8000;
        if (rom[offset] === 0xd3 && rom[offset + 1] === 0xff) writes.add(pc);
      }
      assert.equal(writes.size, 2);
      reach(core, [...writes][0]);
      const sampleClocks = [];
      for (let step = 0; step < 500 && sampleClocks.length < 8; step++) {
        if (writes.has(core.getPc())) sampleClocks.push(core.getMasterClockCycles());
        core.stepInstruction();
      }
      const uninterrupted = sampleClocks.slice(1).map((clock, index) => clock - sampleClocks[index])
        .filter((span) => span < 500);
      assert.ok(uninterrupted.length >= 5, profile + ": measured consecutive writes");
      assert.ok(uninterrupted.every((span) => span === 447), profile + ": PCM cadence " + uninterrupted.join(","));
      reach(core, address("PLAY_SOUNDS"));
      assert.equal(word(0x7026), address("AMY_PCM_CARRIER"), profile + ": PCM supplies tone 3 during OS7 output");
      assert.deepEqual([core.readRam(0x702b, 1)[0], core.readRam(0x7035, 1)[0]], [0x41, 0x82],
        profile + ": both music voices remain active");
      reach(core, address("AfterTwo"));
      const afterTwo = remaining();
      assert.ok(afterTwo < pcmSize && afterTwo > 0, profile + ": sample advances during frame waits");
      assert.equal(core.readRam(address("AMY_UVAR_Pressed"), 1)[0], 1, profile + ": wait updates input edges");
      assert.notEqual(word(0x7026), address("AMY_PCM_CARRIER"), profile + ": BIOS pointer restored");
      reach(core, address("AfterDisabled"));
      assert.equal(remaining(), afterTwo, profile + ": NMI-off wait returns and pauses PCM");
      reach(core, address("AfterReplace"));
      assert.equal(remaining(), 31, profile + ": new clip replaces the current sample");
      assert.equal(word(address("AMY_PCM_POINTER")), address("Asset_Clip"), profile + ": replacement starts at byte zero");
      reach(core, address("AfterStop"));
      assert.equal(remaining(), 0, profile + ": stop clears active sample");
      assert.equal(core.readRam(address("AMY_UVAR_ActiveAfterStop"), 1)[0], 0, profile + ": stopped query");
      reach(core, address("AfterFinish"));
      assert.equal(remaining(), 0, profile + ": short clip ends without blocking extra frames");
    } finally {
      core.destroy();
    }
  }
  for (const [program, options, error] of [
    ['on vblank Hook\nloop forever\nsub Hook:\n  stop pcm\nend sub', [], /outside on vblank/i],
    ['play pcm Clip count 65536', [], /0\.\.65535/],
    ['stop pcm', ["--target", "adam-native-program"], /standalone ColecoVision cartridge/]
  ]) {
    writeFileSync(source, program + "\n");
    const build = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source, ...options],
      { cwd: root, encoding: "utf8" });
    assert.notEqual(build.status, 0, program);
    assert.match(build.stderr + build.stdout, error);
  }
  console.log("Non-blocking PCM with music and normal waits: PASS (447 cycles/sample, five NTSC profiles and PAL Off)");
} finally {
  rmSync(work, { recursive: true, force: true });
}
