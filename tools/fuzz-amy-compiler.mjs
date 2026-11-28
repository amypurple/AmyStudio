#!/usr/bin/env node
// Differential fuzzer for the Amy compiler. It writes random programs made of
// arithmetic, comparisons, loops and array accesses, compiles each at every
// optimizer profile, runs the ROMs in the emulator, and compares all variables:
//
//   1. between optimizer profiles  (any difference is a compiler bug), and
//   2. with a reference interpreter that follows the language reference
//      (16-bit intermediates, truncation on store, division toward zero,
//      division by zero gives 0).
//
// A failing program is shrunk statement by statement to a small reproduction.
//
//   node tools/fuzz-amy-compiler.mjs [--programs 40] [--seed 1] [--signed] [--out dir]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : fallback; };
const PROGRAMS = Number(option("programs", 40));
const SEED = Number(option("seed", 1));
const OUT = option("out", "");
const ONLY_SIGNED = args.includes("--signed");
const ONLY_UNSIGNED = args.includes("--unsigned");
const PROFILES = ["off", "safe", "balanced", "aggressive", "experimental"];
const biosPath = process.env.AMY_COLECO_BIOS || path.join(root, "studio/bios/colecovision.rom");
if (!fs.existsSync(biosPath)) { console.error("No ColecoVision BIOS found. Set AMY_COLECO_BIOS to your own copy."); process.exit(2); }
const bios = fs.readFileSync(biosPath);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-fuzz-"));

// ---- Deterministic random numbers ----
function makeRandom(seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  const next = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state; };
  const int = (low, high) => low + (next() % (high - low + 1));
  return { int, pick: (list) => list[int(0, list.length - 1)], chance: (percent) => int(1, 100) <= percent };
}

// ---- Program model ----
const UNSIGNED_VARS = [["A", "u8"], ["B", "u8"], ["C", "u8"], ["D", "u8"], ["P", "u16"], ["Q", "u16"], ["R", "u16"]];
const SIGNED_VARS = [["E", "i8"], ["F", "i8"], ["G", "i8"], ["S", "i16"], ["T", "i16"], ["U", "i16"]];
const BITS = { u8: 8, i8: 8, u16: 16, i16: 16 };

function wrap(value, type) {
  const bits = BITS[type];
  let result = ((value % 2 ** bits) + 2 ** bits) % 2 ** bits;
  if (type[0] === "i" && result >= 2 ** (bits - 1)) result -= 2 ** bits;
  return result;
}
const wrap16 = (value, signed) => wrap(value, signed ? "i16" : "u16");

function generateProgram(random, signed) {
  const vars = signed ? SIGNED_VARS : UNSIGNED_VARS;
  const names = vars.map(([name]) => name);
  const literal = () => signed
    ? random.pick([random.int(-9, 9), random.int(-128, 127), random.int(-2000, 2000)])
    : random.pick([random.int(0, 9), random.int(0, 255), random.int(0, 65535), random.pick([1, 2, 4, 8, 16, 255, 256])]);
  const leaf = () => random.chance(60) ? { kind: "var", name: random.pick(names) } : { kind: "num", value: literal() };
  const expr = (depth) => {
    if (depth <= 0 || random.chance(25)) {
      if (!signed && random.chance(12)) return { kind: "index", index: indexExpr() };
      return leaf();
    }
    const ops = signed ? ["+", "-", "*", "+", "-", "/", "mod"] : ["+", "-", "*", "+", "-", "/", "mod", "&", "|", "<<", ">>"];
    const op = random.pick(ops);
    if (op === "<<" || op === ">>") return { kind: "bin", op, left: expr(depth - 1), right: { kind: "num", value: random.int(1, 3) } };
    if (signed && random.chance(8)) return { kind: "neg", value: expr(depth - 1) };
    return { kind: "bin", op, left: expr(depth - 1), right: expr(depth - 1) };
  };
  const indexExpr = () => random.chance(50) ? { kind: "num", value: random.int(0, 7) } : { kind: "bin", op: "&", left: { kind: "var", name: random.pick(["A", "B", "C", "D"]) }, right: { kind: "num", value: 7 } };
  const condition = () => ({ op: random.pick(["=", "<>", "<", "<=", ">", ">="]), left: leaf(), right: leaf() });
  const assign = () => {
    const target = random.pick(names);
    if (random.chance(25)) {
      const ops = signed ? ["+=", "-=", "*="] : ["+=", "-=", "*=", "&=", "|=", "<<=", ">>="];
      const op = random.pick(ops);
      return { kind: "compound", target, op, value: op.includes("<") || op.includes(">") ? { kind: "num", value: random.int(1, 3) } : expr(1) };
    }
    return { kind: "assign", target, value: expr(random.int(1, 3)) };
  };
  const statements = [];
  const count = random.int(8, 18);
  for (let index = 0; index < count; index += 1) {
    const roll = random.int(1, 100);
    if (roll <= 60) statements.push(assign());
    else if (roll <= 78) statements.push({ kind: "if", condition: condition(), then: [assign()], otherwise: random.chance(60) ? [assign()] : [] });
    else if (roll <= 90) {
      const low = random.int(0, 4);
      statements.push({ kind: "for", variable: "I", low, high: low + random.int(0, 6), body: [assign(), ...(random.chance(40) ? [assign()] : [])] });
    } else if (!signed) statements.push({ kind: "store", index: indexExpr(), value: expr(2) });
    else statements.push(assign());
  }
  const initial = {};
  for (const [name, type] of vars) initial[name] = wrap(signed ? random.int(-300, 300) : random.int(0, 70000), type);
  return { signed, vars, initial, statements };
}

