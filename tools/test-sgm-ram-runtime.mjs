// Super Game Module support: `memory "colecovision-sgm"` gives 20 KB of
// variables at $2000-$6FFF, keeps OS7 working after the RAM switch, shows a
// notice on a console without the module, and the friendly AY statements write
// the registers they claim to. Every optimizer profile, run in the emulator.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { getRamLayout } from "../studio/ramLayouts.js";
import { getBuildContextDefines, resolveAmyBuildContext, sourceRequestsSgmRam } from "../studio/core/projectTargets.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-sgm-"));
const biosPath = process.env.AMY_COLECO_BIOS || path.join(root, "studio/bios/colecovision.rom");
const hasBios = fs.existsSync(biosPath);

function compile(name, source, profile = "balanced", extra = []) {
  const sourcePath = path.join(temp, `${name}.alexis`);
  const romPath = path.join(temp, `${name}-${profile}.rom`);
  const asmPath = path.join(temp, `${name}-${profile}.asm`);
  fs.writeFileSync(sourcePath, source);
  const run = spawnSync(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--asm", asmPath, "--opt", profile, ...extra], { cwd: root, encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}`, romPath, asmPath };
}
const addressOf = (asmPath, name) => {
  const match = fs.readFileSync(asmPath, "utf8").match(new RegExp(`^AMY_UVAR_${name}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})`, "m"));
  assert.ok(match, `missing address for ${name}`);
  return Number.parseInt(match[1], 16);
};
async function boot(romBytes, frames, each) {
  const core = await GearcolecoTestCore.create({ seed: 0x53474D });
  core.loadBios(fs.readFileSync(biosPath));
  core.loadRom(romBytes, { region: GEARCOLECO_TEST_REGION.NTSC });
  for (let frame = 0; frame < frames; frame += 1) { each?.(core, frame); core.runFrame(); }
  return core;
}
const rowText = (core, row) => String.fromCharCode(...core.readVram(0x1800 + row * 32, 32));

// ---- Layout and build context ----
const layout = getRamLayout("colecovision-sgm", {});
assert.equal(layout.userRamStart, 0x2000);
assert.equal(layout.userRamEndExclusive, 0x7000);
assert.equal(layout.stackTop, 0x73B9, "the OS7 stack keeps its address");
assert.equal(sourceRequestsSgmRam('project "X"\n  memory "colecovision-sgm"  \' big RAM\n'), true);
assert.equal(sourceRequestsSgmRam('\' memory "colecovision-sgm"\n'), false, "a commented line asks for nothing");
const context = resolveAmyBuildContext({ sourceText: 'memory "colecovision-sgm"\n', target: { platform: "colecovision-cartridge" } });
assert.equal(context.memoryProfile, "colecovision-sgm");
for (const capability of ["sgm", "sgm-ay", "sgm-ram"]) assert.ok(context.capabilities.includes(capability), capability);
assert.ok(getBuildContextDefines(context).includes("AMY_HAS_SGM_RAM"));
assert.equal(resolveAmyBuildContext({ sourceText: "", target: { platform: "colecovision-cartridge" } }).memoryProfile, "colecovision-cartridge");

// ---- Big RAM, OS7 still alive ----
const program = `project "SGM RAM Test"
memory "colecovision-sgm"
u8 Small = 7
u16 Sum = 0
u8 Big[8192]
u16 I = 0
u8 Moved = 0
u8 Ready = 0
sub start:
  tile screen
  for I = 0 to 8191
    Big[I] = 3
  next I
  Big[8191] = 99
  for I = 8000 to 8191
    Sum = Sum + Big[I]
  next I
  print at 4,4,"SGM OK"
  screen on
  Ready = 1
Again:
  wait
  if joypad(1).left then Moved = 1
  goto Again
end sub
`;
for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
  const build = compile("sgm", program, profile);
  assert.equal(build.status, 0, `${profile}: ${build.output}`);
  assert.match(build.output, /RAM\s+8199\/20480 bytes used/, `${profile}: the report counts the 20 KB window`);
  assert.equal(addressOf(build.asmPath, "Small"), 0x2000, `${profile}: variables start at $2000`);
  if (!hasBios) continue;
  const core = await boot(fs.readFileSync(build.romPath), 400, (emulator, frame) => {
    if (frame === 300) emulator.setControllerMask(0, 1 << 2);
  });
  try {
    assert.equal(core.readRam(addressOf(build.asmPath, "Ready"), 1)[0], 1, `${profile}: the program reached its main loop`);
    assert.equal(core.readRam(0x2000, 1)[0], 7, `${profile}: initialised variable lives in module RAM`);
    assert.equal(core.readRam(addressOf(build.asmPath, "Big") + 8191, 1)[0], 99, `${profile}: last byte of the 8 KB array`);
    const sum = core.readRam(addressOf(build.asmPath, "Sum"), 2);
    assert.equal(sum[0] | (sum[1] << 8), 191 * 3 + 99, `${profile}: 16-bit indexing across the array`);
    assert.equal(rowText(core, 4).slice(4, 10), "SGM OK", `${profile}: OS7 text output works after the RAM switch`);
    assert.equal(core.readRam(addressOf(build.asmPath, "Moved"), 1)[0], 1, `${profile}: NMI and the controller routines work after the RAM switch`);
  } finally {
    core.destroy();
  }
}

