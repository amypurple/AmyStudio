// The example studio/examples-src/pro-raw-vblank-upload.alexis against its guarded twin (the
// same source without `raw` and without `guard off`): same VRAM after the same number of
// frames, no dropped access, and the cycles of the VBlank routine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requireBios, root, makeTemp, build, boot, measureCall, vramDigest, runFrames } from "./raw-form-test-support.mjs";

if (!requireBios("test-pro-raw-vblank-upload")) process.exit(0);
const temp = makeTemp("amy-pro-raw");
try {
  const example = readFileSync(join(root, "studio/examples-src/pro-raw-vblank-upload.alexis"), "utf8");
  const twin = example.replace(/^(\s*)raw /gm, "$1").replace(/^\s*guard off.*$/m, "");
  assert.ok(!/^\s*raw /m.test(twin) && /^\s*raw flush vram/m.test(example));
  const run = async (name, source) => {
    const built = build(temp.dir, name, source);
    const core = await boot(built);
    const cycles = [];
    let dropped = 0;
    for (let frame = 0; frame < 40; frame += 1) {
      const call = measureCall(core, built, "AMY_UPROC_VBlankUploads");
      cycles.push(call.cycles);
      dropped += call.dropped;
    }
    runFrames(core, 1);
    const result = { built, dropped, max: Math.max(...cycles), vram: vramDigest(core) };
    core.destroy();
    return result;
  };
  const raw = await run("raw", example);
  const guarded = await run("guarded", twin);
  assert.equal(raw.vram, guarded.vram, "the raw example and its guarded twin show the same thing");
  assert.equal(raw.dropped, 0, "no dropped VRAM access in the VBlank routine");
  const hook = raw.built.asm.match(/^AMY_UPROC_VBlankUploads:[\s\S]*?^\s+ret\b/im);
  assert.ok(hook, "the complete VBlank hook is present");
  assert.doesNotMatch(hook[0], /AMY_VRAM_(?:BEGIN|END)|AMY_RELEASE_VDP_GUARD|\(\$701F\)/,
    "the raw VBlank hook does not use the guards linked for screen setup");
  assert.ok(raw.max < 2100 && guarded.max > 3000, `VBlank routine: ${raw.max} cycles raw, ${guarded.max} guarded (the example's comment says about 1,900 and 3,100)`);
  assert.ok(raw.built.rom.length < guarded.built.rom.length, `ROM ${raw.built.rom.length} raw, ${guarded.built.rom.length} guarded`);
  console.log(`test-pro-raw-vblank-upload: OK (VBlank routine ${raw.max} cycles raw, ${guarded.max} guarded; ROM ${raw.built.rom.length} against ${guarded.built.rom.length})`);
} finally {
  temp.cleanup();
}