// ---- Amy source ----
function renderExpr(node) {
  if (node.kind === "num") return node.value < 0 ? `(0 - ${-node.value})` : String(node.value);
  if (node.kind === "var") return node.name;
  if (node.kind === "index") return `Arr[${renderExpr(node.index)}]`;
  if (node.kind === "neg") return `(0 - ${renderExpr(node.value)})`;
  return `(${renderExpr(node.left)} ${node.op} ${renderExpr(node.right)})`;
}
function renderStatements(statements, indent, lines) {
  for (const statement of statements) {
    if (statement.kind === "assign") lines.push(`${indent}${statement.target} = ${renderExpr(statement.value)}`);
    else if (statement.kind === "compound") lines.push(`${indent}${statement.target} ${statement.op} ${renderExpr(statement.value)}`);
    else if (statement.kind === "store") lines.push(`${indent}Arr[${renderExpr(statement.index)}] = ${renderExpr(statement.value)}`);
    else if (statement.kind === "if") {
      lines.push(`${indent}if ${renderExpr(statement.condition.left)} ${statement.condition.op} ${renderExpr(statement.condition.right)} then`);
      renderStatements(statement.then, indent + "  ", lines);
      if (statement.otherwise.length) { lines.push(`${indent}else`); renderStatements(statement.otherwise, indent + "  ", lines); }
      lines.push(`${indent}end if`);
    } else if (statement.kind === "for") {
      lines.push(`${indent}for ${statement.variable} = ${statement.low} to ${statement.high}`);
      renderStatements(statement.body, indent + "  ", lines);
      lines.push(`${indent}next ${statement.variable}`);
    }
  }
}
function renderProgram(program) {
  const lines = ['project "Fuzz"'];
  for (const [name, type] of program.vars) {
    const value = program.initial[name];
    lines.push(value < 0 ? `${type} ${name} = 0` : `${type} ${name} = ${value}`);
  }
  if (!program.signed) lines.push("u8 Arr[8]");
  lines.push("u8 I = 0", "u8 Done = 0", "sub start:");
  for (const [name] of program.vars) if (program.initial[name] < 0) lines.push(`  ${name} = 0 - ${-program.initial[name]}`);
  if (!program.signed) for (let index = 0; index < 8; index += 1) lines.push(`  Arr[${index}] = ${(index * 37 + 11) & 255}`);
  renderStatements(program.statements, "  ", lines);
  lines.push("  Done = 1", "  loop forever", "end sub", "");
  return lines.join("\n");
}

