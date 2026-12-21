import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compressBytes, decompressBytes, getCompressionCatalog } from "../studio/core/compression.js";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { fitGroupAMYZ } from "../studio/vendor/retrocompress-lite/js/codecs/amyz.js";
import { warriorPictureProjectFiles } from "../studio/examples-picture-assets.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const checkout = process.argv[2] ? path.resolve(process.argv[2]) : root;
const output = path.join(root, "build", "warrior-rom-codecs", checkout === root ? "experimental" : "clean");
const tables = ["pattern", "color"];
const reference = {};
for (const table of tables) {
  const asset = warriorPictureProjectFiles.find(entry => entry.path === `warrior.${table}.zx0`);
  const packed = Buffer.from(asset.base64, "base64");
  reference[table] = Buffer.from(await decompressBytes("zx0", packed));
  assert.equal(reference[table].length, 6144);
}
const bios = fs.readFileSync(path.join(root, "studio", "bios", "colecovision.rom"));
const catalog = getCompressionCatalog();
const codecs = ["zx0", ...catalog.map(entry => entry.codecId).filter(id => id !== "zx0"), "amyzshared", "upkr-direct"];
const results = [];
let referenceFrame;

for (const codec of codecs) {
  const folder = path.join(output, codec);
  fs.mkdirSync(folder, { recursive: true });
  const source = path.join(folder, "warrior.alexis");
  const rom = path.join(folder, "warrior.rom");
  const streamCodec = codec === "upkr-direct" ? "upkr" : codec;
  const asset = table => `warrior.${table}.${streamCodec}`;
  const row = { codec, payloadBytes: 0 };
  try {
    let program = [
      "picture WarriorPicture:",
      ...tables.map(table => `  ${table} from "@project/${asset(table)}" codec ${codec === "bitbuster12" ? "bitbuster" : codec}`),
      "end picture",
      "",
      "show picture WarriorPicture",
      ""
    ].join("\n");
    if (codec === "amyzshared") {
      const packed = fitGroupAMYZ(tables.map(table => reference[table]));
      row.payloadBytes = packed.table.length + packed.streams.reduce((total, stream) => total + stream.length, 0);
      program = directProgram("amyzshared", packed.streams, packed.table);
    } else {
      const streams = [];
      for (const table of tables) {
        const packed = await compressBytes(streamCodec, reference[table]);
        assert.deepEqual(Buffer.from(await decompressBytes(streamCodec, packed)), reference[table]);
        fs.writeFileSync(path.join(folder, asset(table)), packed);
        streams.push(packed);
        row.payloadBytes += packed.length;
      }
      if (codec === "upkr-direct") program = directProgram("upkr", streams);
    }
    fs.writeFileSync(source, program);
    fs.rmSync(rom, { force: true });
    const compile = spawnSync(process.execPath, [
      path.join(checkout, "tools", "amyc.mjs"), source, "--project-dir", folder, "--opt", "balanced", "--rom", rom
    ], { cwd: checkout, encoding: "utf8", timeout: 60000 });
    assert.equal(compile.status, 0, (compile.error?.message || compile.stderr || compile.stdout).trim().slice(-1500));
    const romBytes = fs.readFileSync(rom);
    row.romBytes = romBytes.length;
    const core = await GearcolecoTestCore.create({ seed: 0xA5A55A5A });
    try {
      core.loadBios(bios);
      core.loadRom(romBytes, { region: GEARCOLECO_TEST_REGION.NTSC });
      for (let frame = 0; frame < 720; frame += 1) core.runFrame();
      assert.ok(Buffer.from(core.readVram(0, 6144)).equals(reference.pattern), "Pattern VRAM mismatch");
      assert.ok(Buffer.from(core.readVram(0x2000, 6144)).equals(reference.color), "Color VRAM mismatch");
      const { pixels } = core.getFramebuffer();
      assert.ok(pixels.some(pixel => pixel !== pixels[0]), "Blank framebuffer");
      row.frameSha256 = createHash("sha256").update(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)).digest("hex");
      if (codec === "zx0") referenceFrame = row.frameSha256;
      assert.equal(row.frameSha256, referenceFrame, "Framebuffer differs from ZX0 reference");
    } finally {
      core.destroy();
    }
    row.verified = true;
  } catch (error) {
    row.verified = false;
    row.error = error.message;
  }
  results.push(row);
  console.log(codec, row.verified ? `${row.romBytes} ROM bytes, verified` : row.error);
}

const ranked = results.filter(row => row.verified).sort((a, b) => a.romBytes - b.romBytes);
fs.writeFileSync(path.join(output, "results.json"), JSON.stringify({ ranked, failed: results.filter(row => !row.verified) }, null, 2) + "\n");
assert.ok(ranked.length, "No verified ROMs");
console.log(`Smallest verified ROM: ${ranked[0].codec}, ${ranked[0].romBytes} bytes. Results: ${output}`);

function directProgram(codec, streams, widths) {
  const data = widths ? [amyData("Widths", widths)] : [];
  return [
    ...data,
    ...tables.map((table, index) => amyData(`Packed_${table}`, streams[index])),
    "mode 2 screen",
    "screen off",
    "fill vram.name with sequence $00..$ff repeat 3",
    ...tables.map(table => `decompress ${codec} Packed_${table}${widths ? " with table Widths" : ""} to vram.${table}`),
    "screen on",
    "loop forever",
    ""
  ].join("\n");
}

function amyData(name, bytes) {
  const lines = [`data ${name} bytes`];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const literals = Array.from(bytes.subarray(offset, offset + 16), value => `$${value.toString(16).padStart(2, "0")}`);
    lines.push(`  ${literals.join(",")}`);
  }
  return [...lines, "end data"].join("\n");
}
