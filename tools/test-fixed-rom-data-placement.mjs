import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = path.join(root, "build", "fixed-pool-and-equ");
fs.mkdirSync(dir, { recursive: true });
const source = 'text screen\ndata Table bytes $42\nprint at 0,0, "FIXED?"\nloop forever\nasm {\nANCHOR\norg $C000\njp SwitchCode\nSwitchCode:\nret\n}\n';
const options = ["off", "safe", "balanced", "aggressive", "experimental"];
function compile(label, source, profile = "balanced") {
  const name = path.join(dir, label);
  fs.writeFileSync(name + ".alexis", source);
  return spawnSync(process.execPath, ["tools/amyc.mjs", name + ".alexis", "--opt", profile, "--rom", name + ".rom", "--symbols", name + ".sym"], { cwd: root, encoding: "utf8" });
}
for (const profile of options) {
  for (const [mode, anchor] of [["default", ""], ["fixed", "AMY_ROM_DATA_HERE:"]]) {
    const name = profile + "-" + mode;
    const result = compile(name, source.replace("ANCHOR", anchor), profile);
    assert.equal(result.status, 0, result.stderr);
    const symbols = fs.readFileSync(path.join(dir, name + ".sym"), "utf8");
    const literal = Number.parseInt(symbols.match(/^AMY_TEXT_LITERAL_0: equ \$([\dA-F]+)/m)[1], 16);
    const table = Number.parseInt(symbols.match(/^AMY_UDATA_Table: equ \$([\dA-F]+)/m)[1], 16);
    assert.equal(literal < 0xc000, mode === "fixed");
    assert.equal(table < 0xc000, mode === "fixed");
    assert.match(symbols, /^SwitchCode: equ \$C003/m);
    console.log(name, literal.toString(16));
  }
}
for (const value of [6, 7]) {
  const result = compile("equ-" + value, 'asm {\nNAni equ $0006\nNANI equ ' + value + '\nld a,NAni\nld b,NANI\n}\nloop forever\n');
  assert.equal(result.status, value === 6 ? 0 : 1, result.stderr);
  if (value === 7) assert.match(result.stderr, /EQU 'NAni' \(6\) conflicts with EQU 'NANI' \(7\)/);
}
console.log("Case-variant EQU checks passed");
const forward = compile("equ-forward", "asm {\nNAni equ Later + 1\nNANI equ 6\nDerived equ NAni + 1\nLater equ 5\nld a,Derived\n}\nloop forever\n");
assert.equal(forward.status, 0, forward.stderr);
assert.match(fs.readFileSync(path.join(dir, "equ-forward.sym"), "utf8"), /^Derived: equ \$0007/m);
const overflow = compile("overflow", source.replace("ANCHOR", "org $BFFE\nAMY_ROM_DATA_HERE:"));
assert.equal(overflow.status, 1, overflow.stderr);
assert.match(overflow.stderr, /Amy ROM data pool exceeds the fixed window/);
console.log("Fixed-window overflow check passed");
