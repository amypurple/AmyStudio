import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "amy-packed-word-"));
const source = join(temp, "test.alexis");
const asm = join(temp, "test.asm");
function compile(text) {
  writeFileSync(source, text);
  const result = spawnSync(process.execPath, ["tools/amyc.mjs", source, "--asm", asm], { encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

try {
  const result = compile(`const Small = $23
data Packed bytes 5,6,#$0123,#Small,#-1,300
data Widths bytes -1,#$0001
data Repeated bytes
  #$0023 count 2
end data
`);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const listing = readFileSync(asm, "utf8");
  assert.match(listing, /db \$05,\$06,\$23,\$01,\$23,\$00,\$FF,\$FF\s+db \$2C,\$01/i);
  assert.match(listing, /^\s*db \$FF,\$01,\$00\r?$/im);
  assert.match(listing, /db \$23,\$00,\$23,\$00/i);
  for (const invalid of ["#65536", "#-32769", "#Missing"]) {
    const result = compile(`data Packed bytes 5,${invalid}\n`);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /Packed item 2: .*must be a compile-time word value/);
  }
  console.log("Packed word byte data: PASS");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
