// Raw statement forms: `raw <statement>` and `raw <statement> paced`.
//
// For every form the test builds the guarded statement, the raw form and the paced raw form,
// runs each right after a frame wait (GearColeco test core, real OS7, NTSC forced, accurate VDP
// timing on) and checks:
//   - the raw forms leave the same 16K of VRAM (and the same result variable) as the guarded one;
//   - no VRAM access is dropped in the vertical blank;
//   - the paced form drops nothing in the active display, at raster positions where the unpaced
//     loop does lose bytes;
//   - the raw statement contains no guard, no marker, no BIOS call, and a program made of raw
//     forms links no guard code at all;
//   - cycles: raw <= paced < guarded, and raw is within a stated distance of hand-written ASM.
// `--table` prints the cost table of RAW-FORMS.md (bytes at the site, cycles, ROM size).
import assert from "node:assert/strict";
import {
  requireBios, makeTemp, build, expectRefused, boot, measure, bytesBetween, statementProgram, vram, vramDigest,
  sweepActiveDisplay, addressOf, settle, runTo, PROFILES, ACTIVE_DISPLAY_DELAYS
} from "./raw-form-test-support.mjs";

if (!requireBios("test-raw-vram-forms")) process.exit(0);
const table = process.argv.includes("--table");
const temp = makeTemp("amy-raw-forms");

const declarations = [
  "u8 V = 65", "u8 X = 3", "u8 C8 = 32", "u16 N = 32", "u8 Buf[32]",
  `data Big bytes ${Array.from({ length: 300 }, (_, index) => index & 255).join(",")}`
].join("\n");
const setup = [
  "set sprite count 4", "set sprite 0 to 10,10,0,15", "set sprite 1 to 30,10,0,15", "set sprite 2 to 50,10,0,15",
  "set sprite 3 to 70,10,0,15", 'print at 0,2, "ABCDEFGH"'
].join("\n");
const setup32 = ["set sprite count 32", ...Array.from({ length: 32 }, (_, index) => `set sprite ${index} to ${index * 7},${index * 5},${index & 3},${1 + (index % 15)}`)].join("\n");
const seek = (address, write = true) => [`    ld a,${address & 255}`, "    out ($BF),a", `    ld a,${(address >> 8) | (write ? 0x40 : 0)}`, "    out ($BF),a"];
const NAME = 0x1800;