// ---- A console without the module ----
if (hasBios) {
  const build = compile("sgm", program, "balanced");
  const rom = fs.readFileSync(build.romPath);
  // Stand in for a missing module: make the RAM probe compare against a value
  // it never wrote, exactly what an unmapped $2000 produces.
  const probe = rom.indexOf(Buffer.from([0x36, 0xA5, 0x23, 0x36, 0x5A, 0x2B, 0x7E, 0xFE, 0xA5]));
  assert.ok(probe > 0, "RAM probe sequence found in the ROM");
  rom[probe + 8] = 0x00;
  const core = await boot(rom, 60);
  try {
    assert.equal(rowText(core, 10).trim(), "THIS GAME NEEDS THE");
    assert.equal(rowText(core, 12).trim(), "SUPER GAME MODULE");
    assert.ok(rowText(core, 10).indexOf("T") >= 2 && rowText(core, 12).trimEnd().length <= 30, "the notice stays inside the CRT-safe columns");
    assert.equal(core.getVdpRegisters()[1] & 0x40, 0x40, "the display is on");
    const pc = core.getPc();
    core.runFrame();
    assert.equal(core.getPc(), pc, "the program stops on the notice instead of running without its RAM");
  } finally {
    core.destroy();
  }
}

// ---- MegaCart banking together with module RAM ----
{
  const build = compile("megacart", 'project "MC"\nbank rom 128\nmemory "colecovision-sgm"\nu8 Map[6000]\ntext screen\nprint at 6,10, "MC SGM"\nscreen on\nloop forever\n', "balanced", ["--target", "colecovision-megacart"]);
  assert.equal(build.status, 0, build.output);
  assert.equal(fs.statSync(build.romPath).size, 131072);
  if (hasBios) {
    const core = await boot(fs.readFileSync(build.romPath), 60);
    try {
      assert.equal(core.isMegaCart(), true);
      assert.equal(rowText(core, 10).slice(6, 12), "MC SGM", "a MegaCart program starts with module RAM");
    } finally {
      core.destroy();
    }
  }
}

// ---- Friendly AY statements ----
const sound = `project "AY Test"
memory "colecovision-sgm"
const LEAD = 0
u8 R[14]
u16 P = 300
u8 L = 9
u8 I = 0
sub start:
  ay mute
  ay tone LEAD, hz 440
  ay tone 1, P
  ay tone 2, P + 1000
  ay noise 17
  ay mix tone 5 noise 2
  ay volume 0, 15
  ay volume 1, L
  ay volume 2, 16
  ay envelope 10, 4660
  for I = 0 to 13
    ay read I, R[I]
  next I
  loop forever
end sub
`;
for (const profile of ["off", "balanced", "experimental"]) {
  const build = compile("ay", sound, profile);
  assert.equal(build.status, 0, `${profile}: ${build.output}`);
  if (!hasBios) continue;
  const core = await boot(fs.readFileSync(build.romPath), 30);
  try {
    assert.deepEqual([...core.readRam(addressOf(build.asmPath, "R"), 14)],
      [254, 0, 44, 1, 20, 5, 17, 42, 15, 9, 16, 0x34, 0x12, 10],
      `${profile}: tone A 440 Hz = period 254, B = 300, C = 1300, noise 17, mixer %101010, volumes, envelope $1234 shape 10`);
  } finally {
    core.destroy();
  }
}

// ---- Diagnostics ----
const rejected = [
  ['u8 Big[8192]\nloop forever', /Out of user RAM/, []],
  ['ay tone 0, hz 440\nloop forever', /requires an SGM project/, []],
  ['memory "colecovision-sgm"\nay tone 3, 100\nloop forever', /constant channel 0, 1 or 2/, []],
  ['memory "colecovision-sgm"\nay volume 0, 17\nloop forever', /0 \(silent\) to 15 \(loudest\), or 16/, []],
  ['memory "colecovision-sgm"\nay tone 0, hz 10\nloop forever', /outside the chip's range/, []],
  ['memory "colecovision-sgm"\nay mix tone 9 noise 0\nloop forever', /constant masks 0 to 7/, []],
  ['memory "colecovision-sgm"\nay tone 0\nloop forever', /Expected 'ay tone Channel, Period'/, []]
];
for (const [body, expected, extra] of rejected) {
  const build = compile("rejected", `project "Diag"\n${body}\n`, "balanced", extra);
  assert.notEqual(build.status, 0, `must be rejected:\n${body}`);
  assert.match(build.output, expected, body);
}
// The CLI flag and the old hardware flag still work on their own.
assert.equal(compile("flag", 'project "Flag"\nu8 Big[4000]\nloop forever\n', "balanced", ["--memory-profile", "colecovision-sgm"]).status, 0);
assert.equal(compile("hardware", 'project "Hw"\nay write 7,$3E\nloop forever\n', "balanced", ["--hardware", "sgm"]).status, 0);

fs.rmSync(temp, { recursive: true, force: true });
console.log(hasBios
  ? "SGM RAM startup, missing-module notice, and AY statements: PASS"
  : "SGM layout and compile checks: PASS (runtime skipped: no ColecoVision BIOS, set AMY_COLECO_BIOS)");
