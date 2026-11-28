// Z80 assembler accuracy: every documented instruction is generated from the
// processor's own decoding rules (the x/y/z/p/q bit fields of an opcode), then
// assembled with the Studio assembler and compared byte for byte. The expected
// bytes come from the opcode number itself, not from a hand-written table.
//
//   node tools/test-z80-opcode-matrix.mjs [--list]   print every failure
import assert from "node:assert/strict";
import { assembleAmysCVAssembly } from "../studio/vendor/amyscvassembly/compilerCore.js";

const R = ["b", "c", "d", "e", "h", "l", "(hl)", "a"];
const RP = ["bc", "de", "hl", "sp"];
const RP2 = ["bc", "de", "hl", "af"];
const CC = ["nz", "z", "nc", "c", "po", "pe", "p", "m"];
const ALU = ["add a,", "adc a,", "sub ", "sbc a,", "and ", "xor ", "or ", "cp "];
const ROT = ["rlc", "rrc", "rl", "rr", "sla", "sra", null, "srl"]; // slot 6 (sll) is undocumented
const BLOCK = [["ldi", "cpi", "ini", "outi"], ["ldd", "cpd", "ind", "outd"], ["ldir", "cpir", "inir", "otir"], ["lddr", "cpdr", "indr", "otdr"]];
const N = 0x5A;
const NN = 0x1234;
const ORG = 0x8000;
const TARGET = 0x8010; // jr and djnz jump here

const cases = [];
const add = (text, bytes) => cases.push({ text, bytes });
const nn = [NN & 255, NN >> 8];
const rel = (length) => [(TARGET - (ORG + length)) & 255];

for (let opcode = 0; opcode < 256; opcode += 1) {
  const x = opcode >> 6; const y = (opcode >> 3) & 7; const z = opcode & 7; const p = y >> 1; const q = y & 1;
  if (x === 0) {
    if (z === 0) {
      if (y === 0) add("nop", [opcode]);
      else if (y === 1) add("ex af,af'", [opcode]);
      else if (y === 2) add("djnz TARGET", [opcode, ...rel(2)]);
      else if (y === 3) add("jr TARGET", [opcode, ...rel(2)]);
      else add(`jr ${CC[y - 4]},TARGET`, [opcode, ...rel(2)]);
    } else if (z === 1) {
      if (q === 0) add(`ld ${RP[p]},$1234`, [opcode, ...nn]); else add(`add hl,${RP[p]}`, [opcode]);
    } else if (z === 2) {
      const forms = q === 0 ? ["ld (bc),a", "ld (de),a", "ld ($1234),hl", "ld ($1234),a"] : ["ld a,(bc)", "ld a,(de)", "ld hl,($1234)", "ld a,($1234)"];
      add(forms[p], p >= 2 ? [opcode, ...nn] : [opcode]);
    } else if (z === 3) add(`${q === 0 ? "inc" : "dec"} ${RP[p]}`, [opcode]);
    else if (z === 4) add(`inc ${R[y]}`, [opcode]);
    else if (z === 5) add(`dec ${R[y]}`, [opcode]);
    else if (z === 6) add(`ld ${R[y]},$5A`, [opcode, N]);
    else add(["rlca", "rrca", "rla", "rra", "daa", "cpl", "scf", "ccf"][y], [opcode]);
  } else if (x === 1) {
    add(y === 6 && z === 6 ? "halt" : `ld ${R[y]},${R[z]}`, [opcode]);
  } else if (x === 2) {
    add(`${ALU[y]}${R[z]}`, [opcode]);
  } else if (z === 0) add(`ret ${CC[y]}`, [opcode]);
  else if (z === 1) {
    if (q === 0) add(`pop ${RP2[p]}`, [opcode]); else add(["ret", "exx", "jp (hl)", "ld sp,hl"][p], [opcode]);
  } else if (z === 2) add(`jp ${CC[y]},$1234`, [opcode, ...nn]);
  else if (z === 3) {
    if (y === 0) add("jp $1234", [opcode, ...nn]);
    else if (y === 2) add("out ($5A),a", [opcode, N]);
    else if (y === 3) add("in a,($5A)", [opcode, N]);
    else if (y === 4) add("ex (sp),hl", [opcode]);
    else if (y === 5) add("ex de,hl", [opcode]);
    else if (y === 6) add("di", [opcode]);
    else if (y === 7) add("ei", [opcode]);
  } else if (z === 4) add(`call ${CC[y]},$1234`, [opcode, ...nn]);
  else if (z === 5) {
    if (q === 0) add(`push ${RP2[p]}`, [opcode]); else if (p === 0) add("call $1234", [opcode, ...nn]);
  } else if (z === 6) add(`${ALU[y]}$5A`, [opcode, N]);
  else add(`rst $${(y * 8).toString(16).padStart(2, "0")}`, [opcode]);
}

