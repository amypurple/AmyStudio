#!/usr/bin/env node
// The sprite shadow table was outside the start-up clear. A program that sets a sprite count,
// positions only some of the sprites and calls `update sprites` (no `clear sprites`) uploaded
// power-on RAM for the others: stray sprites at RAM-dependent positions, patterns and colours.
// The table is now zeroed at start-up: an unset entry is at 0,0 with pattern 0 and the
// transparent colour.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileAmy, loadSymbols, bootRom, runTo } from "./nmi-race-support.mjs";

const source = `data Ball bytes $3C,$7E,$FF,$FF,$FF,$FF,$7E,$3C
text screen
sprites 8x8
copy Ball count 8 to vram.spr_pat
set sprite count 4
set sprite 0 to 100,80,0,15
update sprites
screen on
asm {
ShadowDone:
}
Hold:
goto Hold
`;
// The clear belongs to Amy's runtime state, not to the program's variables: the machine-level
// `startup skip ram` (and `startup minimal`'s ram step) must not bring the stray sprites back, with
// the generated frame handler or with an owned one.
const ownedHandler = `
sub Mine:
  asm {
    push af
    in a,(VDP_CTRL_PORT)
    pop af
  }
end sub
`;
const variants = [
  { name: "default start-up", text: source },
  { name: "startup skip ram", text: `startup skip ram\n${source}` },
  { name: "startup skip interrupts, sound, ram", text: `startup skip interrupts, sound, ram\n${source}` },
  { name: "startup skip ram with on nmi raw", text: `startup skip ram\non nmi Mine raw\n${source}${ownedHandler}` }
];
const temp = mkdtempSync(join(tmpdir(), "amy-sprite-shadow-"));
try {
  for (const [index, variant] of variants.entries()) {
    const base = join(temp, `shadow${index}`);
    writeFileSync(`${base}.alexis`, variant.text);
    compileAmy(`${base}.alexis`, `${base}.rom`, `${base}.sym`);
    const symbols = loadSymbols(`${base}.sym`);
    const rom = new Uint8Array(readFileSync(`${base}.rom`));
    for (const seed of [1, 0x5350, 0x7E57]) {     // three different power-on RAM contents
      const core = await bootRom(rom, { seed });
      try {
        assert.ok(runTo(core, symbols.ShadowDone, 200), `${variant.name}, seed ${seed}: program did not finish`);
        const table = [...core.readVram(0x1B00, 17)];
        assert.deepEqual(table.slice(0, 4), [100, 80, 0, 15], `${variant.name}, seed ${seed}: sprite 0 is wrong`);
        assert.deepEqual(table.slice(4, 16), new Array(12).fill(0), `${variant.name}, seed ${seed}: unset sprites 1 to 3 hold start-up RAM: ${table.slice(4, 16).join(",")}`);
        assert.equal(table[16], 0xD0, `${variant.name}, seed ${seed}: terminator missing`);
      } finally {
        core.destroy();
      }
    }
  }
  const custom = join(temp, "custom-sprites");
  writeFileSync(`${custom}.alexis`, "' custom sprite engine owns its sprite attributes\nmode 2 screen\nnmi off\nHold:\ngoto Hold\n");
  compileAmy(`${custom}.alexis`, `${custom}.rom`, `${custom}.sym`, {
    opt: "off", extraArgs: ["--asm", `${custom}.asm`]
  });
  const customAsm = readFileSync(`${custom}.asm`, "utf8");
  assert.doesNotMatch(customAsm, /Start:[\s\S]*?ld hl,NO_NMI\s+ld de,NO_NMI\+1\s+ld bc,\$00[89A-F][0-9A-F]/i,
    "a mention of sprites must not add 129 bytes to the startup clear");
  console.log(`sprite shadow start-up clear: PASS (${variants.length} start-up variants, 3 power-on RAM seeds each, unset sprites are zero)`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
