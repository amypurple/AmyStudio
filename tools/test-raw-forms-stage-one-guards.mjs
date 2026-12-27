// Raw forms and `guard off` regions against the guard rules of the repairs and machine-level
// series: `raw vdp register` is the direct form; inside a `guard off` region a mode statement
// gets no guarded interrupt-off write, register statements are plain OS7 calls, `vdp register`
// is two port writes, and a program whose only VDP work is raw or in such a region links no
// guard state (no $701F marker, no release routine with its deferred frame service).
import assert from "node:assert/strict";
import { makeTemp, build, expectRefused, PROFILES } from "./raw-form-test-support.mjs";

const temp = makeTemp("amy-raw-stage-one");
const body = (asm, label) => {
  const start = asm.indexOf(`${label}:`);
  assert.ok(start >= 0, `label ${label}`);
  const rest = asm.slice(start + label.length + 1);
  const end = rest.search(/\n\s*(?:ret|jp AMY_ULBL_\w+)\s*\n/);
  return rest.slice(0, end < 0 ? rest.length : end + 40);
};
try {
  for (const profile of PROFILES) {
    // 1. Spelling: raw vdp register N = V is vdp register N = V direct.
    const spell = (statement) => build(temp.dir, "spell", `u8 C = 3\ntext screen\nscreen on\nTop:\n  ${statement}\n  wait\n  goto Top\n`, { profile });
    for (const [register, value] of [["7", "$F4"], ["7", "C"], ["1", "$E2"], ["0", "2"]]) {
      const raw = spell(`raw vdp register ${register} = ${value}`);
      const direct = spell(`vdp register ${register} = ${value} direct`);
      const both = spell(`raw vdp register ${register} = ${value} direct`);
      assert.deepEqual(Buffer.from(raw.rom), Buffer.from(direct.rom), `${profile}: raw vdp register ${register} = ${value} gives the bytes of the direct form`);
      assert.deepEqual(Buffer.from(both.rom), Buffer.from(direct.rom), `${profile}: both words together are accepted`);
      assert.equal(/AMY_VDP_WRITE_REG|\(\$701F\)/.test(body(raw.asm, "AMY_ULBL_Top")), false);
    }
    const inline = spell("if C = 3 then raw vdp register 7 = $F1");
    assert.match(body(inline.asm, "AMY_ULBL_Top"), /out \(VDP_CTRL_PORT\),a/);

    // 2. A guard off region covers the stage-one additions.
    const region = (guard) => build(temp.dir, "region", `u8 C = 3
text screen
screen on
Top:
  wait
  Redraw
  wait
  Redraw
  goto Top
sub Redraw:
  ${guard}
  mode 2 screen
  vdp register 7 = $F4
  backdrop 4
  display off
  print at 2,2, "HI"
  vpoke vram.name + 5, C
  put char 65 at 3,3
  display on
  nmi on
end sub
`, { profile });
    const guarded = region("");
    const open = region("guard off");
    const guardedSub = body(guarded.asm, "AMY_UPROC_Redraw");
    const openSub = body(open.asm, "AMY_UPROC_Redraw");
    assert.match(guardedSub, /call AMY_DISABLE_NMI\s*\n\s*call AMY_SET_GRAPHICS_MODE2/, `${profile}: guarded mode statement starts with the interrupt-off write`);
    assert.equal(/AMY_DISABLE_NMI/.test(openSub), false, `${profile}: no guarded interrupt-off write in the region`);
    assert.equal(/AMY_VDP_WRITE_REG|AMY_VRAM_BEGIN|\(\$701F\)|_ANY\b/.test(openSub), false, `${profile}: no guarded call in the region:\n${openSub}`);
    assert.match(openSub, /ld a,\$F4\s*\n(?:\s*ld \(AMY_VDP_R7_SHADOW\),a\s*\n)?\s*out \(VDP_CTRL_PORT\),a/, `${profile}: vdp register is the direct form in the region`);
    assert.equal(/\$701F|VDP_GUARD_PENDING|AMY_RELEASE_VDP_GUARD|AMY_VDP_WRITE_REG:/.test(open.asm), false, `${profile}: the program links no guard state`);
    assert.match(guarded.asm, /AMY_RELEASE_VDP_GUARD:/, `${profile}: the guarded twin links the release routine`);
    assert.ok(open.rom.length < guarded.rom.length, `${profile}: ROM ${open.rom.length} against ${guarded.rom.length}`);
    if (profile === "balanced") console.log(`guard off region: ROM ${open.rom.length}, guarded ${guarded.rom.length}`);

    // 3. After guard on the rules of stage one apply again.
    const back = build(temp.dir, "back", `text screen\nscreen on\nTop:\n  wait\n  Work\n  wait\n  Work\n  goto Top\nsub Work:\n  guard off\n  vdp register 7 = $F1\n  guard on\n  vdp register 7 = $F2\nend sub\n`, { profile });
    assert.match(body(back.asm, "AMY_UPROC_Work"), /(?:call|jp) AMY_VDP_WRITE_REG/, `${profile}: guarded again after guard on`);
  }
  // 4. Refusals.
  expectRefused(temp.dir, "paced", "text screen\nscreen on\nraw vdp register 7 = 1 paced\n", /raw vdp register takes no paced clause/);
  expectRefused(temp.dir, "range", "text screen\nscreen on\nraw vdp register 9 = 1\n", /register number 0\.\.7/);
  console.log("test-raw-forms-stage-one-guards: OK");
} finally {
  temp.cleanup();
}