// ---- Reference interpreter ----
function interpret(program) {
  const signed = program.signed;
  const types = Object.fromEntries(program.vars);
  types.I = "u8";
  const state = { ...program.initial, I: 0 };
  const array = Array.from({ length: 8 }, (_, index) => (index * 37 + 11) & 255);
  const evaluate = (node) => {
    if (node.kind === "num") return wrap16(node.value, signed);
    if (node.kind === "var") return state[node.name];
    if (node.kind === "index") return array[evaluate(node.index) & 7];
    if (node.kind === "neg") return wrap16(-evaluate(node.value), signed);
    const left = evaluate(node.left);
    const right = evaluate(node.right);
    switch (node.op) {
      case "+": return wrap16(left + right, signed);
      case "-": return wrap16(left - right, signed);
      case "*": return wrap16(left * right, signed);
      case "/": return right === 0 ? 0 : wrap16(Math.trunc(left / right), signed);
      case "mod": return right === 0 ? 0 : wrap16(left - Math.trunc(left / right) * right, signed);
      case "&": return left & right;
      case "|": return left | right;
      case "<<": return wrap16(left << right, signed);
      case ">>": return left >>> right;
      default: throw new Error(node.op);
    }
  };
  const compare = ({ op, left, right }) => {
    const a = evaluate(left); const b = evaluate(right);
    return { "=": a === b, "<>": a !== b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b }[op];
  };
  const run = (statements) => {
    for (const statement of statements) {
      if (statement.kind === "assign") state[statement.target] = wrap(evaluate(statement.value), types[statement.target]);
      else if (statement.kind === "compound") {
        const op = statement.op.slice(0, -1);
        state[statement.target] = wrap(evaluate({ kind: "bin", op, left: { kind: "var", name: statement.target }, right: statement.value }), types[statement.target]);
      } else if (statement.kind === "store") array[evaluate(statement.index) & 7] = evaluate(statement.value) & 255;
      else if (statement.kind === "if") run(compare(statement.condition) ? statement.then : statement.otherwise);
      else if (statement.kind === "for") {
        for (let value = statement.low; value <= statement.high; value += 1) { state.I = value; run(statement.body); }
      }
    }
  };
  run(program.statements);
  const result = {};
  for (const [name] of program.vars) result[name] = state[name];
  if (!signed) array.forEach((value, index) => { result[`Arr[${index}]`] = value; });
  return result;
}

