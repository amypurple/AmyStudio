import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { instrumentAmySourceWithSourceMarkers, stripGeneratedSourceMarkers } from "../studio/core/editor/sourceBreakpoints.js";

const source = [
  'project "Source marker parity"',
  "data Table bytes 1,2",
  "u8 Value = 0",
  "sub Start:",
  "  Value = Table[0]",
  "  if defined MISSING_FLAG",
  "    Value = 5",
  "  end defined",
  "  asm {",
  "    .timed",
  "    nop",
  "    .endtimed",
  "  }",
  "  loop forever",
  "end sub",
  ""
].join("\n");
const marked = instrumentAmySourceWithSourceMarkers(source);
assert.match(marked, /debug source marker 7/);
const directory = mkdtempSync(join(tmpdir(), "amy-source-parity-"));
const cli = fileURLToPath(new URL("./amyc.mjs", import.meta.url));
try {
  for (const profile of ["off", "balanced"]) {
    const compile = (text) => {
      // Keep the input filename stable so it cannot affect the generated ASM.
      const input = join(directory, "program.alexis");
      const asm = join(directory, "program.asm");
      const rom = join(directory, "program.rom");
      writeFileSync(input, text);
      const result = spawnSync(process.execPath, [cli, input, "--opt", profile, "--asm", asm, "--rom", rom], { encoding: "utf8" });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return { asm: readFileSync(asm, "utf8"), rom: readFileSync(rom) };
    };
    const regular = compile(source);
    const debug = compile(marked);
    assert.match(regular.asm, /AMY_USER_ASM_TIMED_BEGIN_/);
    assert.match(debug.asm, /; @amy-source-line 5\b/);
    assert.doesNotMatch(debug.asm, /; @amy-source-line 7\b/);
    assert.equal(stripGeneratedSourceMarkers(debug.asm), stripGeneratedSourceMarkers(regular.asm), profile);
    assert.deepEqual(debug.rom, regular.rom, profile);
  }
  console.log("Source breakpoint ASM and ROM parity: PASS (Off and Balanced)");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