// hand: the ASM a programmer would write for the same job (null = no simpler form than the raw one).
// slack: cycles the raw form may cost above the hand-written version, with the reason.
const cases = [
  { id: "copy 32 bytes", stmt: "copy Row32 count 32 to vram.name + 64", active: true,
    hand: [...seek(NAME + 64), "    ld hl,AMY_UDATA_Row32", "    ld bc,$20BE", "    otir"], slack: 0 },
  { id: "copy 8 bytes", stmt: "copy Tile8 count 8 to vram.pattern + 1024",
    hand: [...seek(1024), "    ld hl,AMY_UDATA_Tile8", "    ld bc,$08BE", "    otir"], slack: 0 },
  { id: "copy, run-time count (32)", stmt: "copy Row32 count N to vram.name + 64", active: true,
    hand: ["    ld bc,(AMY_UVAR_N)", ...seek(NAME + 64), "    ld hl,AMY_UDATA_Row32", "    ld a,b", "    ld b,c", "    ld c,$BE", "    inc b", "    dec b", "    jr z,HandPage", "    inc a",
      "HandPage:", "    otir", "    dec a", "    jr nz,HandPage"], slack: 80, why: "shared routine: call, return, and a test of the count that picks OTIR or the unrolled writer" },
  { id: "copy 300 bytes", stmt: "copy Big count 300 to vram.name + 64",
    hand: [...seek(NAME + 64), "    ld hl,AMY_UDATA_Big", "    ld bc,$2CBE", "    otir", "    otir"], slack: 0, why: "raw uses sixteen OUTIs per pass (18.8 cycles a byte) from 64 bytes up" },
  { id: "fill 32 bytes", stmt: "fill $41 count 32 to vram.name + 64", active: true,
    hand: [...seek(NAME + 64), "    ld a,$41", "    ld b,32", "HandFill:", "    out ($BE),a", "    djnz HandFill"], slack: 0 },
  { id: "fill, run-time count (32)", stmt: "fill $41 count C8 to vram.name + 64", active: true,
    hand: [...seek(NAME + 64), "    ld a,(AMY_UVAR_C8)", "    ld b,a", "    ld a,$41", "HandFill2:", "    out ($BE),a", "    djnz HandFill2"], slack: 80, why: "16-bit count convention of the shared loop" },
  { id: "vpoke, constant address", stmt: "vpoke vram.name + 5, V",
    hand: [...seek(NAME + 5), "    ld a,(AMY_UVAR_V)", "    out ($BE),a"], slack: 10, why: "address through HL so the value is computed first" },
  { id: "vpoke, run-time address", stmt: "vpoke vram.name + X, 66",
    hand: ["    ld a,(AMY_UVAR_X)", "    out ($BF),a", "    ld a,$58", "    out ($BF),a", "    ld a,66", "    out ($BE),a"], slack: 60, why: "16-bit address arithmetic: the offset is not known to fit in the low byte" },
  { id: "vpeek", stmt: "vpeek vram.name + 64 into V", result: true,
    hand: [...seek(NAME + 64, false), "    in a,($BE)", "    ld (AMY_UVAR_V),a"], slack: 0 },
  { id: "put char, constant cell", stmt: "put char 65 at 3,2",
    hand: [...seek(NAME + 67), "    ld a,65", "    out ($BE),a"], slack: 14, why: "name-table base read from the OS7 pointer (page flipping keeps working)" },
  { id: "put char, run-time column", stmt: "put char V at X,2",
    hand: ["    ld a,(AMY_UVAR_X)", "    add a,64", "    out ($BF),a", "    ld a,$58", "    out ($BF),a", "    ld a,(AMY_UVAR_V)", "    out ($BE),a"], slack: 160, why: "general row/column arithmetic in a shared routine" },
  { id: "fill 8 cells at", stmt: "fill 65 count 8 at 3,2", active: true, hand: null },
  { id: 'print at, literal "HI"', stmt: 'print at 1,1, "HI"',
    hand: [...seek(NAME + 33), "    ld hl,AMY_UDATA_Two", "    ld bc,$02BE", "    otir"], slack: 14, why: "name-table base read from the OS7 pointer (page flipping keeps working)" },
  { id: "print at, u8 value", stmt: "print at 1,3, V", hand: null },
  { id: "put count 2 at", stmt: "put Two count 2 at 1,1", active: true, hand: null },
  { id: "update sprites (4)", stmt: "update sprites", active: true,
    hand: ["    xor a", "    out ($BF),a", "    ld a,$5B", "    out ($BF),a", "    ld hl,AMY_SPRITE_TABLE", "    ld bc,$10BE", "    otir", "    ld a,$D0", "    out ($BE),a"],
    slack: 100, why: "count read from RAM at run time, full-table test for the end mark" },
  { id: "update sprites (32)", stmt: "update sprites", setup: setup32,
    hand: ["    xor a", "    out ($BF),a", "    ld a,$5B", "    out ($BF),a", "    ld hl,AMY_SPRITE_TABLE", "    ld bc,$80BE", "    otir"],
    slack: 100, why: "count read from RAM at run time, full-table test for the end mark" },
  { id: "update sprites from 1 count 2", stmt: "update sprites from 1 count 2", differs: "no end mark after a partial raw update", hand: null },
  { id: "define chars, 1 tile", stmt: "define chars Tile8 at 128 count 1", active: true, hand: null },
  { id: "cls", stmt: "cls",
    hand: [...seek(NAME), "    ld a,$20", "    ld d,3", "    ld b,0", "HandCls:", "    out ($BE),a", "    djnz HandCls", "    dec d", "    jr nz,HandCls"], slack: 100, why: "shared 16-bit fill loop, name-table base from the OS7 pointer" },
  { id: "fill row", stmt: "fill row 10 from 0 count 32 with $41", hand: null },
  { id: "copy vram to RAM, 8 bytes", stmt: "copy vram.name + 64 count 8 to Buf", ram: ["Buf", 8], hand: null }
];

