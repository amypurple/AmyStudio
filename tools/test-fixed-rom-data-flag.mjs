import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// --fixed-rom-data (opt-in, for hand-managed MegaCart builds): fail when Amy text literals / ROM data
// land at $C000+; pass when AMY_ROM_DATA_HERE: keeps them in the fixed half. Without the flag nothing changes.
const root = fileURLToPath(new URL("../", import.meta.url));
const dir = path.join(root, "build", "fixed-rom-data-flag");
fs.mkdirSync(dir, { recursive: true });
const source = 'text screen\ndata Table bytes $42\nprint at 0,0, "FIXED?"\nloop forever\nasm {\nANCHOR\norg $C000\njp SwitchCode\nSwitchCode:\nret\n}\nasm {\nExtraData:\ndb $5A\n}\n';
function compile(name, text, profile, flag) {
  const base = path.join(dir, name);
  fs.writeFileSync(base + ".alexis", text);
  const args = ["tools/amyc.mjs", base + ".alexis", "--opt", profile, "--rom", base + ".rom", "--symbols", base + ".sym"];
  if (flag) args.push("--fixed-rom-data");
  return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
}
for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
  const plain = compile(`${profile}-plain`, source.replace("ANCHOR", ""), profile, false);
  assert.equal(plain.status, 0, plain.stderr);
  const flagged = compile(`${profile}-flagged`, source.replace("ANCHOR", ""), profile, true);
  assert.equal(flagged.status, 1, `${profile}: expected failure`);
  assert.match(flagged.stderr, /--fixed-rom-data: Amy ROM data pool must fit/);
  assert.match(flagged.stderr, /3 pool labels outside the window/i);
  for (const label of ["AMY_TEXT_LITERAL_0", "AMY_UDATA_Table", "ExtraData"]) {
    assert.match(flagged.stderr, new RegExp(`${label} at \\$C[0-9A-F]{3}`, "i"));
  }
  assert.match(flagged.stderr, /Place AMY_ROM_DATA_HERE:/);
  const anchored = compile(`${profile}-anchored`, source.replace("ANCHOR", "AMY_ROM_DATA_HERE:"), profile, true);
  assert.equal(anchored.status, 0, anchored.stderr);
  const a = fs.readFileSync(path.join(dir, `${profile}-plain.rom`));
  const b = fs.readFileSync(path.join(dir, `${profile}-anchored.rom`));
  assert.ok(a.length > 0 && b.length > 0);
}
const edgeSource = "data Table bytes 1,2,3\nloop forever\nasm {\norg $B800\nret\n}\n";
const edgeProbe = compile("edge-probe", edgeSource, "balanced", false);
assert.equal(edgeProbe.status, 0, edgeProbe.stderr);
const edgeSymbols = fs.readFileSync(path.join(dir, "edge-probe.sym"), "utf8");
const edgeStart = Number.parseInt(edgeSymbols.match(/^AMY_UDATA_Table: equ \$([\da-f]+)/im)[1], 16);
const crossingOrigin = 0xbfff - (edgeStart - 0xb800);
const crossing = compile("crossing", edgeSource.replace("$B800", "$" + crossingOrigin.toString(16)), "balanced", true);
assert.equal(crossing.status, 1, crossing.stderr);
assert.match(crossing.stderr, /Amy ROM data pool exceeds the fixed window/);
const manifest = path.join(dir, "unsupported.amy.json");
fs.writeFileSync(manifest, "{}");
const unsupported = spawnSync(process.execPath, ["tools/amyc.mjs", manifest, "--fixed-rom-data"], { cwd: root, encoding: "utf8" });
assert.equal(unsupported.status, 2, unsupported.stderr);
assert.match(unsupported.stderr, /requires a single-source ColecoVision cartridge build/);
console.log("--fixed-rom-data checks passed");
