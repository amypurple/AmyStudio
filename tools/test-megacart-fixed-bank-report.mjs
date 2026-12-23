import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "amy-fixed-bank-report-"));
const root = new URL("../", import.meta.url);
try {
  const program = join(temp, "fixed.amy");
  writeFileSync(program, [
    "bank rom 64", "loop forever", "asm {", "jp FixedTail",
    "align 256", "FixedTail:", "db $73", "ret", "}", ""
  ].join("\n"));
  const manifest = join(temp, "project.amy.json");
  writeFileSync(manifest, JSON.stringify({
    version: 2,
    projectName: "Fixed bank report",
    target: { platform: "colecovision-megacart", romSizeKb: 64 },
    outputs: [{ name: "FIXED", type: "fixed-bank", sources: [{ path: "fixed.amy", kind: "amy" }] }]
  }));
  const cases = [
    ["single", program, ["--target", "colecovision-megacart"]],
    ["linked", manifest, []]
  ];
  for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    for (const [name, input, extra] of cases) {
      const report = join(temp, name + ".json");
      const output = join(temp, name + ".rom");
      const result = spawnSync(process.execPath, ["tools/amyc.mjs", input, "--opt", profile,
        "--rom", output, "--report-json", report, ...extra], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      const { fixedBank, romBytes } = JSON.parse(readFileSync(report, "utf8"));
      const bytes = readFileSync(output);
      assert.equal(romBytes, 65536);
      assert.equal(bytes.length, romBytes);
      assert.equal(fixedBank.startAddress, 0x8000);
      assert.equal(fixedBank.capacityBytes, 16384);
      assert.equal(fixedBank.usedBytes + fixedBank.freeBytes, 16384);
      assert.equal(fixedBank.endAddressExclusive, 0x8000 + fixedBank.usedBytes);
      const lastBank = bytes.subarray(3 * 16384);
      assert.ok(fixedBank.usedBytes > 256, "alignment must count toward fixed-bank occupancy");
      assert.equal(fixedBank.usedBytes, lastBank.findLastIndex(byte => byte !== 0xff) + 1,
        "image padding must not count toward fixed-bank occupancy in this fixture");
      assert.match(result.stdout, new RegExp("FIXED  " + fixedBank.usedBytes + "/16384 bytes occupied"));
      if (process.env.AMY_FIXED_BANK_BASELINE) {
        const prior = join(temp, name + "-baseline.rom");
        const baseline = spawnSync(process.execPath, ["tools/amyc.mjs", input, "--opt", profile,
          "--rom", prior, ...extra], { cwd: process.env.AMY_FIXED_BANK_BASELINE, encoding: "utf8" });
        assert.equal(baseline.status, 0, baseline.error?.message || baseline.stderr);
        assert.ok(bytes.equals(readFileSync(prior)), name + " " + profile + ": ROM changed");
      }
      console.log(name, profile, fixedBank.usedBytes, fixedBank.freeBytes);
    }
  }
  const plain = join(temp, "plain.alexis");
  const plainReport = join(temp, "plain.json");
  writeFileSync(plain, "loop forever\n");
  const plainResult = spawnSync(process.execPath, ["tools/amyc.mjs", plain, "--opt", "off",
    "--report-json", plainReport], { cwd: root, encoding: "utf8" });
  assert.equal(plainResult.status, 0, plainResult.error?.message || plainResult.stderr);
  assert.equal("fixedBank" in JSON.parse(readFileSync(plainReport, "utf8")), false);
  assert.doesNotMatch(plainResult.stdout, /^FIXED /m);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
