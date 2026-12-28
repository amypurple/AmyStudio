import assert from "node:assert/strict";
import { build, makeTemp } from "./raw-form-test-support.mjs";

const temp = makeTemp("amy-banked-pool-warning");
const program = (instruction, anchor) => `project "Banked data warning"
sub start:
  print at 0,0, "Shared text"
  loop forever
end sub
asm {
${instruction}
ret
${anchor ? "AMY_ROM_DATA_HERE:" : ""}
defs $4100,$ff
}
`;
try {
  const warning = /Amy ROM data starts at \$[C-F][0-9A-F]{3}.*AMY_ROM_DATA_HERE:/;
  for (const profile of ["off", "balanced"]) {
    const banked = build(temp.dir, "banked", program("ld a,($FFC0)", false), { profile });
    assert.match(banked.output, warning);
    const flat = build(temp.dir, "flat", program("ld hl,$FFFF", false), { profile });
    assert.doesNotMatch(flat.output, warning);
    const anchored = build(temp.dir, "anchored", program("ld a,($FFC0)", true), { profile });
    assert.doesNotMatch(anchored.output, warning);
  }
  console.log("Hand-managed ROM data warning: PASS");
} finally {
  temp.cleanup();
}
