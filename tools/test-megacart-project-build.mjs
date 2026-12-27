#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assembleAmysCVAssembly } from "../studio/vendor/amyscvassembly/compilerCore.js";
import { buildMegaCartProject } from "../studio/core/megaCartProjectBuild.js";
import { buildMegaCartImportTrampolines } from "../studio/core/megaCartTrampolines.js";
import { GearcolecoTestCore } from "../studio/core/gearcolecoTestCore.js";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const examples = path.join(root, "studio", "examples-src");
const studioAppSource = fs.readFileSync(path.join(root, "studio", "app.js"), "utf8");
const studioIndexSource = fs.readFileSync(path.join(root, "studio", "index.html"), "utf8");
const bindStudioEventsSource = fs.readFileSync(path.join(root, "studio", "core", "bindStudioEvents.js"), "utf8");
const uiEventsSource = fs.readFileSync(path.join(root, "studio", "core", "uiEvents.js"), "utf8");
assert.match(studioAppSource, /transpileAmy:\s*\(\.\.\.args\)\s*=>\s*transpileAmy\(\.\.\.args\)/,
  "Studio runtime events must receive the bank-local Amy transpiler");
assert.match(studioIndexSource, /app\.js\?v=[A-Za-z0-9._-]+/,
  "Studio entry point must use a versioned app module so runtime binding changes invalidate the cache");
assert.match(bindStudioEventsSource, /transpileSource:\s*helpers\.transpileSource,\s*transpileAmy:\s*helpers\.transpileAmy,/,
  "Studio shell binding must forward the bank-local Amy transpiler");
assert.match(uiEventsSource, /downloadText,\s*transpileSource,\s*transpileAmy,\s*STUDIO_SOURCE_LANG/,
  "MegaCart compilation must destructure the injected Amy transpiler");
