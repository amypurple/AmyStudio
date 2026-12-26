#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { buildMegaCartProject } from "../studio/core/megaCartProjectBuild.js";

const root = resolve(import.meta.dirname, "..");
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio", "bios", "colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP MegaCart project CLI runtime: set AMY_COLECO_BIOS or COLECO_BIOS to a ColecoVision OS7 dump.");
  process.exit(0);
}
const temp = mkdtempSync(join(tmpdir(), "amy-megacart-project-cli-"));
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];

try {
  writeFileSync(join(temp, "main.amy"), [
    'project "MegaCart CLI project runtime"',
    'memory "colecovision-megacart"',
    "bank rom 64",
    "u8 Prefix at $72FF",
    "u8 PageBuffer[16] align 256",
    "u8 SharedByte at $7251",
    "data SharedTable in fixed bytes align 256",
    "$31, $4D",
    "end data",
    "call bank 1, MarkBankOne",
    "call bank 2, MarkBankTwo",
    "loop forever",
    "sub MarkFixed:",
    "  poke($7252, $5C)",
    "end sub",
    ""
  ].join("\n"));
  writeFileSync(join(temp, "bank1.asm"), [
    "org $C000",
    "import fixed SharedByte, SharedTable, MarkFixed",
    "export MarkBankOne",
    "AMY_UPROC_MarkBankOne:",
    "  ld a,(SharedTable)",
    "  ld (SharedByte),a",
    "  call MarkFixed",
    "  ret",
    ""
  ].join("\n"));
  const assetBytes = Buffer.from([0x41, 0x53, 0x53, 0x45, 0x54, 0x2D, 0x42, 0x41, 0x4E, 0x4B, 0x2D, 0x33]);
  writeFileSync(join(temp, "bank3.bin"), assetBytes);
  writeFileSync(join(temp, "bank2.amy"), [
    "import fixed PageBuffer, SharedTable",
    "sub MarkBankTwo:",
    "  asm {",
    "    ld a,(SharedTable+1)",
    "    ld (PageBuffer),a",
    "    ld ($7250),a",
    "  }",
    "  return",
    "end sub",
    "data BankTable bytes align 256",
    "$A7",
    "end data",
    ""
  ].join("\n"));
  writeFileSync(join(temp, "project.amy.json"), JSON.stringify({
    version: 2,
    projectName: "MegaCart CLI project runtime",
    target: { platform: "colecovision-megacart", romSizeKb: 64 },
    outputs: [
      { name: "FIXED", type: "fixed-bank", sources: [{ path: "main.amy", kind: "amy" }] },
      { name: "BANK1", type: "switchable-bank", bank: 1, sources: [{ path: "bank1.asm", kind: "asm" }] },
      { name: "BANK2", type: "switchable-bank", bank: 2, exports: ["MarkBankTwo"], sources: [{ path: "bank2.amy", kind: "amy" }] },
      { name: "BANK3", type: "switchable-bank", bank: 3, sources: [{ path: "bank3.bin", kind: "asset" }] }
    ]
  }, null, 2));

  const bios = readFileSync(biosPath);
  const bankedSource = join(temp, "banked.amy");
  const bankedProgram = [
    "bank rom 64", "on vblank Handler", "nmi on", "bank select 2", "MarkOne", "MarkTwo", "poke($7284, 53)", "loop forever",
    "sub Handler:", "  poke($7285, 54)", "end sub",
    "sub MarkOne in bank 1:", "  poke($7280, 49)", "  Helper", "  poke($7282, 51)", "end sub",
    "sub Helper in bank 1:", "  u8 Marker = peek($7280)", "  inc Marker", "  poke($7281, Marker)", "end sub",
    "sub MarkTwo in bank 2:", "  poke($7283, 52)", "end sub"
  ].join("\n");
  writeFileSync(bankedSource, bankedProgram);
  for (const profile of profiles) {
    const romPath = join(temp, `project-${profile}.rom`);
    const args = [
      join(root, "tools", "amyc.mjs"), join(temp, "project.amy.json"),
      "--output", romPath, "--opt", profile
    ];
    if (profile === "balanced") args.push("--asm", join(temp, "fixed.asm"), "--optimized-asm", join(temp, "fixed.opt.asm"), "--symbols", join(temp, "project.sym"));
    const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    assert.equal(result.status, 0, `${profile}: ${result.error?.stack || result.error || ""}${result.stdout || ""}${result.stderr || ""}`);
    const rom = readFileSync(romPath);
    assert.equal(rom.length, 64 * 1024, `${profile}: project ROM size`);
    assert.deepEqual(rom.subarray(2 * 16 * 1024, 2 * 16 * 1024 + assetBytes.length), assetBytes, `${profile}: bank 3 asset bytes`);
    if (profile === "balanced") {
      assert.equal(existsSync(join(temp, "fixed.asm")), true, "linked fixed-bank ASM was not written");
      assert.equal(existsSync(join(temp, "fixed.opt.asm")), true, "optimized fixed-bank ASM was not written");
      const symbols = readFileSync(join(temp, "project.sym"), "utf8");
      assert.match(symbols, /00:[89AB][0-9A-F]00 AMY_UDATA_SharedTable/i, "fixed table is not page-aligned");
      assert.match(symbols, /01:C000 AMY_UPROC_MarkBankOne/i, "bank-qualified ASM symbol missing");
      assert.match(symbols, /02:C000 AMY_UPROC_MarkBankTwo/i, "bank-qualified Amy symbol missing");
      assert.match(symbols, /02:C100 AMY_UDATA_BankTable/i, "switchable table is not page-aligned");
      assert.equal(rom[16 * 1024 + 0x100], 0xA7, "aligned table bytes are misplaced");
    }
    const core = await GearcolecoTestCore.create({ seed: 0x4D435052 });
    try {
      core.loadBios(bios);
      core.loadRom(rom, { region: GEARCOLECO_TEST_REGION.NTSC });
      assert.equal(core.isMegaCart(), true, `${profile}: emulator did not detect MegaCart`);
      for (let frame = 0; frame < 8; frame += 1) core.runFrame();
      assert.equal(core.readRam(0x7251, 1)[0], 0x31, `${profile}: fixed bank did not call bank 1 ASM procedure`);
      assert.equal(core.readRam(0x7250, 1)[0], 0x4D, `${profile}: fixed bank did not call bank 2 Amy procedure`);
      assert.equal(core.readRam(0x7300, 1)[0], 0x4D, `${profile}: bank 2 did not write the page-aligned buffer`);
      assert.equal(core.readRam(0x7252, 1)[0], 0x5C, `${profile}: bank 1 did not call the fixed-bank procedure`);
      assert.equal(core.getRomBank(), 0, `${profile}: trampoline did not restore the original bank`);
    } finally {
      core.destroy();
    }
    const bankedRomPath = join(temp, `single-${profile}.rom`);
    const bankedSymbols = join(temp, `single-${profile}.sym`);
    const banked = spawnSync(process.execPath, [
      join(root, "tools", "amyc.mjs"), bankedSource, "--output", bankedRomPath, "--symbols", bankedSymbols, "--opt", profile
    ], { cwd: root, encoding: "utf8" });
    assert.equal(banked.status, 0, banked.error?.message || banked.stderr);
    const symbols = readFileSync(bankedSymbols, "utf8");
    assert.match(symbols, /^01:[0-9a-f]{4} AMY_UPROC_MarkOne$/im);
    assert.match(symbols, /^02:[0-9a-f]{4} AMY_UPROC_MarkTwo$/im);
    const bankedCore = await GearcolecoTestCore.create({ seed: 0x4D435052 });
    try {
      bankedCore.loadBios(bios);
      bankedCore.loadRom(readFileSync(bankedRomPath), { region: GEARCOLECO_TEST_REGION.NTSC });
      assert.equal(bankedCore.isMegaCart(), true);
      for (let frame = 0; frame < 8; frame += 1) bankedCore.runFrame();
      assert.deepEqual([...bankedCore.readRam(0x7280, 6)], [49, 50, 51, 52, 53, 54], profile);
      assert.equal(bankedCore.getRomBank(), 1, `${profile}: current bank was not restored`);
    } finally {
      bankedCore.destroy();
    }
  }
  writeFileSync(bankedSource, bankedProgram.replace("  poke($7285, 54)", "  MarkOne"));
  const unsafeNmi = spawnSync(process.execPath, [join(root, "tools", "amyc.mjs"), bankedSource], { cwd: root, encoding: "utf8" });
  assert.equal(unsafeNmi.status, 1, unsafeNmi.error?.message || unsafeNmi.stderr);
  assert.match(unsafeNmi.stderr, /MegaCart bank switches cannot run from the NMI/);
  writeFileSync(bankedSource, bankedProgram.replace(/^bank rom 64\n/, ""));
  const explicitTarget = spawnSync(process.execPath, [join(root, "tools", "amyc.mjs"), bankedSource,
    "--target", "colecovision-megacart", "--fixed-rom-data"], { cwd: root, encoding: "utf8" });
  assert.equal(explicitTarget.status, 0, explicitTarget.error?.message || explicitTarget.stderr);
  assert.match(explicitTarget.stdout, /ROM  131072 bytes/);
  for (const [source, diagnostic] of [
    [bankedProgram.replace("MarkOne in bank 1", "MarkOne in bank 4"), /Bank must be from 1 through 3/],
    [bankedProgram.replace("MarkOne in bank 1", "MarkOne(u8 Value) in bank 1"), /parameterless banked sub/],
    [bankedProgram.replace("  Helper", "  bank select 2"), /cannot change banks/]
  ]) {
    writeFileSync(bankedSource, source);
    const invalid = spawnSync(process.execPath, [join(root, "tools", "amyc.mjs"), bankedSource], { cwd: root, encoding: "utf8" });
    assert.equal(invalid.status, 1, invalid.error?.message || invalid.stderr);
    assert.match(invalid.stderr, diagnostic);
  }
  console.log("MegaCart single-source banked sub runtime: PASS (5 profiles)");
  const mainPath = join(temp, "main.amy");
  const mainSource = readFileSync(mainPath, "utf8");
  for (const [source, expected] of [
    [mainSource.replace("align 256", "align 3"), /invalid RAM align/i],
    [mainSource.replace("at $7251", "at $7300"), /overlaps 'PageBuffer'/i],
    [mainSource.replace("at $7251", "at $7400"), /out of user RAM/i],
    [mainSource.replace("bytes align 256", "bytes align 3"), /ROM alignment.*power of two/i],
    [mainSource.replaceAll("SharedTable", "RenamedTable"), /fixed import 'SharedTable' is undefined/i]
  ]) {
    writeFileSync(mainPath, source);
    const build = spawnSync(process.execPath, [join(root, "tools", "amyc.mjs"),
      join(temp, "project.amy.json"), "--opt", "off"], { cwd: root, encoding: "utf8" });
    assert.notEqual(build.status, 0, `invalid placement or import passed: ${expected}`);
    assert.match(build.stdout + build.stderr, expected);
  }
  const bankSource = "import fixed State\norg $C000\nret\n";
  const incrementalCache = new Map();
  let address = 0x7251;
  let bankAssembly;
  const incrementalOptions = {
    project: { projectFiles: [{ path: "bank.asm", base64: Buffer.from(bankSource).toString("base64") }] },
    manifest: {
      target: { platform: "colecovision-megacart", romSizeKb: 64 },
      outputs: [
        { name: "FIXED", type: "fixed-bank" },
        { name: "BANK1", type: "switchable-bank", bank: 1, sources: ["bank.asm"] }
      ]
    },
    compileFixed: () => ({ bytes: Uint8Array.of(0x55, 0xAA), symbols: { AMY_UVAR_State: address } }),
    compileAsm: (source) => {
      bankAssembly = source;
      return Uint8Array.of(0xC9);
    },
    incrementalCache
  };
  assert.deepEqual((await buildMegaCartProject(incrementalOptions)).incremental.rebuiltOutputs, ["FIXED", "BANK1"]);
  assert.match(bankAssembly, /State equ \$7251/i);
  assert.deepEqual((await buildMegaCartProject(incrementalOptions)).incremental.reusedOutputs, ["BANK1"]);
  address += 1;
  assert.deepEqual((await buildMegaCartProject(incrementalOptions)).incremental.rebuiltOutputs, ["FIXED", "BANK1"]);
  assert.match(bankAssembly, /State equ \$7252/i);
  console.log("MegaCart multifile CLI project runtime: PASS (Amy + ASM + asset banks, 5 profiles, placement and link diagnostics)");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
