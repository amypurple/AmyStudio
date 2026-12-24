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
  const handManaged = join(temp, "hand-managed.amy");
  writeFileSync(handManaged, [
    "loop forever", "asm {", "jp FixedTail", "org $8105", "align 256",
    "FixedTail:", "ret", "db $FF,$FF", "org $C000", "ret", "}", ""
  ].join("\n"));
  const compileFlat = (input, profile, output, report, extra) =>
    spawnSync(process.execPath, ["tools/amyc.mjs", input, "--opt", profile,
      "--rom", output, "--report-json", report, ...extra], { cwd: root, encoding: "utf8" });
  for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    const flatRom = join(temp, "flat.rom");
    const flatReport = join(temp, "flat.json");
    const reported = compileFlat(handManaged, profile, flatRom, flatReport, ["--fixed-window-report"]);
    assert.equal(reported.status, 0, reported.error?.message || reported.stderr);
    assert.match(reported.stdout, /FIXED  515\/16384 bytes occupied, 15869 free, end \$8203/);
    const measurement = JSON.parse(readFileSync(flatReport, "utf8")).fixedBank;
    assert.deepEqual(measurement, {
      startAddress: 0x8000, endAddressExclusive: 0x8203, usedBytes: 515, freeBytes: 15869, capacityBytes: 16384
    });
    const flatBytes = readFileSync(flatRom);
    assert.deepEqual([...flatBytes.subarray(0x200, 0x203)], [0xc9, 0xff, 0xff]);
    assert.ok(flatBytes.length > 0x4000);
    const plain = compileFlat(handManaged, profile, flatRom, flatReport, []);
    assert.equal(plain.status, 0, plain.error?.message || plain.stderr);
    assert.doesNotMatch(plain.stdout, /^FIXED  /m);
    assert.equal(JSON.parse(readFileSync(flatReport, "utf8")).fixedBank, undefined);
    assert.deepEqual(readFileSync(flatRom), flatBytes, `${profile}: enabling the report changed the ROM`);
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
  const trailingAlignment = join(temp, "trailing-alignment.amy");
  writeFileSync(trailingAlignment, [
    "loop forever", "asm {", "org $82F0", "align 256", "org $C000", "ret", "}", ""
  ].join("\n"));
  const aligned = compileFlat(trailingAlignment, "off", join(temp, "aligned.rom"), join(temp, "aligned.json"), ["--fixed-window-report"]);
  assert.equal(aligned.status, 0, aligned.error?.message || aligned.stderr);
  assert.match(aligned.stdout, /FIXED  768\/16384 bytes occupied, 15616 free, end \$8300/);
  const saturated = join(temp, "saturated.amy");
  writeFileSync(saturated, "loop forever\nasm {\norg $BFFE\nret\ndb $FF,$FF,$FF\n}\n");
  const boundary = compileFlat(saturated, "off", join(temp, "saturated.rom"), join(temp, "saturated.json"), ["--fixed-window-report"]);
  assert.equal(boundary.status, 0, boundary.error?.message || boundary.stderr);
  assert.match(boundary.stdout, /FIXED  16384\/16384 bytes occupied, 0 free, end \$C000/);
  const unsupported = compileFlat(manifest, "off", join(temp, "unused.rom"), join(temp, "unused.json"), ["--fixed-window-report"]);
  assert.equal(unsupported.status, 2, unsupported.error?.message || unsupported.stderr);
  assert.match(unsupported.stderr, /requires a flat ColecoVision cartridge build/);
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