const GUARD_NAMES = /\b(?:AMY_VRAM_BEGIN|AMY_VRAM_END|AMY_RELEASE_VDP_GUARD|AMY_VRAM_SET_WRITE_ADDR|AMY_VRAM_WRITE|AMY_VRAM_FILL|AMY_PUT_AT_NMI|VDP_GUARD_PENDING)\b/;
const BIOS_CALL = /^\s*call\s+(?:WRITE_VRAM|FILL_VRAM|READ_VRAM|WRITE_REGISTER|CALC_OFFSET|PUT_FRAME|AMY_TEXT_CALC_NAME_ADDRESS)\b/m;
const siteListing = (built, start, stop) => {
  const lines = built.asm.split(/\r?\n/);
  const from = lines.findIndex((line) => line.trim() === `${start}:`);
  const to = lines.findIndex((line) => line.trim() === `${stop}:`);
  return lines.slice(from + 1, to).filter((line) => !/@amy-source|USER_ASM|OPTIMIZER_TIMING/.test(line)).join("\n");
};

// One program per variant holds every form: `wait`, then the statement between G<n>a and G<n>b.
// States are compared at each G<n>b, so a wrong byte is pinned to the statement that wrote it.
function sequenceProgram(variant, { activeDisplay = false, only = null } = {}) {
  const lines = [
    "data Two bytes $48,$49", `data Row32 bytes ${Array.from({ length: 32 }, (_, index) => 64 + index).join(",")}`,
    "data Tile8 bytes 1,2,3,4,5,6,7,8", "u16 D = 1", declarations, "text screen", setup, "screen on"
  ];
  cases.forEach((item, index) => {
    if (only && !only(item)) return;
    if (item.setup) lines.push(item.setup);
    lines.push("wait", "wait");
    if (activeDisplay) lines.push("asm {", `ActivePre${index}:`, "    ld bc,(AMY_UVAR_D)", `ActiveDelay${index}:`, "    dec bc", "    ld a,b", "    or c", `    jr nz,ActiveDelay${index}`, "}");
    lines.push("asm {", `G${index}a:`, "}", variant(item, index), "asm {", `G${index}b:`, "}");
  });
  lines.push("Done:", "goto Done", "");
  return lines.join("\n");
}
async function runSequence(name, variant, options = {}) {
  const built = build(temp.dir, name, sequenceProgram(variant, options));
  const core = await boot(built);
  const results = new Map();
  for (let index = 0; index < cases.length; index += 1) {
    const item = cases[index];
    if (options.only && !options.only(item)) continue;
    const measured = measure(core, built, `G${index}a`, `G${index}b`);
    settle(core);
    results.set(index, {
      ...measured, bytes: bytesBetween(built, `G${index}a`, `G${index}b`),
      state: [vramDigest(core), item.result ? core.readRam(addressOf(built, "V"), 1)[0] : "", item.ram ? [...core.readRam(addressOf(built, item.ram[0]), item.ram[1])].join(",") : ""].join("|"),
      site: siteListing(built, `G${index}a`, `G${index}b`)
    });
  }
  core.destroy();
  return { built, results };
}

