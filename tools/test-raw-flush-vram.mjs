// `raw flush vram` inside the VBlank hook: the manual's scrolling example, four ways.
//
//   flush vram                       managed wrapper (two BIOS register writes) + 31 cycles a byte
//   raw flush vram paced             no wrapper, 31 cycles a byte
//   raw flush vram                   no wrapper, OTIR (23 cycles a byte): for the vertical blank
//   raw flush vram paced after N     OTIR for the first N bytes of the flush, 31 cycles a byte after
//
// Checks: same pattern table after the same number of frames, no dropped VRAM access, no wrapper
// in the raw hooks, and the cycles of the hook, frame by frame.
import assert from "node:assert/strict";
import { requireBios, makeTemp, build, boot, measureCall, vramDigest, runFrames, PROFILES } from "./raw-form-test-support.mjs";

if (!requireBios("test-raw-flush-vram")) process.exit(0);
const temp = makeTemp("amy-raw-flush");
export const scrollExample = (flush, { loadFlush = "flush vram" } = {}) => `u16 Camera = 0
u8 Column = 0
strip Far from FarArt columns 1 rows 1 at 128
strip Near from NearArt columns 2 rows 1 at 129
on vblank UploadScroll

tile screen shared
screen off
fill 128 count 32 at 0,4
for Column = 0 to 31
  put char 129 + (Column & 1) at Column,8
next
scroll strip Far to 0
scroll strip Near to 0
${loadFlush}
screen on

ScrollAgain:
Camera = Camera + 2
scroll strip Far to Camera >> 2
scroll strip Near to Camera >> 1
wait
goto ScrollAgain

sub UploadScroll:
  ${flush}
end sub

data FarArt bytes
  0, 0, 8, 28, 62, 127, 255, 255
end data
data NearArt bytes
  0, 0, 0, 16, 56, 124, 255, 255
  0, 0, 0, 0, 2, 7, 255, 255
end data
`;
const FRAMES = 48;
async function run(name, flush, options) {
  const built = build(temp.dir, name, scrollExample(flush, options), options);
  const core = await boot(built);
  const cycles = [];
  let dropped = 0;
  for (let frame = 0; frame < FRAMES; frame += 1) {
    const call = measureCall(core, built, "AMY_UPROC_UploadScroll");
    cycles.push(call.cycles);
    dropped += call.dropped;
  }
  runFrames(core, 1);
  const digest = vramDigest(core, 0, 0x0800);
  core.destroy();
  const hook = built.asm.split(/\r?\n/);
  const start = hook.findIndex((line) => line.trim() === "AMY_UPROC_UploadScroll:");
  const body = hook.slice(start, start + 8).join("\n");
  return { built, digest, dropped, body, max: Math.max(...cycles), mean: Math.round(cycles.reduce((a, b) => a + b, 0) / cycles.length), rom: built.rom.length };
}

