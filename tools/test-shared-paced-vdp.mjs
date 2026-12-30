import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { biosPath, build, makeTemp, requireBios, traceVdpPorts } from "./raw-form-test-support.mjs";

const helper = /^AMY_RAW_WRITE_BLOCK_PACED:/m;
const program = (counts, { explicit = false, displayOff = true } = {}) => [
  "data TransferData bytes " + Array.from({ length: 256 }, (_, i) => i).join(","),
  "mode 2 screen",
  "TransfersBegin:",
  "nmi off",
  displayOff ? "display off" : "display on",
  "guard off",
  ...counts.map((count, index) =>
    `${explicit ? "raw " : ""}copy TransferData count ${count} to vram.pattern + ${index * 256}${explicit ? " paced" : ""}`),
  "TransfersEnd:",
  "guard on",
  "loop forever",
  ""
].join("\n");

async function trace(built, region) {
  const core = await GearcolecoTestCore.create();
  try {
    core.loadBios(readFileSync(biosPath));
    core.loadRom(built.rom, { region: GEARCOLECO_TEST_REGION[region] });
    core.setAccurateVdpTiming(true);
    const result = traceVdpPorts(core, built, "AMY_ULBL_TransfersBegin", "AMY_ULBL_TransfersEnd");
    assert.equal(result.dropped, 0);
    return result;
  } finally {
    core.destroy();
  }
}

const temp = makeTemp("amy-shared-paced-vdp");
try {
  const counts = [8, 256, 96];
  const two = build(temp.dir, "two", program(counts.slice(0, 2)));
  const active = build(temp.dir, "active", program(counts, { displayOff: false }));
  assert.ok(!helper.test(two.asm), "two sites cannot pay for the shared writer");
  assert.ok(!helper.test(active.asm), "never outline a transfer with the display on");
  for (const profile of ["off", "balanced"]) {
    const inline = build(temp.dir, "inline", program(counts, { explicit: true }), { profile });
    const shared = build(temp.dir, "shared", program(counts), { profile });
    assert.ok(!helper.test(inline.asm), "explicit pacing keeps its existing instruction sequence");
    assert.ok(helper.test(shared.asm), "eligible copies use one paced writer");
    assert.equal(inline.rom.length - shared.rom.length, 2, "three calls amortize the 19-byte writer");
    if (!requireBios("shared paced VDP runtime")) continue;
    for (const region of ["NTSC", "PAL"]) {
      const original = await trace(inline, region);
      const outlined = await trace(shared, region);
      assert.deepEqual(outlined.trace, original.trace);
      assert.equal(outlined.trace.filter((entry) => entry.startsWith("w BE ")).length, 360);
    }
  }
  console.log("Shared paced VDP copies: PASS");
} finally {
  temp.cleanup();
}
