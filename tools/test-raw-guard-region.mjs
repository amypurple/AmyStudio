// `guard off` ... `guard on` regions and `raw copy ... paced after N`.
//
// guard off: a compile-time region, no code. Statements inside are compiled without guard and
// with paced loops (as `raw ... paced`); an explicit `raw` inside keeps the unpaced loop. Inside
// a routine the region ends with the routine; outside any routine it is the default for
// everything below, routines included, until `guard on`.
// paced after N: the first N bytes unpaced, the rest paced; a u16 variable is a running budget.
import assert from "node:assert/strict";
import { requireBios, makeTemp, build, boot, measure, settle, addressOf, vramDigest, vram, runTo } from "./raw-form-test-support.mjs";

if (!requireBios("test-raw-guard-region")) process.exit(0);
const temp = makeTemp("amy-raw-region");
const row32 = `data Row32 bytes ${Array.from({ length: 32 }, (_, index) => 64 + index).join(",")}`;
const GUARD = /AMY_VRAM_BEGIN|AMY_VRAM_END|AMY_RELEASE_VDP_GUARD|AMY_VRAM_WRITE|AMY_VPOKE\b|AMY_PUT_CHAR_AT\b|\$701F/;
const section = (asm, from, to) => {
  const lines = asm.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `${from}:`);
  const stop = lines.findIndex((line, index) => index > start && line.trim() === `${to}:`);
  assert.ok(start >= 0 && stop > start, `labels ${from}..${to} in the listing`);
  return lines.slice(start + 1, stop).join("\n");
};
const mark = (name) => `asm {\n${name}:\n}`;