// CB prefix: rotates, shifts and bit operations.
for (let opcode = 0; opcode < 256; opcode += 1) {
  const x = opcode >> 6; const y = (opcode >> 3) & 7; const z = opcode & 7;
  if (x === 0) { if (ROT[y]) add(`${ROT[y]} ${R[z]}`, [0xCB, opcode]); }
  else add(`${["", "bit", "res", "set"][x]} ${y},${R[z]}`, [0xCB, opcode]);
}

// ED prefix.
for (let opcode = 0x40; opcode < 0x80; opcode += 1) {
  const y = (opcode >> 3) & 7; const z = opcode & 7; const p = y >> 1; const q = y & 1;
  if (z === 0 && y !== 6) add(`in ${R[y]},(c)`, [0xED, opcode]);
  else if (z === 1 && y !== 6) add(`out (c),${R[y]}`, [0xED, opcode]);
  else if (z === 2) add(`${q === 0 ? "sbc" : "adc"} hl,${RP[p]}`, [0xED, opcode]);
  else if (z === 3 && p !== 2) add(q === 0 ? `ld ($1234),${RP[p]}` : `ld ${RP[p]},($1234)`, [0xED, opcode, ...nn]);
}
add("neg", [0xED, 0x44]); add("retn", [0xED, 0x45]); add("reti", [0xED, 0x4D]);
add("im 0", [0xED, 0x46]); add("im 1", [0xED, 0x56]); add("im 2", [0xED, 0x5E]);
add("ld i,a", [0xED, 0x47]); add("ld r,a", [0xED, 0x4F]); add("ld a,i", [0xED, 0x57]); add("ld a,r", [0xED, 0x5F]);
add("rrd", [0xED, 0x67]); add("rld", [0xED, 0x6F]);
for (let y = 4; y < 8; y += 1) for (let z = 0; z < 4; z += 1) add(BLOCK[y - 4][z], [0xED, 0x80 | (y << 3) | z]);

// DD and FD prefixes: HL becomes IX or IY, (HL) becomes (IX+d) or (IY+d).
const base = cases.slice();
for (const [prefix, index] of [[0xDD, "ix"], [0xFD, "iy"]]) {
  for (const displacement of [5, -3]) {
    const offset = displacement < 0 ? `${index}${displacement}` : `${index}+${displacement}`;
    const d = displacement & 255;
    for (const entry of base) {
      const [first] = entry.bytes;
      if (first === 0xED) continue;
      if (first === 0xCB) {
        if (!entry.text.includes("(hl)")) continue;
        add(entry.text.replace("(hl)", `(${offset})`), [prefix, 0xCB, d, entry.bytes[1]]);
        continue;
      }
      if (entry.text === "ex de,hl" || entry.text === "halt") continue;
      if (entry.text === "jp (hl)") { if (displacement === 5) add(`jp (${index})`, [prefix, first]); continue; }
      if (entry.text.includes("(hl)")) {
        // The other operand keeps its plain register: ld h,(ix+5).
        add(entry.text.replace("(hl)", `(${offset})`), [prefix, first, d, ...entry.bytes.slice(1)]);
        continue;
      }
      // Only instructions whose operand is the register pair HL itself.
      if (displacement !== 5 || !/\bhl\b/.test(entry.text)) continue;
      add(entry.text.replace(/\bhl\b/g, index), [prefix, ...entry.bytes]);
    }
  }
}

