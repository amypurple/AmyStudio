// `fill V count N to vram.*` with a count that is loaded through HL (a u16 variable or a
// computed count). The count load used to destroy the target address in HL, so nothing was
// filled. Checked in the emulator, guarded and inside an `nmi off` batch, in five profiles.
import assert from "node:assert/strict";
import { requireBios, makeTemp, build, boot, runFrames, PROFILES } from "./raw-form-test-support.mjs";

if (!requireBios("test-fill-to-vram-variable-count")) process.exit(0);
const source = (batch) => `u16 N = 32
u8 B = 5
u16 M = 3
u16 Zero = 0
tile screen
screen on
${batch ? "nmi off" : ""}
fill $41 count N to vram.name + 64
fill $42 count B to vram.name + 128
fill $43 count 4 to vram.name + 160
fill $44 count N + 8 to vram.name + 192
fill $45 count N to vram.name + M
fill $46 count Zero to vram.name + 300
fill $47 count N to vram.name + 760
${batch ? "nmi on" : ""}
Done:
  goto Done
`;
const temp = makeTemp("amy-fill-count");
try {
  for (const profile of PROFILES) {
    for (const batch of [false, true]) {
      const built = build(temp.dir, batch ? "batch" : "guarded", source(batch), { profile });
      const core = await boot(built);
      runFrames(core, 90);
      const name = core.readVram(0x1800, 768);
      core.destroy();
      const run = (start, count, value, what) => {
        for (let index = 0; index < count; index += 1) assert.equal(name[start + index], value, `${profile}${batch ? " batch" : ""}: ${what}, cell ${start + index}`);
      };
      run(64, 32, 0x41, "u16 variable count");
      assert.notEqual(name[96], 0x41, "the fill stops at the count");
      run(128, 5, 0x42, "u8 variable count");
      run(160, 4, 0x43, "constant count");
      run(192, 40, 0x44, "computed count");
      run(3, 32, 0x45, "u16 count and run-time offset, from its first cell");
      assert.notEqual(name[300], 0x46, "a zero count fills nothing");
      run(760, 8, 0x47, "a fill that ends inside VRAM is done");
    }
  }
  console.log("test-fill-to-vram-variable-count: OK");
} finally {
  temp.cleanup();
}
