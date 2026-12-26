#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = [
  "org $8000",
  '    ASSERT $ >= $8000, "Amy fixed data must start at or above $8000"',
  "    align 256",
  "Table: db $4D",
  '    ASSERT $ <= $C000, "Amy fixed data exceeds the fixed window ending at $BFFF"',
  '    ASSERT $ <= $9000, "User check"'
].join("\n");

const temp = mkdtempSync(join(tmpdir(), "amy-mdl-fixed-rom-"));
try {
  const input = join(temp, "fixed.asm");
  const output = join(temp, "translated.asm");
  const translator = fileURLToPath(new URL("./translate-amy-asm-to-mdl.js", import.meta.url));
  writeFileSync(input, source);
  function translate(target) {
    execFileSync(process.execPath, [translator, "--in", input, "--out", output, "--target", target]);
    return readFileSync(output, "utf8");
  }
  const mdl = translate("mdl");
  assert.match(mdl, /ds \(256 - \(\$ % 256\)\) % 256, #FF/);
  assert.match(mdl, /Table: db #4D/);
  assert.doesNotMatch(mdl, /Amy fixed data/);
  assert.match(mdl, /ASSERT \$ <= #9000, "User check"/);
  assert.match(translate("copt"), /align 256/);
  writeFileSync(input, [
    "org $8000",
    "    db $55,$AA",
    "AMY_PROGRAM_END:",
    '    forg $7800,"a FujiNet cartridge program must end below the mailbox at $F800 (30 KiB)"',
    "    forg $7CFC",
    '    db "FUJI"',
    "    forg $8000"
  ].join("\n"));
  const fujiNet = translate("mdl");
  assert.match(fujiNet, /ds #F800 - \$, #FF\s+ds #FCFC - \$, #FF\s+db "FUJI"\s+ds #10000 - \$, #FF/);
  assert.match(translate("copt"), /forg #7CFC/);
  console.log("MDL fixed ROM translation passed.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