const rows = [];
try {
  const guardedRun = await runSequence("guarded", (item) => item.stmt);
  const rawRun = await runSequence("raw", (item) => `raw ${item.stmt}`);
  const pacedRun = await runSequence("paced", (item) => `raw ${item.stmt} paced`);
  const handRun = await runSequence("hand", (item, index) => (item.hand ? `asm {\n${item.hand.join("\n").replace(/\bHand(\w+)/g, `Hand$1_${index}`)}\n}` : item.stmt));
  let stillComparable = true;
  cases.forEach((item, index) => {
    const guarded = guardedRun.results.get(index);
    const raw = rawRun.results.get(index);
    const paced = pacedRun.results.get(index);
    const hand = item.hand ? handRun.results.get(index) : null;
    if (item.differs) stillComparable = false;
    if (stillComparable) {
      assert.equal(raw.state, guarded.state, `${item.id}: raw form leaves the same VRAM as the guarded statement`);
      assert.equal(paced.state, guarded.state, `${item.id}: paced raw form leaves the same VRAM as the guarded statement`);
      if (hand) assert.equal(hand.state, guarded.state, `${item.id}: the hand-written yardstick does the same job`);
    } else {
      assert.equal(paced.state, raw.state, `${item.id}: paced and unpaced raw forms agree`);
    }
    assert.equal(raw.dropped, 0, `${item.id}: raw form drops no VRAM access in the vertical blank`);
    assert.equal(paced.dropped, 0, `${item.id}: paced form drops no VRAM access in the vertical blank`);
    assert.ok(raw.cycles <= paced.cycles, `${item.id}: raw (${raw.cycles}) is not slower than paced (${paced.cycles})`);
    assert.ok(paced.cycles < guarded.cycles, `${item.id}: paced raw (${paced.cycles}) is faster than guarded (${guarded.cycles})`);
    for (const [label, result] of [["raw", raw], ["paced", paced]]) {
      assert.doesNotMatch(result.site, GUARD_NAMES, `${item.id}: ${label} site has no guard`);
      assert.doesNotMatch(result.site, /\$701F|NO_NMI/, `${item.id}: ${label} site has no marker`);
      assert.doesNotMatch(result.site, BIOS_CALL, `${item.id}: ${label} site has no BIOS detour`);
    }
    if (hand) assert.ok(raw.cycles <= hand.cycles + item.slack, `${item.id}: raw ${raw.cycles} cycles, hand-written ${hand.cycles}, allowed +${item.slack}`);
    rows.push({ form: item.id, guarded, raw, paced, hand, why: item.why || "" });
  });

  // Active display: the paced forms drop nothing and write what the guarded statements write, at
  // raster positions where the unpaced loop loses bytes.
  {
    const only = (item) => item.active;
    const activeGuarded = build(temp.dir, "active-guarded", sequenceProgram((item) => item.stmt, { activeDisplay: true, only }));
    const activePaced = build(temp.dir, "active-paced", sequenceProgram((item) => `raw ${item.stmt} paced`, { activeDisplay: true, only }));
    const runActive = async (built, delay) => {
      const core = await boot(built);
      const states = [];
      let dropped = 0;
      for (let index = 0; index < cases.length; index += 1) {
        if (!only(cases[index])) continue;
        runTo(core, addressOf(built, `ActivePre${index}`));
        core.writeRam(addressOf(built, "D"), new Uint8Array([delay & 255, delay >> 8]));
        const measured = measure(core, built, `G${index}a`, `G${index}b`);
        settle(core);
        dropped += measured.dropped;
        states.push(`${cases[index].id}=${vramDigest(core)}`);
      }
      core.destroy();
      return { states, dropped };
    };
    const reference = await runActive(activeGuarded, ACTIVE_DISPLAY_DELAYS[0]);
    for (const delay of ACTIVE_DISPLAY_DELAYS) {
      const paced = await runActive(activePaced, delay);
      assert.equal(paced.dropped, 0, `paced forms drop nothing in the active display (delay ${delay})`);
      assert.deepEqual(paced.states, reference.states, `paced forms in the active display (delay ${delay}) write what the guarded statements write`);
    }
  }

  // The unpaced loop really is unsafe in the picture: that is the contract, shown here once.
  {
    const built = build(temp.dir, "active-raw", statementProgram({ declarations, setup, statement: "raw copy Row32 count 32 to vram.name + 64", activeDisplay: true }));
    const swept = await sweepActiveDisplay(built, (core) => vram(core, NAME + 64, 32).filter((value, index) => value !== 64 + index).length);
    const losing = swept.filter((entry) => entry.value > 0).length;
    assert.ok(losing * 2 >= swept.length, `an unpaced raw copy in the active display loses bytes at most raster positions (${losing} of ${swept.length})`);
  }

  // A program made only of raw forms links no guard code.
  {
    const source = statementProgram({ declarations, setup: "", statement: ["raw copy Row32 count 32 to vram.name + 64", "raw vpoke vram.name + 5, V", "raw put char 65 at 3,2", "raw update sprites", 'raw print at 1,1, "HI"'].join("\n") });
    const built = build(temp.dir, "only-raw", source);
    assert.equal(GUARD_NAMES.exec(built.asm)?.[0] ?? "", "", "raw-only program links no guard routine");
    assert.equal(/\(\$701F\)/.test(built.asm), false, "raw-only program has no $701F marker, in the NMI handler either");
    const guardedTwin = build(temp.dir, "only-guarded", source.replace(/^raw /gm, ""));
    assert.ok(/AMY_RELEASE_VDP_GUARD/.test(guardedTwin.asm), "the same program without raw links the guard");
    assert.ok(built.rom.length < guardedTwin.rom.length, `raw-only ROM (${built.rom.length}) is smaller than the guarded one (${guardedTwin.rom.length})`);
  }

  // Every optimizer profile: same VRAM.
  {
    const source = statementProgram({ declarations, setup, statement: ["raw copy Row32 count N to vram.name + 64", "raw fill $41 count 8 to vram.name + 128 paced", "raw vpoke vram.name + X, 66", "raw put char V at X,5", "raw update sprites", "raw print at 1,7, V"].join("\n") });
    let reference = null;
    for (const profile of PROFILES) {
      const built = build(temp.dir, "profiles", source, { profile });
      const core = await boot(built);
      const measured = measure(core, built, "G0", "G1");
      assert.equal(measured.dropped, 0, `${profile}: no dropped access`);
      settle(core);
      const state = vramDigest(core);
      core.destroy();
      if (reference === null) reference = state;
      assert.equal(state, reference, `${profile}: raw forms leave the same VRAM as under ${PROFILES[0]}`);
    }
  }

  // `raw` is not a reserved word, and it is refused where it means nothing.
  {
    const built = build(temp.dir, "identifier", "u8 Raw = 1\ntext screen\nRaw = Raw + 1\nraw vpoke vram.name + 1, Raw\nscreen on\nL:\ngoto L\n");
    assert.match(built.asm, /out \(\$BE\),a/, "a variable named Raw and a raw statement coexist");
    // Raw lines in a compile-time block that is left out, and after a return, are simply not compiled.
    build(temp.dir, "left-out", "u8 V = 1\ntext screen\nscreen on\nif defined NOT_DEFINED_HERE\nraw vpoke vram.name + 9, V\nend defined\nLater\nL:\ngoto L\nsub Later:\n  raw vpoke vram.name + 3, V\n  return\n  raw vpoke vram.name + 4, V\nend sub\n");
    expectRefused(temp.dir, "refused-frame", "data F bytes 1,2,3,4\ntext screen\nraw put F frame size 2,2 at 3,2\nscreen on\n", /raw has no unguarded form/);
    expectRefused(temp.dir, "refused-flicker", "text screen\nsprites flicker on\nset sprite count 2\nraw update sprites\nscreen on\n", /cannot be combined with sprites flicker/);
    expectRefused(temp.dir, "refused-range", "text screen\nraw put char 65 at 40,2\nscreen on\n", /column from 0 to 31/);
  }

  if (table) {
    const cell = (result) => (result ? `${result.bytes} / ${result.cycles.toLocaleString("en-CA")}` : "-");
    console.log("| Form | Guarded (bytes / cycles) | `raw` | `raw ... paced` | Hand-written ASM | Raw above hand |");
    console.log("|---|---:|---:|---:|---:|---|");
    for (const row of rows) {
      const above = row.hand ? `${row.raw.cycles - row.hand.cycles >= 0 ? "+" : ""}${row.raw.cycles - row.hand.cycles}${row.why ? ` (${row.why})` : ""}` : "";
      console.log(`| ${row.form} | ${cell(row.guarded)} | ${cell(row.raw)} | ${cell(row.paced)} | ${cell(row.hand)} | ${above} |`);
    }
  }
  console.log(`test-raw-vram-forms: ${cases.length} forms OK`);
} finally {
  temp.cleanup();
}
