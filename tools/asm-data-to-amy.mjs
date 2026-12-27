#!/usr/bin/env node
// Rewrites data-only `asm { }` blocks (labels, db, dw, comments) of an Amy
// source as Amy `data` blocks, so a beginner example carries no assembly.
//
//   node tools/asm-data-to-amy.mjs game.alexis            print the converted source
//   node tools/asm-data-to-amy.mjs game.alexis --write    rewrite the file, only if
//                                                         the ROM stays byte-identical
//   node tools/asm-data-to-amy.mjs game.alexis --check    say whether it would
//
//   Label:                      data Label words
//       dw Sound1,$702B   ->      @Sound1, $702B
//   Sound1:                     end data
//       db $40,$FE,$00          data Sound1 bytes
//                                 $40,$FE,$00
//                               end data
//
// A block is left alone when it holds anything else (instructions, strings,
// expressions, a label that mixes db and dw, data before the first label).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const NUMBER = /^(?:\$[0-9A-Fa-f]+|[0-9]+)$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function convertBlock(lines) {
  const out = [];
  let current = null;
  const close = () => {
    if (!current) return true;
    if (!current.kind) return false; // a label with no data: keep the ASM
    out.push(`data ${current.name} ${current.kind}`, ...current.rows.map((row) => `  ${row}`), "end data", "");
    current = null;
    return true;
  };
  for (const raw of lines) {
    const comment = raw.indexOf(";");
    const code = (comment >= 0 ? raw.slice(0, comment) : raw).trim();
    const note = comment >= 0 ? raw.slice(comment + 1).trim() : "";
    if (!code) {
      if (note && !current) out.push(`' ${note}`);
      continue;
    }
    const label = code.match(/^([A-Za-z_][A-Za-z0-9_]*):$/);
    if (label) {
      if (!close()) return null;
      current = { name: label[1], kind: null, rows: [] };
      continue;
    }
    const data = code.match(/^\.?(db|dw|defb|defw)\s+(.+)$/i);
    if (!data || !current) return null;
    const kind = /^(?:db|defb)$/i.test(data[1]) ? "bytes" : "words";
    if (current.kind && current.kind !== kind) return null;
    current.kind = kind;
    const items = data[2].split(",").map((item) => item.trim());
    const converted = [];
    for (const item of items) {
      if (NUMBER.test(item)) converted.push(item);
      else if (kind === "words" && NAME.test(item)) converted.push(`@${item}`);
      else return null;
    }
    current.rows.push(converted.join(kind === "words" ? ", " : ","));
  }
  if (!close()) return null;
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

export function convertAsmDataBlocks(sourceText) {
  const lines = String(sourceText).split(/\r?\n/);
  const out = [];
  let converted = 0;
  let kept = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\s*asm\s*\{\s*$/.test(lines[index])) { out.push(lines[index]); continue; }
    let end = index + 1;
    while (end < lines.length && !/^\s*\}\s*$/.test(lines[end])) end += 1;
    const block = end < lines.length ? convertBlock(lines.slice(index + 1, end)) : null;
    if (block && block.length) {
      out.push(...block);
      converted += 1;
    } else {
      out.push(...lines.slice(index, Math.min(end + 1, lines.length)));
      kept += 1;
    }
    index = end;
  }
  return { source: out.join("\n"), converted, kept };
}

function buildRom(root, sourceText, extraArgs) {
  const temp = mkdtempSync(join(tmpdir(), "amy-asm-data-"));
  try {
    const file = join(temp, "source.alexis");
    const rom = join(temp, "source.rom");
    writeFileSync(file, sourceText);
    const built = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), file, "--output", rom, "--no-hints", "--no-notes", ...extraArgs], { encoding: "utf8" });
    return built.status === 0 ? readFileSync(rom) : null;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function sameRom(root, before, after, extraArgs = []) {
  const first = buildRom(root, before, extraArgs);
  const second = buildRom(root, after, extraArgs);
  return !!first && !!second && Buffer.compare(first, second) === 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    console.error("usage: node tools/asm-data-to-amy.mjs <file.alexis> [--write | --check]");
    process.exit(2);
  }
  const root = resolve(import.meta.dirname, "..");
  const before = readFileSync(file, "utf8");
  const result = convertAsmDataBlocks(before);
  if (!result.converted) {
    console.error(`${file}: no data-only asm { } block to convert (${result.kept} block(s) left as they are)`);
    process.exit(args.includes("--write") || args.includes("--check") ? 1 : 0);
  }
  if (args.includes("--write") || args.includes("--check")) {
    const identical = sameRom(root, before, result.source);
    console.log(`${file}: ${result.converted} block(s) converted, ${result.kept} kept; ROM ${identical ? "byte-identical" : "DIFFERENT (or the build failed)"}`);
    if (!identical) process.exit(1);
    if (args.includes("--write")) writeFileSync(file, result.source);
  } else {
    process.stdout.write(result.source);
  }
}