// Spellings other assemblers accept and old sources use, plus expression forms.
const documented = cases.length;
for (const [text, bytes] of [
  ["sub a,b", [0x90]], ["and a,$0F", [0xE6, 0x0F]], ["xor a,(hl)", [0xAE]], ["or a,c", [0xB1]], ["cp a,(ix+2)", [0xDD, 0xBE, 2]],
  ["add b", [0x80]], ["adc $5A", [0xCE, 0x5A]], ["sbc (hl)", [0x9E]], ["add (iy-1)", [0xFD, 0x86, 0xFF]],
  ["jp hl", [0xE9]], ["jp ix", [0xDD, 0xE9]], ["jp iy", [0xFD, 0xE9]],
  ["ld a,(ix)", [0xDD, 0x7E, 0]], ["ld (iy),b", [0xFD, 0x70, 0]], ["inc (ix)", [0xDD, 0x34, 0]], ["bit 3,(iy)", [0xFD, 0xCB, 0, 0x5E]],
  ["ld hl,($1234+2*3)", [0x2A, 0x3A, 0x12]], ["ld a,(TARGET+1)", [0x3A, 0x11, 0x80]], ["ld bc,TARGET-1", [0x01, 0x0F, 0x80]],
  ["ld a,(1+2)*3", [0x3E, 9]], ["ld a,low(TARGET)", [0x3E, 0x10]], ["ld a,high(TARGET)", [0x3E, 0x80]], ["ld a,TARGET>>8", [0x3E, 0x80]],
  ["ld a,-1", [0x3E, 0xFF]], ["ld hl,-2", [0x21, 0xFE, 0xFF]], ["ld a,10101010b", [0x3E, 0xAA]], ["ld a,0FFh", [0x3E, 0xFF]], ["ld a,'A'", [0x3E, 65]],
  ["ld a,ixh", [0xDD, 0x7C]], ["ld ixl,a", [0xDD, 0x6F]], ["sll b", [0xCB, 0x30]], ["out (c),0", [0xED, 0x71]],
  ["jr $", [0x18, 0xFE]], ["djnz $", [0x10, 0xFE]], ["bit 7,(ix-128)", [0xDD, 0xCB, 0x80, 0x7E]], ["set 0,(iy+127)", [0xFD, 0xCB, 0x7F, 0xC6]],
  ["db 1,2,\"AB\",3", [1, 2, 65, 66, 3]], ["dw TARGET,$1234", [0x10, 0x80, 0x34, 0x12]], ["ds 3,$EE", [0xEE, 0xEE, 0xEE]]
]) add(text, bytes);

const failures = [];
for (const entry of cases) {
  const source = `TARGET EQU $${TARGET.toString(16)}\n        org $${ORG.toString(16)}\n        ${entry.text}\n`;
  let got = null;
  let log = "";
  try {
    const result = await assembleAmysCVAssembly({ "main.asm": source }, "main.asm", {});
    got = result.binary ? [...result.binary] : null;
    log = result.log || "";
  } catch (error) {
    log = error.message;
  }
  const same = got && got.length === entry.bytes.length && got.every((byte, index) => byte === entry.bytes[index]);
  if (!same) {
    const hex = (bytes) => bytes ? bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(" ") : "no output";
    failures.push(`${entry.text.padEnd(22)} expected ${hex(entry.bytes).padEnd(12)} got ${hex(got)}${got ? "" : `  (${(log.split("\n").filter((line) => /error/i.test(line)).pop() || "").slice(0, 90)})`}`);
  }
}

if (process.argv.includes("--list") || failures.length) for (const failure of failures) console.log(failure);
assert.equal(failures.length, 0, `${failures.length} of ${cases.length} documented Z80 instructions assemble to the wrong bytes`);
console.log(`Z80 opcode matrix: ${documented} documented instructions and ${cases.length - documented} alternate and expression forms assemble exactly: PASS`);
