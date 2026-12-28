// `rept N` ... `endm` inside an `asm { }` block. The assembler used to read `rept` as a
// directive and ignore it: the body was assembled once and a 16-byte table came out as 4 bytes,
// with no message. Also pinned here: nesting, `repeat` ... `endr`, `while`, macros (all of which
// stopped with a duplicate-label error inside an asm block because of the per-line marker
// labels), the same forms in an included ASM file, and the directives that are refused because
// the assembler would skip them silently.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { makeTemp, compile, build, root, PROFILES } from "./raw-form-test-support.mjs";

const temp = makeTemp("amy-inline-rept");
const program = (asmBody) => `project "T"\nsub start:\n  text screen\n  do\n    wait 1 frames\n  loop\nend sub\nasm {\nTableA:\n${asmBody}\nTableEnd:\n}\n`;
const table = (built) => {
  const start = built.symbols.get("TableA");
  const end = built.symbols.get("TableEnd");
  assert.ok(Number.isInteger(start) && Number.isInteger(end), "table labels");
  return Array.from(built.rom.slice(start - 0x8000, end - 0x8000));
};
const times = (count, bytes) => Array.from({ length: count }, () => bytes).flat();
try {
  const cases = [
    ["repeat keywords as EQU names", "RepT equ $727A\nRepeat equ 2\n  dw RepT\n  db Repeat", [0x7a, 0x72, 2]],
    ["keyword EQU within a repeat", "  rept 1\nRepeat .equ 7\n  db Repeat\n  endr", [7]],
    ["rept 4 / endm", "  rept 4\n    db 1,2,3,4\n  endm", times(4, [1, 2, 3, 4])],
    ["REPT / ENDM upper case", "  REPT 4\n    DB 1,2,3,4\n  ENDM", times(4, [1, 2, 3, 4])],
    ["rept / endr", "  rept 3\n    db 5,6\n  endr", times(3, [5, 6])],
    [".rept / .endm", "  .rept 2\n    db 9\n  .endm", [9, 9]],
    ["rept 0", "  rept 0\n    db 1,2,3,4\n  endm\n  db 7", [7]],
    ["rept with an expression", "  rept 2*3\n    db 8\n  endm", times(6, [8])],
    ["rept with a comment", "  rept 2 ; twice\n    db 8 ; eight\n  endm ; done", [8, 8]],
    ["nested rept 2 x 3", "  rept 2\n    db $AA\n    rept 3\n      db 1,2\n    endm\n  endm", times(2, [0xAA, ...times(3, [1, 2])])],
    ["rept around instructions", "  rept 3\n    rrca\n  endm", [0x0F, 0x0F, 0x0F]],
    ["two blocks in a row", "  rept 2\n    db 1\n  endm\n  rept 2\n    db 2\n  endm", [1, 1, 2, 2]],
    ["repeat / endr", "  repeat 4\n    db 1,2,3,4\n  endr", times(4, [1, 2, 3, 4])],
    ["nested repeat", "  repeat 2\n  repeat 3\n    db 4\n  endr\n  endr", times(6, [4])],
    ["macro used twice", "  macro four\n    db 1,2,3,4\n  endm\n  four\n  four", times(2, [1, 2, 3, 4])],
    ["rept inside a macro", "  macro trio\n    rept 3\n      db 6\n    endm\n  endm\n  trio\n  trio", times(6, [6])],
    ["while / wend", "  let i = 0\n  while i < 4\n    db 1\n    let i = i + 1\n  wend", [1, 1, 1, 1]],
    ["times", "  times 4 db 1,2,3,4", times(4, [1, 2, 3, 4])]
  ];
  for (const [name, asmBody, expected] of cases) {
    for (const profile of name === "rept 4 / endm" || name.startsWith("nested rept") ? PROFILES : ["balanced"]) {
      const built = build(temp.dir, "case", program(asmBody), { profile });
      assert.deepEqual(table(built), expected, `${name} (${profile})`);
    }
  }
  // The repro of the report: 16 bytes, not 4.
  const repro = build(temp.dir, "repro", program("  rept 4\n    db 1,2,3,4\n  endm"));
  assert.equal(table(repro).length, 16);

  // An error inside or after a repeat block still names the Amy line.
  const bad = compile(temp.dir, "bad", program("  rept 2\n    db 1\n  endm\n  frobnicate 4"));
  assert.notEqual(bad.status, 0);
  assert.match(bad.output, /Amy line 13 \(inline ASM\)/, bad.output);

  // Refused, with a message.
  const refused = [
    ["  rept 4\n    db 1,2,3,4", /REPT at line \d+: Missing ENDM/],
    ["  rept 2\nInner:\n    db 1\n  endm", /Duplicate label 'Inner'/],
    ["  rept Unknown_Count\n    db 1\n  endm", /REPEAT at line \d+: Cannot evaluate count/],
    ["  cond 0\n    db 1\n  endc", /'cond' is not carried out by the assembler/],
    ["  db 1\n  endc", /'endc' is not carried out by the assembler/],
    ["  db 1\n  end\n  db 2", /'end' is not carried out by the assembler/]
  ];
  for (const [asmBody, pattern] of refused) {
    const result = compile(temp.dir, "refused", program(asmBody));
    assert.notEqual(result.status, 0, `should be refused:\n${asmBody}`);
    assert.match(result.output, pattern, asmBody);
  }

  // The same directive in an assembly file given to the assembler directly.
  const asmPath = join(temp.dir, "direct.asm");
  const binPath = join(temp.dir, "direct.bin");
  writeFileSync(asmPath, "  org $8000\n  rept 4\n  db 1,2,3,4\n  endm\n  REPT 2\n  rept 3\n  db 7\n  endm\n  ENDM\n");
  const direct = spawnSync(process.execPath, ["tools/amyz80.mjs", asmPath, "-o", binPath], { cwd: root, encoding: "utf8" });
  assert.equal(direct.status, 0, `${direct.stdout}${direct.stderr}`);
  assert.match(`${direct.stdout}${direct.stderr}`, /direct\.bin: 22 bytes/);
  console.log(`test-inline-asm-rept: OK (${cases.length} forms, ${refused.length} refusals)`);
} finally {
  temp.cleanup();
}