try {
  const guarded = await run("guarded", "flush vram");
  const paced = await run("paced", "raw flush vram paced");
  const raw = await run("raw", "raw flush vram");
  const budget = await run("budget", "raw flush vram paced after 16");
  const allRaw = await run("all-raw", "raw flush vram", { loadFlush: "raw flush vram" });

  assert.match(guarded.body, /call AMY_VRAM_BEGIN[\s\S]*call AMY_SCROLL_FLUSH[\s\S]*call AMY_VRAM_END/, "the manual's hook pays the managed wrapper");
  for (const [label, result] of [["paced", paced], ["raw", raw], ["budget", budget], ["all raw", allRaw]]) {
    assert.equal(/AMY_VRAM_BEGIN|AMY_VRAM_END/.test(result.body), false, `${label}: no wrapper in the hook`);
    assert.equal(result.digest, guarded.digest, `${label}: same pattern table as the guarded example after ${FRAMES} frames`);
    assert.equal(result.dropped, 0, `${label}: no dropped VRAM access`);
  }
  assert.equal(guarded.dropped, 0, "guarded: no dropped VRAM access");
  const wrapper = guarded.max - paced.max;
  assert.ok(wrapper >= 480 && wrapper <= 530, `raw flush vram paced saves the wrapper (${wrapper} cycles of ${guarded.max})`);
  // On this small example (24 bytes in three runs) the budget's bookkeeping, about 110 cycles a
  // run, costs more than it saves: it is a tool for large flushes that straddle the end of the blank.
  assert.ok(raw.max < paced.max && raw.max < budget.max, `raw ${raw.max} is the cheapest (paced ${paced.max}, paced after 16 ${budget.max})`);
  assert.ok(budget.max - paced.max < 400, `paced after 16 stays within 400 cycles of paced on a small flush (${budget.max - paced.max})`);
  // 24 pattern bytes when both strips change: 8 cycles a byte less without pacing.
  assert.ok(paced.max - raw.max >= 150, `the unpaced loop saves at least 150 cycles on 24 bytes (${paced.max - raw.max})`);
  assert.equal(/AMY_SCROLL_WRITE:/.test(allRaw.built.asm), false, "a program that only uses raw flush vram links only the unpaced writer");
  assert.ok(/AMY_SCROLL_WRITE:/.test(raw.built.asm) && /AMY_SCROLL_WRITE_RAW:/.test(raw.built.asm), "a program that uses both links both send chains");
  assert.ok(allRaw.rom < guarded.rom, `all-raw ROM (${allRaw.rom}) is smaller than the manual's example (${guarded.rom})`);

  for (const profile of PROFILES) {
    const result = await run(`profile-${profile}`, "raw flush vram paced after 16", { profile });
    assert.equal(result.digest, guarded.digest, `${profile}: same pattern table`);
    assert.equal(result.dropped, 0, `${profile}: no dropped VRAM access`);
  }

  // A wide strip (16 columns x 2 rows = 256 pattern bytes a flush): runs of 48 bytes and more go
  // through the sixteen-OUTI writer, and here the byte budget pays.
  const wide = {};
  for (const [label, flush] of [["guarded", "flush vram"], ["paced", "raw flush vram paced"], ["budget", "raw flush vram paced after 128"], ["raw", "raw flush vram"]]) {
    const art = Array.from({ length: 256 }, (_, index) => (index * 37 + (index >> 3)) & 255);
    const built = build(temp.dir, `wide-${label}`, `u16 Camera = 0
strip Hills from HillArt columns 16 rows 2 at 128
on vblank UploadScroll
tile screen shared
screen off
scroll strip Hills to 0
flush vram
screen on
ScrollAgain:
Camera = Camera + 3
scroll strip Hills to Camera
wait
goto ScrollAgain
sub UploadScroll:
  ${flush}
end sub
data HillArt bytes
  ${art.join(",")}
end data
`);
    const core = await boot(built);
    const cycles = [];
    let dropped = 0;
    for (let frame = 0; frame < 24; frame += 1) {
      const call = measureCall(core, built, "AMY_UPROC_UploadScroll");
      cycles.push(call.cycles);
      dropped += call.dropped;
    }
    runFrames(core, 1);
    wide[label] = { digest: vramDigest(core, 0, 0x0800), dropped, max: Math.max(...cycles), rom: built.rom.length, asm: built.asm };
    core.destroy();
  }
  for (const label of ["paced", "budget", "raw"]) {
    assert.equal(wide[label].digest, wide.guarded.digest, `wide strip, ${label}: same pattern table as the guarded flush`);
    assert.equal(wide[label].dropped, 0, `wide strip, ${label}: no dropped VRAM access in the blank`);
  }
  assert.ok(/AMY_RAW_OUTI16:/.test(wide.raw.asm), "the wide strip links the sixteen-OUTI writer");
  assert.ok(wide.raw.max < wide.budget.max && wide.budget.max < wide.paced.max && wide.paced.max < wide.guarded.max,
    `wide strip: raw ${wide.raw.max} < paced after 128 ${wide.budget.max} < paced ${wide.paced.max} < guarded ${wide.guarded.max}`);

  if (process.argv.includes("--table")) {
    console.log("| Hook, one 256-byte strip | Hook cycles, worst | ROM bytes |");
    console.log("|---|---:|---:|");
    for (const [label, key] of [["`flush vram`", "guarded"], ["`raw flush vram paced`", "paced"], ["`raw flush vram paced after 128`", "budget"], ["`raw flush vram`", "raw"]]) {
      console.log(`| ${label} | ${wide[key].max.toLocaleString("en-CA")} | ${wide[key].rom} |`);
    }
    console.log("| Hook of the manual's scrolling example | Hook cycles, worst / mean | ROM bytes |");
    console.log("|---|---:|---:|");
    for (const [label, result] of [["`flush vram` (as printed in the manual)", guarded], ["`raw flush vram paced`", paced], ["`raw flush vram paced after 16`", budget], ["`raw flush vram`", raw], ["`raw flush vram`, also at load time", allRaw]]) {
      console.log(`| ${label} | ${result.max.toLocaleString("en-CA")} / ${result.mean.toLocaleString("en-CA")} | ${result.rom} |`);
    }
  }
  console.log(`test-raw-flush-vram: OK (hook worst case: guarded ${guarded.max}, raw paced ${paced.max}, raw ${raw.max} cycles)`);
} finally {
  temp.cleanup();
}
