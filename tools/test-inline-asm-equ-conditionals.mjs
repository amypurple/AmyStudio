import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, makeTemp, PROFILES, root } from "./raw-form-test-support.mjs";

const source = `project "Inline ASM EQU conditionals"
sub start:
  wait
end sub
asm {
ZeroValue EQU 0
TestTable:
  ifdef zerovalue ; mixed case and a zero value
    db 1
  else
    db 255
  endif
  ifndef ZeroValue
    db 255
  else
    db 2
  endif
  IFDEF MissingValue
    db 255
    IFNDEF AlsoMissing
      HiddenValue EQU 7
      db 255
    ENDIF
  ELSE
    db 3
    ActiveValue EQU 8
  ENDIF
  .ifndef HiddenValue
    db 4
  .endif
  ifdef ActiveValue
    db 5
  endif
  ifdef ForwardValue
    db 6
  else
    db 255
  endif
  ifdef ExternalFlag
    db 7
  else ifdef
    db 8
  end ifdef
TestEnd:
ForwardValue EQU TestEnd-TestTable
}
`;

const temp = makeTemp("amy-inline-equ");
try {
  for (const profile of PROFILES) {
    for (const flag of [false, true]) {
      const { rom, symbols } = build(temp.dir, "branches", source, {
        profile, extraArgs: flag ? ["--define", "ExternalFlag"] : []
      });
      const start = symbols.get("TestTable");
      const end = symbols.get("TestEnd");
      assert.equal(end - start, 7, profile);
      assert.deepEqual([...rom.slice(start - 0x8000, end - 0x8000)],
        [1, 2, 3, 4, 5, 6, flag ? 7 : 8], profile);
      assert.equal(symbols.has("HiddenValue"), false);
    }
  }
  const entry = join(temp.dir, "included-equ.asm");
  const binary = join(temp.dir, "included-equ.bin");
  writeFileSync(join(temp.dir, "definitions.asm"), "IncludedValue EQU 9\n");
  writeFileSync(entry, `org $8000
include "definitions.asm"
ifdef includedvalue
  db IncludedValue
else
  db 255
endif
`);
  const assembled = spawnSync(process.execPath, ["tools/amyz80.mjs", entry, "-o", binary], {
    cwd: root, encoding: "utf8"
  });
  assert.equal(assembled.status, 0, assembled.error?.message || assembled.stdout + assembled.stderr);
  assert.deepEqual([...readFileSync(binary)], [9]);
  console.log("Inline ASM EQU conditionals: PASS (five profiles, both CLI flag states, and an included EQU)");
} finally {
  temp.cleanup();
}
