#!/usr/bin/env node
// Accuracy audit for what Studio tells people to type: every autocomplete entry
// and every `basic` code block of the language reference is given to the real
// compiler. Placeholder names are declared automatically, so what remains
// rejected is text the compiler does not accept as written.
//
//   node tools/audit-amy-snippets.mjs [--catalog] [--docs] [--json file]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AMY_AUTOCOMPLETE } from "../studio/core/editor/autocompleteCatalog.js";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";
import { resolveAmyBuildContext } from "../studio/core/projectTargets.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const wantCatalog = args.includes("--catalog") || !args.includes("--docs");
const wantDocs = args.includes("--docs") || !args.includes("--catalog");
const jsonAt = args.indexOf("--json");

const TOP_LEVEL = /^(?:const|u8|i8|u16|i16|u32|i32|bool|fixed|ufixed|fixed32|fp5|bcd|data|record|overlay|scene|sub|function|animation|timer|define|ifdef|ifndef|if\s+defined|project|cartridge|memory|bank\s+rom|tile\s+type|hitbox|asset|picture|include|state\s+machine|local|on\s+nmi|on\s+vblank\s+\w+\s+saving|controllers\s+(?:manual|automatic)|startup\s+(?:minimal|skip))\b/i;
const CLOSERS = [
  [/^if\b.*\bthen\s*$/i, "end if"], [/^for\b/i, "next"], [/^while\b/i, "wend"], [/^do\b/i, "loop"],
  [/^select\s+case\b/i, "end select"], [/^with\b/i, "end with"], [/^sub\b/i, "end sub"], [/^function\b/i, "end function"],
  [/^record\b/i, "end record"], [/^overlay\b/i, "end overlay"], [/^scene\b/i, "end scene"], [/^data\s+\w+\s+\w+(?:\s+layers\s+\d+|\s+size\s+[\d,]+.*)?\s*$/i, "end data"],
  [/^if\s+defined\b|^ifdef\b|^ifndef\b/i, "end defined"], [/^asm\s*\{\s*$/i, "}"], [/^state\s+machine\b/i, "end state machine"], [/^picture\b.*\{?\s*$/i, "end picture"]
];

// Tries to compile `lines` (one snippet or one documentation block). Names the
// compiler reports as unknown are declared and the compile is retried.
function tryCompile(lines) {
  const top = [];
  const body = [];
  let depth = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!depth && TOP_LEVEL.test(trimmed)) top.push(line); else body.push(line);
    if (/^(?:sub|function|record|overlay|scene|data\b.*(?<![\d$A-Fa-f"])$|state\s+machine)\b/i.test(trimmed) && !/=/.test(trimmed)) depth += 1;
    if (/^end\s+(?:sub|function|record|overlay|scene|data|state\s+machine)\b/i.test(trimmed)) depth = Math.max(0, depth - 1);
  }
  const usesStart = top.some((line) => /^\s*sub\s+start\b/i.test(line));
  const declared = new Map();
  let lastLog = "";
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const declarations = [...declared.values()];
    const source = [
      ...declarations, ...top,
      ...(usesStart ? [] : ["sub start:", ...body.map((line) => `  ${line}`), "  loop forever", "end sub"]),
      ""
    ].join("\n");
    let result;
    try {
      result = transpileAmyForTest(source, { buildContext: resolveAmyBuildContext({ sourceText: 'memory "colecovision-sgm"\n', target: { platform: "colecovision-cartridge" } }) });
    } catch (error) {
      return { ok: false, log: `compiler exception: ${error.message}` };
    }
    if (result.ok) return { ok: true, declared: [...declared.keys()] };
    lastLog = String(result.log || "").split("\n")[0];
    const unknown = /Unknown (?:name|variable|identifier|symbol|label|data block|sub|routine|array|record|animation|metasprite|object|hitbox|timer)\s*'?([A-Za-z_][A-Za-z0-9_]*)'?/i.exec(lastLog)
      || /'([A-Za-z_][A-Za-z0-9_]*)' is not (?:declared|defined)/i.exec(lastLog)
      || /Undeclared (?:name|variable)?\s*'?([A-Za-z_][A-Za-z0-9_]*)/i.exec(lastLog);
    if (!unknown || declared.has(unknown[1].toLowerCase() + ":3")) break;
    const name = unknown[1];
    const key = name.toLowerCase();
    // Escalate the guess for a name that keeps being rejected.
    const stage = declared.has(key) ? (declared.has(key + ":2") ? 3 : 2) : 1;
    const guess = stage === 1 ? `u8 ${name} = 0` : stage === 2 ? `data ${name} bytes 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16` : `sub ${name}:\n  return\nend sub`;
    for (const k of [key, key + ":2"]) if (declared.has(k)) declared.delete(k);
    declared.set(stage === 1 ? key : key + ":" + stage, guess);
    if (stage > 1) declared.set(key, guess), declared.delete(key + ":" + stage), declared.set(key + ":" + stage, "");
  }
  return { ok: false, log: lastLog };
}

function closeBlocks(lines) {
  const out = [...lines];
  const first = (lines[0] || "").trim();
  for (const [opener, closer] of CLOSERS) {
    if (opener.test(first) && !lines.some((line) => line.trim().toLowerCase().startsWith(closer.split(" ")[0]) && line.trim().toLowerCase() === closer)) {
      if (closer === "end data") out.push("  1,2,3,4");
      out.push(closer);
      break;
    }
  }
  return out;
}

const classify = (log) => /unknown statement/i.test(log) ? "unknown statement"
  : /reserved|collides with existing/i.test(log) ? "reserved name"
  : /removed|deprecated|no longer|use '.*' instead/i.test(log) ? "removed form"
  : /Unknown (?:name|variable|identifier|symbol|label)|not declared|Undeclared/i.test(log) ? "needs context"
  : "other";

const report = { catalog: null, docs: null };

if (wantCatalog) {
  const rows = [];
  for (const item of AMY_AUTOCOMPLETE) {
    const lines = closeBlocks(item.snippet.split("\n"));
    const result = tryCompile(lines);
    if (!result.ok) rows.push({ snippet: item.snippet, kind: classify(result.log), log: result.log.slice(0, 160) });
  }
  report.catalog = { total: AMY_AUTOCOMPLETE.length, rejected: rows };
}

if (wantDocs) {
  const markdown = fs.readFileSync(path.join(root, "docs/amy-language.md"), "utf8").replace(/\r\n/g, "\n").split("\n");
  const cut = markdown.findIndex((line) => /^## Removed Forms Reference/.test(line));
  const cutEnd = markdown.findIndex((line, index) => index > cut && /^## /.test(line));
  const rows = [];
  let blocks = 0;
  let statements = 0;
  for (let index = 0; index < markdown.length; index += 1) {
    if (!/^```basic\s*$/.test(markdown[index])) continue;
    const start = index + 1;
    let end = start;
    while (end < markdown.length && !/^```/.test(markdown[end])) end += 1;
    index = end;
    if (cut >= 0 && start > cut && start < cutEnd) continue; // examples of removed forms are meant to fail
    const lines = markdown.slice(start, end);
    blocks += 1;
    // First the block as a whole; when that fails, each line alone, to tell a
    // wrong line from a block that only lacks its surroundings.
    if (tryCompile(lines).ok) { statements += lines.filter((line) => line.trim() && !/^\s*'/.test(line)).length; continue; }
    for (let offset = 0; offset < lines.length; offset += 1) {
      const text = lines[offset].trim();
      if (!text || text.startsWith("'") || /^(?:end\b|next\b|wend\b|loop\b|else\b|elseif\b|case\b|\}|\.\.\.)/i.test(text)) continue;
      if (/^\s/.test(lines[offset]) && offset > 0) continue; // continuation or body of a block
      statements += 1;
      const result = tryCompile(closeBlocks([lines[offset].trim()]));
      if (!result.ok) {
        const kind = classify(result.log);
        if (kind === "unknown statement" || kind === "reserved name" || kind === "removed form") rows.push({ line: start + offset + 1, text, kind, log: result.log.slice(0, 160) });
      }
    }
  }
  report.docs = { blocks, statements, rejected: rows };
}

if (jsonAt >= 0) fs.writeFileSync(args[jsonAt + 1], JSON.stringify(report, null, 1));
for (const [label, section] of [["Autocomplete catalog", report.catalog], ["Language reference", report.docs]]) {
  if (!section) continue;
  const counts = {};
  for (const row of section.rejected) counts[row.kind] = (counts[row.kind] || 0) + 1;
  console.log(`${label}: ${section.total ?? section.statements} ${section.total ? "entries" : `statements in ${section.blocks} blocks`}, ${section.rejected.length} rejected (${Object.entries(counts).map(([kind, count]) => `${count} ${kind}`).join(", ") || "none"})`);
  for (const row of section.rejected) console.log(`  [${row.kind}] ${row.line ? `line ${row.line}: ` : ""}${(row.snippet || row.text).split("\n")[0].slice(0, 70)}\n      ${row.log}`);
}
