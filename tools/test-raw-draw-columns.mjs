// `raw draw columns`: the raycast renderer without its automatic behaviours.
//
// `draw columns` refuses to compile unless `nmi off` precedes it in the same routine, reads the
// VDP status and waits for a fresh vertical blank before every page flip. The raw form compiles
// wherever the programmer writes it, never touches the status port and flips as soon as the
// hidden page is complete. The programmer owns the window (no VBlank NMI inside the statement)
// and accepts that a flip can land in the picture.
import assert from "node:assert/strict";
import { requireBios, makeTemp, build, compile, expectRefused, boot, addressOf, vramDigest, runFrames } from "./raw-form-test-support.mjs";

if (!requireBios("test-raw-draw-columns")) process.exit(0);
const temp = makeTemp("amy-raw-draw");
const map = Array.from({ length: 9 }, (_, y) => Array.from({ length: 32 }, (_, x) => {
  if (y === 0 || y === 8 || x === 0 || x === 31) return (x + y) % 5;
  if (x === 8 && y >= 3 && y <= 6) return 3;
  return 255;
}));
const palette = Array.from({ length: 30 }, (_, index) => 2 + (index % 13));
const program = (draw, { nmiOff = "nmi off", inSub = false } = {}) => `
u16 CameraX = $0380, CameraY = $0480
u8 Bearing = 0, Presented = 0
mode 2 screen
screen on
${nmiOff}
RenderLoop:
raycast view map Room at CameraX, CameraY heading Bearing into Columns
${inSub ? "Present" : draw}
inc Presented
if Presented = 8 then goto Finished
Bearing = Bearing + 17
goto RenderLoop
Finished:
goto Finished
${inSub ? `sub Present:\n  ${draw}\n  return\nend sub` : ""}
data Room bytes
${map.map((row) => row.join(",")).join("\n")}
end data
data Walls bytes ${palette.join(",")}
`;
const drawRoutine = (built) => {
  const lines = built.asm.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === "AMY_RAY_DRAW:");
  const end = lines.findIndex((line, index) => index > start && line.trim() === "AMY_RAY_ROW_DEPTH:");
  assert.ok(start >= 0 && end > start, "renderer in the listing");
  return lines.slice(start, end).join("\n");
};
async function present(built) {
  const core = await boot(built);
  let frames = 2;
  runFrames(core, 2);            // start-up clears the counter (RAM is seeded with noise)
  while (core.readRam(addressOf(built, "Presented"), 1)[0] < 8) {
    core.runFrame();
    frames += 1;
    assert.ok(frames < 600, "eight views were presented");
  }
  runFrames(core, 2);
  const page = (core.getVdpRegisters()[2] & 15) * 1024;
  const result = { frames, shown: vramDigest(core, page, 640), dropped: core.getDroppedVramAccesses(), r1: core.getVdpRegisters()[1] };
  core.destroy();
  return result;
}

try {
  const guarded = build(temp.dir, "guarded", program("draw columns Columns with variants Walls"));
  const raw = build(temp.dir, "raw", program("raw draw columns Columns with variants Walls"));
  assert.match(drawRoutine(guarded), /AMY_RAY_WAIT:/, "draw columns waits for a fresh vertical blank");
  assert.match(drawRoutine(guarded), /in a,\(\$BF\)/, "draw columns reads the VDP status");
  assert.equal(/AMY_RAY_WAIT|in a,\(\$BF\)/.test(drawRoutine(raw)), false, "raw draw columns neither waits nor reads the VDP status");

  const guardedRun = await present(guarded);
  const rawRun = await present(raw);
  assert.equal(rawRun.shown, guardedRun.shown, "the eighth view on screen is the same picture");
  assert.equal(rawRun.dropped, 0, "raw draw columns: no dropped VRAM access");
  assert.ok(rawRun.frames < guardedRun.frames, `eight views take fewer frames without the forced wait (${rawRun.frames} against ${guardedRun.frames})`);

  // The compile refusal: lifted by the programmer's word, in main code and in a routine.
  expectRefused(temp.dir, "refused", program("draw columns Columns with variants Walls", { nmiOff: "" }), /Use nmi off before draw columns/);
  expectRefused(temp.dir, "refused-sub", program("draw columns Columns with variants Walls", { inSub: true }), /Use nmi off before draw columns/);
  const inSub = build(temp.dir, "raw-sub", program("raw draw columns Columns with variants Walls", { inSub: true }));
  assert.equal((await present(inSub)).shown, guardedRun.shown, "raw draw columns in a routine called with NMI off draws the same picture");
  assert.ok(compile(temp.dir, "raw-nmi-on", program("raw draw columns Columns with variants Walls", { nmiOff: "" })).ok, "raw draw columns compiles without nmi off: the window is the programmer's");
  expectRefused(temp.dir, "mixed", program("draw columns Columns with variants Walls\nraw draw columns Columns with variants Walls"), /either draw columns or raw draw columns/);

  console.log(`test-raw-draw-columns: OK (eight views: ${guardedRun.frames} frames with draw columns, ${rawRun.frames} with raw draw columns)`);
} finally {
  temp.cleanup();
}