try {
  // 1. Scope.
  const scoped = (regionOn, regionOff) => `${row32}
u8 V = 65
text screen
screen on
wait
${mark("A0")}
copy Row32 count 32 to vram.name + 32
${mark("A1")}
${regionOff}
copy Row32 count 32 to vram.name + 64
vpoke vram.name + 5, V
put char 65 at 3,7
print at 1,9, "HI"
if V = 65 then vpoke vram.name + 9, 66
raw copy Row32 count 32 to vram.name + 96
${mark("A2")}
${regionOn}
copy Row32 count 32 to vram.name + 128
${mark("A3")}
InSub
AfterSub
L:
goto L
sub InSub:
  ${regionOff}
${mark("S0")}
  copy Row32 count 32 to vram.name + 160
${mark("S1")}
  return
end sub
sub AfterSub:
${mark("S2")}
  copy Row32 count 32 to vram.name + 192
${mark("S3")}
  return
end sub
`;
  const region = build(temp.dir, "region", scoped("guard on", "guard off"));
  const plain = build(temp.dir, "plain", scoped("", ""));
  assert.match(section(region.asm, "A0", "A1"), /AMY_VRAM_BEGIN/, "before the region: guarded");
  const inside = section(region.asm, "A1", "A2");
  assert.equal(GUARD.exec(inside)?.[0] ?? "", "", "inside the region: no guard, no marker");
  assert.match(inside, /outi\s*\n\s*jr nz/, "inside the region: paced loop");
  assert.match(inside, /otir/, "an explicit raw inside the region keeps the unpaced loop");
  assert.match(section(region.asm, "A2", "A3"), /AMY_VRAM_BEGIN/, "after guard on: guarded again");
  assert.equal(GUARD.exec(section(region.asm, "S0", "S1"))?.[0] ?? "", "", "guard off inside a routine");
  assert.match(section(region.asm, "S2", "S3"), /AMY_VRAM_BEGIN/, "the routine's region ended with the routine");

  // Same picture as the guarded program.
  const digestOf = async (built) => {
    const core = await boot(built);
    runTo(core, addressOf(built, "AMY_ULBL_L"));
    settle(core);
    const digest = vramDigest(core);
    core.destroy();
    return digest;
  };
  assert.equal(await digestOf(region), await digestOf(plain), "the region changes no VRAM content");

  // 2. Project-wide default, and zero bytes of its own.
  const projectWide = build(temp.dir, "project", `${row32}
guard off
text screen
screen on
wait
Later
L:
goto L
sub Later:
${mark("P0")}
  copy Row32 count 32 to vram.name + 64
${mark("P1")}
  return
end sub
`);
  assert.equal(GUARD.exec(section(projectWide.asm, "P0", "P1"))?.[0] ?? "", "", "guard off outside any routine covers the routines below");
  assert.equal(/AMY_VRAM_BEGIN|AMY_RELEASE_VDP_GUARD/.test(projectWide.asm), false, "a guard off project links no guard");
  const noRawable = (directive) => `u8 V = 1\ntext screen\nscreen on\n${directive}\nV = V + 1\nL:\nwait\ngoto L\n`;
  assert.deepEqual([...build(temp.dir, "zero-a", noRawable("guard off")).rom], [...build(temp.dir, "zero-b", noRawable("")).rom], "guard off itself emits no byte");

  const charRead = build(temp.dir, "char-read", `u8 Tile = 0
text screen
screen on no nmi
guard off
put char 65 at 3,7
Tile = get char at 3,7
L:
goto L
`);
  assert.match(charRead.asm, /call AMY_RAW_GET_CHAR_AT/);
  assert.doesNotMatch(charRead.asm, /AMY_GET_CHAR_AT:|AMY_RELEASE_VDP_GUARD|\(\$701F\)/);
  const charCore = await boot(charRead);
  runTo(charCore, addressOf(charRead, "AMY_ULBL_L"));
  assert.equal(charCore.readRam(addressOf(charRead, "Tile"), 1)[0], 65);
  charCore.destroy();

  // Seed the same fifth-sprite status for both paths. The protected sprite
  // keeps first priority, and the disabled path returns to identity order.
  const spriteSource = (scope) => `tile screen
screen on no nmi
sprites stable 1 to 1
sprites flicker on
set sprite count 6
${Array.from({ length: 6 }, (_, i) => `set sprite ${i} to 40,${i * 8},${i},15`).join("\n")}
${scope}
First:
update sprites
Second:
update sprites
sprites flicker off
Identity:
update sprites
Done:
goto Done
`;
  const spriteOrders = async (program) => {
    const core = await boot(program);
    try {
      runTo(core, addressOf(program, "AMY_ULBL_First"));
      core.writeRam(addressOf(program, "VDP_STATUS"), Uint8Array.of(0x40));
      const orders = [];
      for (const label of ["Second", "Identity", "Done"]) {
        runTo(core, addressOf(program, `AMY_ULBL_${label}`));
        const table = vram(core, 0x1b00, 25);
        assert.equal(table[24], 0xd0);
        orders.push(table.filter((_, index) => index % 4 === 2));
      }
      assert.equal(core.getDroppedVramAccesses(), 0);
      return orders;
    } finally {
      core.destroy();
    }
  };
  const manualSprites = build(temp.dir, "manual-sprites", spriteSource("guard off"));
  const guardedSprites = build(temp.dir, "guarded-sprites", spriteSource(""));
  assert.match(manualSprites.asm, /call AMY_MANUAL_UPDATE_SPRITES_FLICKER/);
  assert.doesNotMatch(manualSprites.asm, /AMY_RELEASE_VDP_GUARD|\(\$701F\)/);
  const manualOrders = await spriteOrders(manualSprites);
  assert.deepEqual(manualOrders, await spriteOrders(guardedSprites));
  assert.deepEqual(manualOrders, [[1, 2, 3, 4, 5, 0], [1, 3, 4, 5, 0, 2], [0, 1, 2, 3, 4, 5]]);

  const geometrySource = (scope) => `bitmap screen
${scope}
screen on no nmi
pset 10,10 color 15
line 20,20 to 40,40 color 15
L:
goto L
`;
  const geometry = build(temp.dir, "manual-geometry", geometrySource("guard off"));
  assert.match(geometry.asm, /AMY_MANUAL_MODE2_LINE_COLOR:/);
  assert.doesNotMatch(geometry.asm, /AMY_RELEASE_VDP_GUARD|\(\$701F\)/);
  assert.equal(await digestOf(geometry), await digestOf(build(temp.dir, "guarded-geometry", geometrySource(""))));

  const multicolor = build(temp.dir, "manual-multicolor", `u8 Pixel = 0
multicolor screen
screen on no nmi
guard off
pset multicolor 2,2 color 5
Pixel = pget multicolor 2,2
L:
goto L
`);
  assert.match(multicolor.asm, /AMY_MANUAL_MODE3_PGET:/);
  assert.doesNotMatch(multicolor.asm, /AMY_RELEASE_VDP_GUARD|\(\$701F\)/);
  const multiCore = await boot(multicolor);
  try {
    runTo(multiCore, addressOf(multicolor, "AMY_ULBL_L"));
    assert.equal(multiCore.readRam(addressOf(multicolor, "Pixel"), 1)[0], 5);
    assert.equal(multiCore.getDroppedVramAccesses(), 0);
  } finally {
    multiCore.destroy();
  }

  const registers = build(temp.dir, "mixed-vdp-registers", `tile screen
screen on
wait
backdrop blue
guard off
sprites 8x8
guard on
L:
goto L
`);
  assert.match(registers.asm, /call AMY_VDP_WRITE_REG/);
  assert.match(registers.asm, /call AMY_MANUAL_SET_SPRITES8X8/);
  assert.match(registers.asm, /AMY_MANUAL_SET_SPRITES8X8:[^:]*jp WRITE_REGISTER/);

  // 3. paced after N, constant.
  const split = (clause) => `${row32}\ntext screen\nscreen on\nwait\nwait\n${mark("G0")}\nraw copy Row32 count 32 to vram.name + 64${clause}\n${mark("G1")}\nL:\ngoto L\n`;
  const cyclesOf = async (clause) => {
    const built = build(temp.dir, "after", split(clause));
    const core = await boot(built);
    const measured = measure(core, built, "G0", "G1");
    settle(core);
    assert.deepEqual(vram(core, 0x1840, 32), Array.from({ length: 32 }, (_, index) => 64 + index), `copy${clause}: 32 bytes written`);
    core.destroy();
    return measured.cycles;
  };
  const fast = await cyclesOf("");
  const paced = await cyclesOf(" paced");
  const after8 = await cyclesOf(" paced after 8");
  const after0 = await cyclesOf(" paced after 0");
  const after99 = await cyclesOf(" paced after 99");
  assert.ok(fast < after8 && after8 < paced, `paced after 8 (${after8}) lies between raw (${fast}) and paced (${paced})`);
  assert.equal(after0, paced, "paced after 0 is the paced loop");
  assert.equal(after99, fast, "paced after more than the count is the unpaced loop");

  // 4. paced after a u16 budget.
  const budgeted = build(temp.dir, "budget", `${row32}
u16 Budget = 40
u16 N = 32
text screen
screen on
wait
wait
${mark("B0")}
raw copy Row32 count 32 to vram.name + 64 paced after Budget
${mark("B1")}
raw copy Row32 count N to vram.name + 96 paced after Budget
${mark("B2")}
raw copy Row32 count 32 to vram.name + 128 paced after Budget
${mark("B3")}
L:
goto L
`);
  {
    const core = await boot(budgeted);
    const budget = () => { const bytes = core.readRam(addressOf(budgeted, "Budget"), 2); return bytes[0] + bytes[1] * 256; };
    const first = measure(core, budgeted, "B0", "B1");
    assert.equal(budget(), 8, "budget 40 - 32 sent fast = 8");
    const second = measure(core, budgeted, "B1", "B2");
    assert.equal(budget(), 0, "budget used up inside the second copy");
    const third = measure(core, budgeted, "B2", "B3");
    assert.equal(budget(), 0, "budget stays at 0");
    settle(core);
    for (const offset of [64, 96, 128]) {
      assert.deepEqual(vram(core, 0x1800 + offset, 32), Array.from({ length: 32 }, (_, index) => 64 + index), `budgeted copy at +${offset}`);
    }
    assert.equal(first.dropped + second.dropped + third.dropped, 0, "no dropped access in the blank");
    assert.ok(first.cycles < second.cycles && first.cycles < third.cycles, `all fast (${first.cycles}) is the cheapest; split ${second.cycles}, all paced ${third.cycles}`);
    const extra = third.cycles - first.cycles - 8 * 32;
    assert.ok(extra >= 0 && extra <= 120, `all paced costs 8 cycles a byte more than all fast, plus ${extra} cycles for the split bookkeeping`);
    core.destroy();
  }
  console.log(`test-raw-guard-region: OK (raw ${fast}, paced after 8 ${after8}, paced ${paced} cycles for 32 bytes)`);
} finally {
  temp.cleanup();
}