const fixedSource = fs.readFileSync(path.join(examples, "megacart-bank-demo-fixed.asm"), "utf8").replace(/\r\n/g, "\n");
const mdkrleSource = fs.readFileSync(path.join(root, "src", "compression", "mdkrle_vram.asm"), "utf8");
const vdpRwSource = fs.readFileSync(path.join(root, "src", "alexis_lib", "coleco_vdp_rw.asm"), "utf8");
const vdpGuardSource = fs.readFileSync(path.join(root, "src", "alexis_lib", "coleco_vdp_guard.asm"), "utf8");
const fixed = await assemble(fixedSource, "fixed.asm");
const files = [
  textFile("banks/bank1.asm", fs.readFileSync(path.join(examples, "megacart-bank-demo-bank1.asm"), "utf8")),
  textFile("banks/bank2.amy", "sub MarkBankCall:\n  asm {\n    ld a,$42\n    ld ($7002),a\n  }\nend sub\ndata Bank2Text bytes = 68,65,84,65,32,70,82,79,77,32,66,65,78,75,32,50\ndata Bank2Compressed bytes = 16,66,65,78,75,69,68,32,68,69,67,79,77,80,82,69,83,83,255")
];
const manifest = {
  target: { platform: "colecovision-megacart", romSizeKb: 128 },
  outputs: [
    { name: "FIXED", type: "fixed-bank", sources: [{ path: "main.amy", kind: "amy" }] },
    { name: "BANK1", type: "switchable-bank", bank: 1, sources: [{ path: "banks/bank1.asm", kind: "asm" }] },
    { name: "BANK2", type: "switchable-bank", bank: 2, exports: ["Bank2Text", "MarkBankCall", "Bank2Compressed"], sources: [{ path: "banks/bank2.amy", kind: "amy" }] }
  ]
};
await assert.rejects(
  buildMegaCartProject({
    project: { projectFiles: [{ path: "banks/bank1.asm", data: "not accepted" }] },
    manifest: {
      target: { platform: "colecovision-megacart", romSizeKb: 64 },
      outputs: [
        { name: "FIXED", type: "fixed-bank", sources: [] },
        { name: "BANK1", type: "switchable-bank", bank: 1, sources: [{ path: "banks/bank1.asm", kind: "asm" }] }
      ]
    },
    fixedBank: fixed,
    compileAsm: assemble
  }),
  /no embedded file content.*base64/i
);
const built = await buildMegaCartProject({
  project: { projectFiles: files },
  manifest,
  fixedBank: fixed,
  compileAsm: assemble,
  compileAmyBank: async (source) => {
    const transpiled = transpileAmyForTest(source, {
      buildContext: {
        platform: "colecovision-megacart-bank",
        memoryProfile: "colecovision_legacy_sdcc",
        capabilities: ["os7", "megacart", "bank-local"],
        bank: 2
      }
    });
    assert.equal(transpiled.ok, true, transpiled.log);
    return `org $C000\n${transpiled.asmBody}`;
  },
  compileFixed: async ({ linkMap }) => {
    const bank2Text = linkMap.exports.find((entry) => entry.name === "Bank2Text");
    const trampoline = buildMegaCartImportTrampolines({
      imports: [
        { bank: 2, name: "MarkBankCall", kind: "procedure", trampolineLabel: "AMY_MEGACART_CALL_BANK_2_MarkBankCall" },
        { bank: 2, name: "Bank2Text", kind: "data", operation: "copy-vram", trampolineLabel: "AMY_MEGACART_COPY_BANK_2_Bank2Text_TO_VRAM" },
        { bank: 2, name: "Bank2Text", kind: "data", operation: "copy-ram", trampolineLabel: "AMY_MEGACART_COPY_BANK_2_Bank2Text_TO_RAM" },
        { bank: 2, name: "Bank2Compressed", kind: "data", operation: "decompress-vram", codec: "mdkrle", trampolineLabel: "AMY_MEGACART_DECOMPRESS_MDKRLE_BANK_2_Bank2Compressed" }
      ],
      currentBankLabel: "AMY_MEGACART_CURRENT_BANK",
      linkMap
    });
    const source = fixedSource
      .replace("org $8000", "AMY_MEGACART_CURRENT_BANK equ $7003\nVDP_GUARD_PENDING equ $701E\nVDP_GUARD_ACTIVE equ $701F\norg $8000")
      .replace("Start:\n", "Start:\n    xor a\n    ld (VDP_GUARD_PENDING),a\n    ld (VDP_GUARD_ACTIVE),a\n")
      .replace("ld a,($FFC1)\n    ld hl,$C000", `ld a,($FFC1)\n    ld hl,$${bank2Text.address.toString(16).toUpperCase()}`)
      .replace("Forever:\n", "    ld a,1\n    ld (AMY_MEGACART_CURRENT_BANK),a\n    ld a,($FFC0)\n    call AMY_MEGACART_CALL_BANK_2_MarkBankCall\n    ld de,$1A00\n    call AMY_MEGACART_DECOMPRESS_MDKRLE_BANK_2_Bank2Compressed\n    ld de,$1A40\n    ld bc,16\n    call AMY_MEGACART_COPY_BANK_2_Bank2Text_TO_VRAM\n    ld de,$7004\n    ld bc,16\n    call AMY_MEGACART_COPY_BANK_2_Bank2Text_TO_RAM\nForever:\n");
    return assemble(`${source}\n${trampoline}\n${mdkrleSource}\nVDP_DATA_PORT equ $BE\nVDP_CTRL_PORT equ $BF\nNMI_FLAG equ $73C4\nVDP_STATUS equ $73C5\nAMY_BUFFER32 equ $7020\n${vdpGuardSource}\n${vdpRwSource}`, "fixed-linked.asm");
  }
});
assert.equal(built.image.length, 128 * 1024);
assert.equal(built.linkMap.sections.length, 3);
assert.deepEqual(built.linkMap.sections.map((section) => section.logicalBank), [0, 1, 2]);
assert.deepEqual(built.linkMap.sections.map((section) => section.fileOffset), [7 * 0x4000, 0, 0x4000]);
assert.deepEqual(built.linkMap.sections.slice(1).map((section) => section.logicalStart), [0xC000, 0xC000]);
assert.equal(built.linkMap.sections[1].symbols.some((symbol) => symbol.name === "Bank1Text"), true);
assert.equal(built.linkMap.sections[2].symbols.some((symbol) => symbol.name === "AMY_UDATA_Bank2Text"), true);
assert.deepEqual(built.linkMap.exports[0], {
  name: "Bank2Text",
  symbol: "AMY_UDATA_Bank2Text",
  address: built.linkMap.exports[0].address,
  bank: 2,
  qualifiedName: "bank:2:Bank2Text"
});
assert.equal(built.linkMap.exports[1].name, "MarkBankCall");
assert.equal(built.linkMap.exports[2].name, "Bank2Compressed");

