// Owned NMI handler (`on nmi Sub raw`) in a source that never reads the $701F marker: put char,
// vpoke, vpeek, fill ... at and update sprites are compiled as their paced raw twins, so the
// program links no guard state at all. The same program with the marker mentioned keeps the
// marker routines. Both must leave the same VRAM, and the routed one must drop no VDP access.
import assert from "node:assert/strict";
import { requireBios, makeTemp, build, boot, runFrames, vramDigest } from "./raw-form-test-support.mjs";

if (!requireBios("test-owned-nmi-plain-routing")) process.exit(0);
const program = (extra) => `u8 V = 0
u8 X = 3
u8 Got = 0
u8 I = 0
on nmi Tick raw
text screen
sprites 8x8
set sprite count 2
set sprite 0 to 40, 40, 0, 15
set sprite 1 to 80, 60, 0, 7
screen on
for I = 1 to 40
  V = V + 1
  put char 65 + (V & 7) at X,2
  vpoke vram.name + 100, V
  vpeek vram.name + 100 into Got
  if Got = V then put char 66 at 5,5
  set sprite 0 to 40 + V, 40, 0, 15
  update sprites
  print at 2,10, "OK"
  fill 67 count 4 at 2,12
next
vpoke vram.name + 200, Got
Done:
  goto Done
sub Tick:
  asm {
    push af
    in a,($BF)
    pop af
  }
end sub
${extra}`;
const temp = makeTemp("amy-owned-plain");
try {
  const run = async (name, source, profile) => {
    const built = build(temp.dir, name, source, { profile });
    const core = await boot(built);
    runFrames(core, 240);
    const result = { built, vram: vramDigest(core), dropped: core.getDroppedVramAccesses() };
    core.destroy();
    return result;
  };
  for (const profile of ["off", "balanced", "experimental"]) {
    const routed = await run("routed", program(""), profile);
    const marked = await run("marked", program("' a handler could test $701F here"), profile);
    assert.equal(/\$701F|VDP_GUARD_PENDING|AMY_RELEASE_VDP_GUARD/.test(routed.built.asm), false, `${profile}: no guard state in the routed program`);
    assert.match(routed.built.asm, /call AMY_RAW_UPDATE_SPRITES_PACED/, `${profile}: update sprites is the paced raw twin`);
    assert.match(marked.built.asm, /\(\$701F\)/, `${profile}: with the marker mentioned the marker routines stay`);
    assert.equal(routed.vram, marked.vram, `${profile}: same VRAM as the marker routines`);
    assert.equal(routed.dropped, 0, `${profile}: no dropped VDP access`);
    assert.ok(routed.built.rom.length < marked.built.rom.length, `${profile}: ROM ${routed.built.rom.length} against ${marked.built.rom.length}`);
    assert.match(routed.built.output, /compiled as their paced raw forms/, "the note says so");
    if (profile === "balanced") console.log(`test-owned-nmi-plain-routing: ROM ${routed.built.rom.length} routed, ${marked.built.rom.length} with marker routines`);
  }
  // Left alone: sprites flicker and a partial update keep the marker routines and still build.
  const flicker = build(temp.dir, "flicker", program("").replace("sprites 8x8", "sprites 8x8\nsprites flicker on").replace("  update sprites\n", "  update sprites\n  service vblank\n"));
  assert.match(flicker.asm, /AMY_UPDATE_SPRITES_FLICKER/);
  const partial = build(temp.dir, "partial", program("").replace("  update sprites\n", "  update sprites from 0 count 1\n"));
  assert.match(partial.asm, /\(\$701F\)/, "a partial update keeps its marker routine");
  console.log("test-owned-nmi-plain-routing: OK");
} finally {
  temp.cleanup();
}