// ---- Compile and run ----
function compile(sourcePath, profile) {
  return new Promise((resolve) => {
    const romPath = sourcePath.replace(/\.alexis$/, `.${profile}.rom`);
    const asmPath = romPath.replace(/rom$/, "asm");
    const child = spawn(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--asm", asmPath, "--opt", profile], { cwd: root });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("close", (status) => resolve({ status, output, romPath, asmPath }));
  });
}

async function execute(program, id) {
  const sourcePath = path.join(temp, `${id}.alexis`);
  fs.writeFileSync(sourcePath, renderProgram(program));
  const builds = await Promise.all(PROFILES.map((profile) => compile(sourcePath, profile)));
  const results = {};
  for (let index = 0; index < PROFILES.length; index += 1) {
    const build = builds[index];
    if (build.status !== 0) { results[PROFILES[index]] = { error: build.output.trim().split("\n").pop().slice(0, 200) }; continue; }
    const asm = fs.readFileSync(build.asmPath, "utf8");
    const addressOf = (name) => { const match = asm.match(new RegExp(`^AMY_UVAR_${name}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})`, "m")); return match ? Number.parseInt(match[1], 16) : null; };
    const core = await GearcolecoTestCore.create({ seed: 0x46555A });
    try {
      core.loadBios(bios);
      core.loadRom(fs.readFileSync(build.romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
      const done = addressOf("Done");
      let frames = 0;
      while (frames < 240 && core.readRam(done, 1)[0] !== 1) { core.runFrame(); frames += 1; }
      if (frames >= 240) { results[PROFILES[index]] = { error: "did not finish in 4 seconds" }; continue; }
      const values = {};
      for (const [name, type] of program.vars) {
        const bytes = core.readRam(addressOf(name), BITS[type] / 8);
        values[name] = wrap(bytes[0] | ((bytes[1] || 0) << 8), type);
      }
      if (!program.signed) { const bytes = core.readRam(addressOf("Arr"), 8); for (let slot = 0; slot < 8; slot += 1) values[`Arr[${slot}]`] = bytes[slot]; }
      results[PROFILES[index]] = { values };
    } finally {
      core.destroy();
    }
  }
  return results;
}

// kind: "compile" (a profile rejects it), "profiles" (profiles disagree),
// "reference" (all agree with each other but not with the reference), or null.
function judge(program, results) {
  const errors = PROFILES.filter((profile) => results[profile].error);
  if (errors.length === PROFILES.length) return { kind: "rejected", detail: results[PROFILES[0]].error };
  if (errors.length) return { kind: "compile", detail: errors.map((profile) => `${profile}: ${results[profile].error}`).join("; ") };
  const expected = interpret(program);
  const keys = Object.keys(expected);
  const base = results[PROFILES[0]].values;
  for (const profile of PROFILES.slice(1)) {
    const differing = keys.filter((key) => results[profile].values[key] !== base[key]);
    if (differing.length) return { kind: "profiles", detail: `${differing[0]}: ${PROFILES.map((name) => `${name}=${results[name].values[differing[0]]}`).join(" ")} (reference ${expected[differing[0]]})` };
  }
  const wrong = keys.filter((key) => base[key] !== expected[key]);
  if (wrong.length) return { kind: "reference", detail: `${wrong[0]}: every profile gives ${base[wrong[0]]}, the reference gives ${expected[wrong[0]]}` };
  return null;
}

// Removes statements while the same kind of failure remains.
async function shrink(program, verdict, id) {
  let current = program;
  let changed = true;
  let step = 0;
  while (changed && current.statements.length > 1) {
    changed = false;
    for (let index = current.statements.length - 1; index >= 0; index -= 1) {
      const candidate = { ...current, statements: current.statements.filter((_, at) => at !== index) };
      const outcome = judge(candidate, await execute(candidate, `${id}-s${step += 1}`));
      if (outcome && outcome.kind === verdict.kind) { current = candidate; verdict = outcome; changed = true; }
    }
  }
  // Then try replacing structured statements by their bodies.
  for (let index = 0; index < current.statements.length; index += 1) {
    const statement = current.statements[index];
    const inner = statement.kind === "if" ? [statement.then, statement.otherwise] : statement.kind === "for" ? [statement.body] : [];
    for (const body of inner) {
      if (!body.length) continue;
      const candidate = { ...current, statements: [...current.statements.slice(0, index), ...body, ...current.statements.slice(index + 1)] };
      const outcome = judge(candidate, await execute(candidate, `${id}-s${step += 1}`));
      if (outcome && outcome.kind === verdict.kind) { current = candidate; verdict = outcome; break; }
    }
  }
  return { program: current, verdict };
}

const random = makeRandom(SEED);
const tally = { ok: 0, rejected: 0, compile: 0, profiles: 0, reference: 0 };
const findings = [];
for (let number = 0; number < PROGRAMS; number += 1) {
  const signed = ONLY_SIGNED ? true : ONLY_UNSIGNED ? false : number % 3 === 2;
  const program = generateProgram(random, signed);
  const id = `p${number}`;
  const verdict = judge(program, await execute(program, id));
  if (!verdict) { tally.ok += 1; continue; }
  tally[verdict.kind] += 1;
  // Keep one shrunk example per distinct kind of message, to stay fast.
  const signature = `${verdict.kind}:${verdict.detail.replace(/[-\d]+/g, "#").slice(0, 60)}`;
  if (findings.some((finding) => finding.signature === signature) || findings.length >= 12) continue;
  const small = verdict.kind === "rejected" ? { program, verdict } : await shrink(program, verdict, id);
  findings.push({ signature, number, signed, kind: small.verdict.kind, detail: small.verdict.detail, source: renderProgram(small.program) });
}

console.log(`seed ${SEED}: ${PROGRAMS} programs. ${tally.ok} agree everywhere, ${tally.profiles} differ between optimizer profiles, ${tally.reference} differ from the reference, ${tally.compile} rejected by some profiles only, ${tally.rejected} rejected by all.`);
for (const finding of findings) {
  console.log(`\n--- program ${finding.number} (${finding.signed ? "signed" : "unsigned"}): ${finding.kind} ---\n${finding.detail}\n${finding.source}`);
}
if (OUT) {
  fs.mkdirSync(OUT, { recursive: true });
  findings.forEach((finding, index) => fs.writeFileSync(path.join(OUT, `fuzz-seed${SEED}-${index}-${finding.kind}.alexis`), `' ${finding.kind}: ${finding.detail}\n${finding.source}`));
}
fs.rmSync(temp, { recursive: true, force: true });
process.exit(tally.profiles || tally.compile ? 1 : 0);