assert.throws(() => buildMegaCartImportTrampolines({
  imports: [{ bank: 2, name: "MarkBankCall", kind: "data", operation: "decompress-vram", codec: "mdkrle", trampolineLabel: "BAD_DATA" }],
  currentBankLabel: "AMY_MEGACART_CURRENT_BANK",
  linkMap: built.linkMap
}), /must resolve to Amy data/i);
assert.throws(() => buildMegaCartImportTrampolines({
  imports: [{ bank: 2, name: "Bank2Compressed", kind: "procedure", trampolineLabel: "BAD_CALL" }],
  currentBankLabel: "AMY_MEGACART_CURRENT_BANK",
  linkMap: built.linkMap
}), /must resolve to an Amy sub procedure/i);

const firmware = process.env.AMY_COLECO_BIOS || path.join(root, "studio", "bios", "colecovision.rom");
const core = await GearcolecoTestCore.create({ seed: 0x4d43 });
try {
  core.loadBios(fs.readFileSync(firmware));
  core.loadRom(built.image);
  core.reset();
  const markBankCall = built.linkMap.exports.find((entry) => entry.name === "MarkBankCall");
  const bankTwoSymbols = built.linkMap.symbols
    .filter((entry) => entry.bank === markBankCall.bank && entry.address > markBankCall.address)
    .sort((left, right) => left.address - right.address);
  core.setExecuteBreakpoint(markBankCall.address);
  let stoppedAtBankCall = false;
  for (let frame = 0; frame < 30 && !stoppedAtBankCall; frame++) {
    const run = core.runFrame();
    stoppedAtBankCall = run.breakpointHit && run.pc === markBankCall.address && core.getRomBank() + 1 === markBankCall.bank;
  }
  assert.equal(stoppedAtBankCall, true, "bank 2 Amy procedure breakpoint must preserve bank identity");
  core.clearExecuteBreakpoint(markBankCall.address);
  const entrySp = core.getSp();
  const returnBytes = core.readRam(entrySp, 2);
  core.beginRoutineProfile({
    target: {
      bank: markBankCall.bank,
      start: markBankCall.address,
      end: bankTwoSymbols[0]?.address || markBankCall.address + 16
    },
    entrySp,
    returnAddress: returnBytes[0] | (returnBytes[1] << 8)
  });
  const profile = core.runRoutineProfileBatch(1000);
  assert.equal(profile.complete, true);
  assert.ok(profile.inRangeCycles > 0, "native profiler must attribute bank 2 procedure cycles to bank 2");
  for (let frame = 0; frame < 180; frame++) core.runFrame();
  assert.equal(String.fromCharCode(...core.readVram(0x1928, 16)), "DATA FROM BANK 1");
  assert.equal(String.fromCharCode(...core.readVram(0x1968, 16)), "DATA FROM BANK 2");
  assert.equal(core.readRam(0x7002, 1)[0], 0x42);
  assert.equal(String.fromCharCode(...core.readVram(0x1A00, 17)), "BANKED DECOMPRESS");
  assert.equal(String.fromCharCode(...core.readVram(0x1A40, 16)), "DATA FROM BANK 2");
  assert.equal(String.fromCharCode(...core.readRam(0x7004, 16)), "DATA FROM BANK 2");
  assert.equal(core.getRomBank(), 0);
} finally {
  core.destroy();
}
console.log("MegaCart project build: PASS (bank-qualified map/debugger/profiler, packaging, and GearColeco switching)");

async function assemble(source, filename) {
  const result = await assembleAmysCVAssembly({ [filename]: source }, filename, {
    outputFilename: filename.replace(/\.asm$/i, ".bin"), outputMode: "binary", optimize: false
  });
  if (!result.ok) throw new Error(result.log);
  return { bytes: result.binary || result.bytes, symbols: result.symbols, sourceDebugMap: result.sourceDebugMap };
}

function textFile(filePath, text) {
  return { path: filePath, kind: "asm-source", base64: Buffer.from(text, "utf8").toString("base64") };
}
