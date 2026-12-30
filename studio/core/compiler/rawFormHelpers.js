// Raw statement forms: `raw <statement>` compiles the bare VDP operation.
//
//   raw <statement>                 no guard, no marker, no register toggling, no BIOS detour and
//                                   no pacing: the fastest loop (OTIR, 23 cycles a byte). The
//                                   programmer guarantees the window: vertical blank or display off,
//                                   and no VBlank NMI inside the statement.
//   raw <statement> paced           the same, but data bytes are at least 29 cycles apart, which a
//                                   TMS9918A needs while it draws the picture (31 cycles a byte).
//   raw copy ... paced after N      the first N bytes unpaced, the rest paced. N is a constant, or
//                                   a u16 variable that is used as a running budget: the statement
//                                   subtracts what it sent fast.
//
// How it is wired (see transpileAmyCore.js):
//   1. markRawForms() runs on the source lines before any other pass. It removes the word `raw`
//      and the trailing clause and leaves a marker in the line's comment, so every earlier pass
//      (lowering, capability scans, the start-up prefix) sees the ordinary statement.
//   2. In the main pass a marked line is compiled with "NMI known off", which already removes
//      every guard the compiler itself emits. compileSpecial() first tries the constant-folded
//      inline shapes; otherwise the ordinary statement compiler runs and rewriteChunk() re-points
//      the runtime calls it emitted at the raw routines below (same register contracts).
//   3. finish() appends only the raw routines that the program names. A program without raw forms
//      gets nothing: no marker, no routine, no byte.

import { alexisRuntimeCatalog } from "../alexisRuntimeCatalog.generated.js";

const MARK = "\u0001";
const MARKER = new RegExp(`'${MARK}raw\\|([a-z]*)\\|([^${MARK}]*)${MARK}`);
const MARKER_GLOBAL = new RegExp(`\\s*'${MARK}raw\\|[a-z]*\\|[^${MARK}]*${MARK}`, "g");

// Statements that have a raw form. `raw` is not a reserved word: it only counts in front of one
// of these, so `Raw = 1` or a label `raw:` keep working.
export const RAW_STATEMENT = /^(?:copy|fill|print|put|vpoke|vpeek|update\s+sprites|decompress|flush\s+vram|define\s+(?:chars?|colou?rs?)|cls|draw\s+columns|vdp\s+register)\b/i;
const RAW_PREFIX = /^(\s*(?:(?:if\b.*?\bthen|else)\s+)?)raw\s+(.+)$/i;

// Owned NMI handler (`on nmi Sub raw`) in a source that never reads the $701F marker: the marker
// code inside the runtime routines of these statements protects nothing, because no handler
// looks at it. They are compiled as their paced raw twins (same VRAM, bytes 31 cycles apart, no
// marker), so such a program links no guard state at all. Left alone on purpose: `update sprites
// from ... count ...` (the raw twin sends no end mark), `get char` (no raw twin), and every
// program with `sprites flicker` (the raw sprite upload keeps its own order).
export const OWNED_NMI_PLAIN_STATEMENT = /^(?:put\s+char\b|vpoke\b|vpeek\b|update\s+sprites$|fill(?:\s+.+?\s+count\s+.+?\s+at\b|\s+at\b))/i;
export function ownedNmiMarkerUnread(text) {
  const source = String(text || "");
  return /^[ \t]*on[ \t]+nmi[ \t]+[A-Za-z_][A-Za-z0-9_]*[ \t]+raw[ \t]*(?:'.*)?$/im.test(source)
    && !/701F\b|\bVDP_GUARD_PENDING\b/i.test(source)
    && !/^\s*include\s+asm\b/im.test(source)
    && !/^\s*sprites\s+flicker\b/im.test(source);
}

export function markRawForms(lines, stripComment) {
  let inAsm = false;
  let count = 0;
  const out = lines.map((rawLine) => {
    const code = stripComment(rawLine);
    const trimmed = code.trim();
    if (inAsm) { if (trimmed === "}") inAsm = false; return rawLine; }
    if (/^(?:timed\s+)?asm(?:\s+relax)?\s*\{$/i.test(trimmed) || /^timed\s+asm\b.*\{$/i.test(trimmed)) { inAsm = true; return rawLine; }
    const prefix = RAW_PREFIX.exec(code.replace(/\s+$/, ""));
    if (!prefix || !RAW_STATEMENT.test(prefix[2])) return rawLine;
    let statement = prefix[2];
    let mode = "fast";
    let after = "";
    const budget = /^(.*\S)\s+paced\s+after\s+([^"]+)$/i.exec(statement);
    const paced = /^(.*\S)\s+paced$/i.exec(statement);
    if (budget) { statement = budget[1]; mode = "after"; after = budget[2].trim(); }
    else if (paced) { statement = paced[1]; mode = "paced"; }
    count += 1;
    const comment = rawLine.slice(code.length);
    return `${prefix[1]}${statement} '${MARK}raw|${mode}|${after}${MARK}${comment.trim() ? " " + comment.trim() : ""}`;
  });
  return { lines: out, count };
}

export function parseRawMarker(rawLine) {
  const match = MARKER.exec(String(rawLine || ""));
  return match ? { mode: match[1], after: match[2], explicit: true } : null;
}

// Source text as the capability scans must see it: every unguarded statement carries the word
// `raw`, whether it was written with it (marked or not yet marked text) or sits in a `guard off`
// region. A raw `vpoke` must not link the guard that `vpoke` needs, in the NMI handler either.
export function restoreRawPrefix(text) {
  if (typeof text !== "string") return text;
  const hasMarks = text.includes(MARK);
  const ownedPlain = ownedNmiMarkerUnread(text);
  if (!hasMarks && !ownedPlain && !/^[ \t]*guard[ \t]+off\b/im.test(text)) return text;
  let inAsm = false;
  let inRoutine = false;
  let offDefault = false;
  let offRoutine = false;
  return text.split(/\r?\n/).map((line) => {
    if (hasMarks && MARKER.test(line)) {
      const marked = /^(\s*(?:(?:if\b.*?\bthen|else)\s+)?)(.*)$/i.exec(line.slice(0, line.indexOf(`'${MARK}`)));
      return `${marked[1]}raw ${marked[2].trimEnd()}`;
    }
    const code = line.replace(/'[^"]*$/, "").trim();
    if (inAsm) { if (code === "}") inAsm = false; return line; }
    if (/\{$/.test(code) && /^(?:timed\s+)?asm\b/i.test(code)) { inAsm = true; return line; }
    if (/^(?:sub|function)\b/i.test(code)) { inRoutine = true; offRoutine = offDefault; return line; }
    if (/^end\s+(?:sub|function)$/i.test(code)) { inRoutine = false; offRoutine = offDefault; return line; }
    const directive = /^guard\s+(on|off)$/i.exec(code);
    if (directive) {
      const off = directive[1].toLowerCase() === "off";
      if (inRoutine) offRoutine = off; else { offDefault = off; offRoutine = off; }
      return line;
    }
    const statement = /^(\s*(?:(?:if\b.*?\bthen|else)\s+)?)(.*)$/i.exec(line);
    if (!offRoutine) {
      return ownedPlain && OWNED_NMI_PLAIN_STATEMENT.test(statement[2].replace(/'[^"]*$/, "").trim()) ? `${statement[1]}raw ${statement[2]}` : line;
    }
    const guardOffRead = /\bget\s+char\s+at\b/i.test(code);
    return (RAW_STATEMENT.test(statement[2]) || guardOffRead) && !/^raw\s/i.test(statement[2]) ? `${statement[1]}raw ${statement[2]}` : line;
  }).join("\n");
}

// Diagnostics quote source lines: show them as the programmer wrote them.
export function unmarkRawText(text) {
  if (typeof text !== "string" || !text.includes(MARK)) return text;
  return text.replace(MARKER_GLOBAL, " (raw form)");
}

// ------------------------------------------------------------------------------------------
// Runtime. Each group is a list of parts in fall-through order; a part is linked when its name
// is referenced, and every part after the first linked one of its group is linked with it.
// Ports are written as numbers ($BE data, $BF control: ColecoVision and ADAM), as in the scroll
// runtime. The AMY_OPTIMIZER_TIMING_ labels keep the optimizer profiles out of the loops.
// ------------------------------------------------------------------------------------------
const seekWriteDE = ["    ld a,e", "    out ($BF),a", "    ld a,d", "    or $40", "    out ($BF),a"];
const seekReadDE = ["    ld a,e", "    out ($BF),a", "    ld a,d", "    out ($BF),a"];
const seekWriteHL = ["    ld a,l", "    out ($BF),a", "    ld a,h", "    or $40", "    out ($BF),a"];
const split16 = (label) => ["    ld a,b", "    ld b,c", "    ld c,$BE", "    inc b", "    dec b", `    jr z,${label}`, "    inc a"];

function outGroup(suffix, loop) {
  const page = `AMY_RAW_OUT${suffix}_PAGE`;
  return [
    // WRITE_VRAM register contract: HL = source, DE = VRAM address, BC = true byte count.
    { name: `AMY_RAW_WRITE${suffix}`, lines: seekWriteDE },
    // HL = source, BC = true byte count (0 = 65,536) to the data port; address already set.
    { name: `AMY_RAW_OUT${suffix}`, lines: [...split16(page), `${page}:`, ...loop(page), "    dec a", `    jr nz,${page}`, "    ret"] }
  ];
}
function fillGroup(suffix, pad) {
  const page = `AMY_RAW_FILL_OUT${suffix}_PAGE`;
  return [
    // FILL_VRAM register contract: HL = VRAM address, DE = byte count (0 = 65,536), A = value.
    { name: `AMY_RAW_FILL${suffix}`, lines: ["    ld c,a", ...seekWriteHL, "    ld a,c"] },
    // A = value, DE = byte count (0 = 65,536); address already set.
    { name: `AMY_RAW_FILL_OUT${suffix}`, lines: ["    ld b,e", "    inc b", "    dec b", `    jr z,${page}`, "    inc d",
      `${page}:`, "    out ($BE),a", ...pad, `    djnz ${page}`, "    dec d", `    jr nz,${page}`, "    ret"] }
  ];
}
function readGroup(suffix, loop) {
  const page = `AMY_RAW_READ${suffix}_PAGE`;
  // READ_VRAM register contract: DE = VRAM address, HL = destination, BC = true byte count.
  return [{ name: `AMY_RAW_READ${suffix}`, lines: [...seekReadDE, ...split16(page), `${page}:`, ...loop(page), "    dec a", `    jr nz,${page}`, "    ret"] }];
}
// NAME address from D = row, E = column, through the OS7 name-table pointer ($73F6), so page
// flipping keeps working. Row 0..23 and column 0..31 are not checked. Preserves BC and HL.
const nameSeek = { name: "AMY_RAW_NAME_SEEK", lines: [
  "    ld a,d", "    rrca", "    rrca", "    rrca", "    ld d,a", "    and $E0", "    or e", "    out ($BF),a",
  "    ld a,d", "    and $03", "    ld d,a", "    ld a,($73F7)", "    add a,d", "    or $40", "    out ($BF),a", "    ret"] };
function spriteGroup(suffix, loop) {
  const label = `AMY_RAW_UPDATE_SPRITES${suffix}_LOOP`;
  return [
    // The sprite table as it stands: count * 4 bytes, then the $D0 end mark unless the table is full.
    { name: `AMY_RAW_UPDATE_SPRITES${suffix}`, lines: [
      "    xor a", "    out ($BF),a", "    ld a,$5B", "    out ($BF),a",
      "    ld a,(AMY_SPRITE_COUNT)", "    add a,a", "    add a,a", `    jr z,AMY_RAW_UPDATE_SPRITES${suffix}_END`,
      "    ld b,a", "    ld c,$BE", "    ld hl,AMY_SPRITE_TABLE", `${label}:`, ...loop(label),
      "    ld a,(AMY_SPRITE_COUNT)", "    cp 32", "    ret z",
      `AMY_RAW_UPDATE_SPRITES${suffix}_END:`, "    ld a,$D0", "    out ($BE),a", "    ret"] }
  ];
}
function spritePartGroup(suffix, loop) {
  const label = `AMY_RAW_UPDATE_SPRITES_PARTIAL${suffix}_LOOP`;
  // A = entry count (1..32), HL = first entry in RAM, DE = its VRAM address. No end mark.
  return [{ name: `AMY_RAW_UPDATE_SPRITES_PARTIAL${suffix}`, lines: [
    "    add a,a", "    add a,a", "    ld b,a", ...seekWriteDE, "    ld c,$BE", `${label}:`, ...loop(label), "    ret"] }];
}

function guardOffSpriteGroup() {
  // Use the same upload and priority code as the guarded entries. In particular the
  // identity-order fallback must still mask the color byte and write the end marker.
  return ["AMY_UPDATE_SPRITES", "AMY_UPDATE_SPRITES_FLICKER"].map((symbol) => {
    const source = alexisRuntimeCatalog[symbol].asm;
    const lines = source
      .replace(/^    ld a,\$A5\n    ld \(\$701F\),a\n/m, "")
      .replace(/^    call AMY_RELEASE_VDP_GUARD\n/m, "")
      .replace(/\bAMY_UPDATE_SPRITES/g, "AMY_MANUAL_UPDATE_SPRITES");
    if (/\$701F|AMY_RELEASE_VDP_GUARD/.test(lines) || lines === source) {
      throw new Error(`Cannot remove the VDP guard from ${symbol}`);
    }
    return { name: symbol.replace("AMY_", "AMY_MANUAL_"), lines: lines.split("\n").slice(1) };
  });
}

const manualRegisterEntries = [
  "AMY_SCREEN_ON_NO_NMI", "AMY_SCREEN_OFF_NO_NMI", "AMY_DISABLE_NMI",
  "AMY_SET_SPRITES8X8", "AMY_SET_SPRITES16X16",
  "AMY_SET_SPRITES_SIMPLE", "AMY_SET_SPRITES_DOUBLE"
];
const manualRegisterRoutines = manualRegisterEntries.map((symbol) => ({
  name: symbol.replace("AMY_", "AMY_MANUAL_"),
  lines: alexisRuntimeCatalog[symbol].asm.split("\n").slice(1)
    .map((line) => line.replace(/\bAMY_VDP_WRITE_REG\b/, "WRITE_REGISTER"))
}));
const manualRegisterTargets = new Map(manualRegisterEntries.map((symbol, index) =>
  [symbol, manualRegisterRoutines[index].name]));

// Geometry helpers share their coordinate math and scratch RAM with the guarded
// versions. Clone only the routines on a path to the marked byte read or write.
const geometryEntries = [
  "AMY_MODE2_PSET", "AMY_MODE2_PRESET", "AMY_MODE2_PSET_COLOR",
  "AMY_MODE2_PLOT_CLIP", "AMY_MODE2_PLOT_COLOR_CLIP", "AMY_MODE2_PLOT_BCMAYBE_COLOR",
  "AMY_MODE2_LINE_PLOT_CURRENT", "AMY_MODE2_LINE_CORE", "AMY_MODE2_LINE", "AMY_MODE2_LINE_COLOR",
  "AMY_MODE2_CIRCLE_PLOT_POINTS", "AMY_MODE2_CIRCLE_CORE", "AMY_MODE2_CIRCLE", "AMY_MODE2_CIRCLE_COLOR",
  "AMY_MODE3_PSET", "AMY_MODE3_PGET", "AMY_MODE3_PSET_FAST", "AMY_MODE3_HLINE",
  "AMY_MODE3_LINE", "AMY_MODE3_BOX"
];
const geometryLabels = new Map(geometryEntries.flatMap((symbol) =>
  Array.from(alexisRuntimeCatalog[symbol].asm.matchAll(/^(\w+):/gm), ([, label]) =>
    [label, `AMY_MANUAL_${label.replace(/^AMY_/, "")}`])));
const manualGeometryRoutines = geometryEntries.map((symbol) => ({
  name: geometryLabels.get(symbol),
  lines: [
    // Scratch EQU definitions have no call site for the runtime linker to discover.
    ...(alexisRuntimeCatalog[symbol].deps ?? []).filter((dep) => dep.endsWith("_GEOMETRY_SCRATCH"))
      .map((dep) => `; Runtime dependency: ${dep}`),
    ...alexisRuntimeCatalog[symbol].asm.split("\n").slice(1).map((line) =>
      line.replace(/\b\w+\b/g, (word) => geometryLabels.get(word) ??
        (word === "AMY_VPEEK" ? "AMY_RAW_VPEEK_PACED" : word === "AMY_VPOKE" ? "AMY_RAW_VPOKE" : word)))
  ]
}));
const mode3Set = geometryLabels.get("AMY_MODE3_PSET");
const mode3FastSet = geometryLabels.get("AMY_MODE3_PSET_FAST");
// PSET checks bounds then falls through into PSET_FAST in the library source.
const manualGeometryGroups = manualGeometryRoutines.flatMap((routine) => {
  if (routine.name === mode3FastSet) return [];
  if (routine.name === mode3Set) {
    return [[routine, manualGeometryRoutines.find(({ name }) => name === mode3FastSet)]];
  }
  return [[routine]];
});
function thirdsGroup(suffix) {
  const loop = `AMY_RAW_DEFINE_THIRDS${suffix}_LOOP`;
  // HL = source, DE = address in the first third, BC = true byte count: the same bytes to the
  // three Graphics II thirds.
  return [{ name: `AMY_RAW_DEFINE_THIRDS${suffix}`, lines: [
    "    ld a,3", `${loop}:`, "    push af", "    push bc", "    push de", "    push hl", `    call AMY_RAW_WRITE${suffix}`,
    "    pop hl", "    pop de", "    pop bc", "    ld a,d", "    add a,8", "    ld d,a", "    pop af", "    dec a", `    jr nz,${loop}`, "    ret"] }];
}
const otir = () => ["    otir"];
const outiPaced = (label) => ["    outi", `    jr nz,${label}`];
const inir = () => ["    inir"];
const iniPaced = (label) => ["    ini", `    jr nz,${label}`];
const sharedPacedWrite = "AMY_RAW_WRITE_BLOCK_PACED";
const sharedPacedLoop = sharedPacedWrite + "_LOOP";
const sharedPacedWriteGroup = [{
  name: sharedPacedWrite,
  lines: [
    ...seekWriteDE, "    ld b,c", "    ld c,$BE",
    // The inline form spends 20 T-states loading HL and BC after the seek.
    "    nop", "    nop", "    nop",
    `${sharedPacedLoop}:`, ...outiPaced(sharedPacedLoop), "    ret"
  ]
}];

// The unpaced writer for run-time and large counts. HL = source, BC = true byte count
// (0 = 65,536), address already set. Fewer than 48 bytes: OTIR (23 cycles a byte). Otherwise
// sixteen OUTIs per pass (18.8 cycles a byte), entered in the middle for the odd bytes.
const fastOutGroup = [
  { name: "AMY_RAW_WRITE", lines: seekWriteDE },
  { name: "AMY_RAW_OUT", lines: [
    "    ld a,b", "    or a", "    jr nz,AMY_RAW_OUT_LONG", "    ld a,c", "    cp 48", "    jr nc,AMY_RAW_OUT_LONG",
    "    ld b,c", "    ld c,$BE", "    otir", "    ret",
    "AMY_RAW_OUT_LONG:", "    ld a,b", "    ld b,c", "    ld c,$BE", "    inc b", "    dec b", "    jr z,AMY_RAW_OUT_PAGE", "    inc a",
    "AMY_RAW_OUT_PAGE:", "    push af", "    call AMY_RAW_OUTI16", "    pop af", "    dec a", "    jr nz,AMY_RAW_OUT_PAGE", "    ret"] }
];
// HL = source, B = byte count (0 = 256), C = $BE. Sixteen OUTIs per pass; the first pass is
// entered at the OUTI that leaves a multiple of 16. Clobbers AF; HL moves past the bytes sent.
const outi16Group = [{ name: "AMY_RAW_OUTI16", lines: [
  "    ld a,b", "    neg", "    and 15", "    add a,a", "    push hl", "    ld hl,AMY_RAW_OUTI16_BLOCK",
  "    add a,l", "    ld l,a", "    jr nc,AMY_RAW_OUTI16_ENTER", "    inc h",
  "AMY_RAW_OUTI16_ENTER:", "    ex (sp),hl", "    ret",
  "AMY_RAW_OUTI16_BLOCK:", ...Array.from({ length: 16 }, () => "    outi"), "    jr nz,AMY_RAW_OUTI16_BLOCK", "    ret"] }];

// Exact twins of the OS7 transfers for known display-off windows (see rewriteDisplayOff): the
// same control bytes, the same data bytes, the same count conventions and the same status read,
// with OTIR / INIR / OUT+DJNZ in place of the OS7 loops. Only the spacing of the bytes changes.
const fastGroups = [
  [// AMY_COPY_BYTES_TO_VRAM: HL = source, DE = VRAM address, BC = true byte count.
    { name: "AMY_FAST_COPY", lines: ["    ld a,c", "    or a", "    jr z,AMY_FAST_WRITE", "    inc b"] },
    // OS7 WRITE_VRAM, count in the OS7 form (C bytes, then 256 for each B above the first).
    { name: "AMY_FAST_WRITE", lines: [...seekWriteDE, "    ld d,b", "    ld b,c", "    ld c,$BE",
      "AMY_FAST_WRITE_PAGE:", "    otir", "    dec d", "    ret m", "    jr nz,AMY_FAST_WRITE_PAGE", "    ret"] }],
  [// AMY_GET_VRAM: DE = VRAM address, HL = destination, BC = true byte count.
    { name: "AMY_FAST_GET", lines: ["    ld a,c", "    or a", "    jr z,AMY_FAST_READ", "    inc b"] },
    // OS7 READ_VRAM, count in the OS7 form.
    { name: "AMY_FAST_READ", lines: [...seekReadDE, "    ld d,b", "    ld b,c", "    ld c,$BE",
      "AMY_FAST_READ_PAGE:", "    inir", "    dec d", "    ret m", "    jr nz,AMY_FAST_READ_PAGE", "    ret"] }],
  // OS7 FILL_VRAM: HL = VRAM address, DE = count (0 = 65,536), A = value; ends, like OS7, with a
  // read of the VDP status.
  [{ name: "AMY_FAST_FILL", lines: ["    ld c,a", ...seekWriteHL, "    ld a,c", "    ld b,e", "    inc b", "    dec b", "    jr z,AMY_FAST_FILL_PAGE", "    inc d",
    "AMY_FAST_FILL_PAGE:", "    out ($BE),a", "    djnz AMY_FAST_FILL_PAGE", "    dec d", "    jr nz,AMY_FAST_FILL_PAGE", "    in a,($BF)", "    ret"] }],
  // AMY_PUT_AT: HL = source, D = row, E = column, B = count (0: nothing).
  [{ name: "AMY_FAST_PUT_AT", lines: ["    ld a,b", "    or a", "    ret z", "    push hl", "    call AMY_TEXT_CALC_NAME_ADDRESS",
    ...seekWriteHL, "    pop hl", "    ld c,$BE", "    otir", "    ret"] }],
  // AMY_DEFINE_MODE2_THIRDS: HL = source, DE = address in the first third, BC = true byte count.
  [{ name: "AMY_FAST_DEFINE_THIRDS", lines: ["    ld a,3", "AMY_FAST_DEFINE_THIRDS_LOOP:", "    push af", "    push bc", "    push de", "    push hl", "    call AMY_FAST_COPY",
    "    pop hl", "    pop de", "    pop bc", "    ld a,d", "    add a,8", "    ld d,a", "    pop af", "    dec a", "    jr nz,AMY_FAST_DEFINE_THIRDS_LOOP", "    ret"] }]
];
const DISPLAY_OFF_TWINS = new Map([
  ["WRITE_VRAM", "AMY_FAST_WRITE"], ["AMY_COPY_BYTES_TO_VRAM", "AMY_FAST_COPY"], ["AMY_PUT_VRAM", "AMY_FAST_COPY"],
  ["READ_VRAM", "AMY_FAST_READ"], ["AMY_GET_VRAM", "AMY_FAST_GET"], ["FILL_VRAM", "AMY_FAST_FILL"],
  ["AMY_PUT_AT", "AMY_FAST_PUT_AT"], ["AMY_DEFINE_MODE2_THIRDS", "AMY_FAST_DEFINE_THIRDS"]
]);

const RAW_RUNTIME_GROUPS = [
  sharedPacedWriteGroup,
  ...fastGroups,
  thirdsGroup(""), thirdsGroup("_PACED"),
  // Fast while the budget lasts, paced after. HL = source, BC = true byte count (1..65,535),
  // DE = address of the u16 budget (bytes that may still go out fast). The budget is reduced by
  // what was sent fast and stops at 0.
  [{ name: "AMY_RAW_OUT_BUDGET", lines: [
    "    push hl", "    ex de,hl", "    ld e,(hl)", "    inc hl", "    ld d,(hl)",   // DE = budget, HL = its high byte
    "    push hl", "    ex de,hl", "    or a", "    sbc hl,bc", "    jr nc,AMY_RAW_OUT_BUDGET_ALL",
    // Budget < count: HL + BC = budget = fast part; the rest is -HL.
    "    add hl,bc", "    ex de,hl", "    pop hl", "    xor a", "    ld (hl),a", "    dec hl", "    ld (hl),a",   // budget = 0
    "    ld h,b", "    ld l,c", "    or a", "    sbc hl,de",                         // HL = paced part (>= 1)
    "    ld b,d", "    ld c,e", "    ex (sp),hl",                                    // BC = fast part, HL = source, stack = paced part
    "    ld a,b", "    or c", "    call nz,AMY_RAW_OUT", "    pop bc", "    jp AMY_RAW_OUT_PACED",
    "AMY_RAW_OUT_BUDGET_ALL:",
    "    ex de,hl", "    pop hl", "    ld (hl),d", "    dec hl", "    ld (hl),e", "    pop hl", "    jp AMY_RAW_OUT"] }],
  fastOutGroup, outi16Group, outGroup("_PACED", outiPaced),
  fillGroup("", []), fillGroup("_PACED", ["    nop"]),
  readGroup("", inir), readGroup("_PACED", iniPaced),
  // AMY_PUT_AT register contract: HL = source, D = row, E = column, B = byte count (0 = 256).
  [{ name: "AMY_RAW_PUT_AT", lines: ["    call AMY_RAW_NAME_SEEK", "    ld c,$BE", "    otir", "    ret"] }],
  [{ name: "AMY_RAW_PUT_AT_PACED", lines: ["    call AMY_RAW_NAME_SEEK", "    ld c,$BE", "AMY_RAW_PUT_AT_PACED_LOOP:", "    outi", "    jr nz,AMY_RAW_PUT_AT_PACED_LOOP", "    ret"] }],
  // AMY_PUT_CHAR_AT register contract: D = row, E = column, A = tile.
  [{ name: "AMY_RAW_PUT_CHAR_AT", lines: ["    ld c,a", "    call AMY_RAW_NAME_SEEK", "    ld a,c", "    out ($BE),a", "    ret"] }],
  // AMY_FILL_AT register contract: D = row, E = column, A = tile, B = count (0 = 256).
  [{ name: "AMY_RAW_FILL_AT", lines: ["    ld c,a", "    call AMY_RAW_NAME_SEEK", "    ld a,c", "AMY_RAW_FILL_AT_LOOP:", "    out ($BE),a", "    djnz AMY_RAW_FILL_AT_LOOP", "    ret"] }],
  [{ name: "AMY_RAW_FILL_AT_PACED", lines: ["    ld c,a", "    call AMY_RAW_NAME_SEEK", "    ld a,c", "AMY_RAW_FILL_AT_PACED_LOOP:", "    out ($BE),a", "    nop", "    djnz AMY_RAW_FILL_AT_PACED_LOOP", "    ret"] }],
  [nameSeek],
  // OS7 CALC_OFFSET for on-screen cells: D = row (0..23), E = column (0..31) -> DE = row * 32 + column.
  [{ name: "AMY_RAW_CALC_OFFSET", lines: ["    ld a,d", "    rrca", "    rrca", "    rrca", "    ld d,a", "    and $E0", "    or e", "    ld e,a",
    "    ld a,d", "    and $03", "    ld d,a", "    ret"] }],
  // AMY_VPOKE register contract: HL = VRAM address, A = value.
  [{ name: "AMY_RAW_VPOKE", lines: ["    ld e,a", ...seekWriteHL, "    ld a,e", "    out ($BE),a", "    ret"] }],
  // AMY_VPEEK register contract: HL = VRAM address; A = value.
  [{ name: "AMY_RAW_VPEEK", lines: ["    ld a,l", "    out ($BF),a", "    ld a,h", "    out ($BF),a", "    in a,($BE)", "    ret"] }],
  [{ name: "AMY_RAW_VPEEK_PACED", lines: ["    ld a,l", "    out ($BF),a", "    ld a,h", "    out ($BF),a", "    jr $+2", "    nop", "    in a,($BE)", "    ret"] }],
  [{ name: "AMY_RAW_GET_CHAR_AT", lines: [
    "    call AMY_RAW_CALC_OFFSET",
    "    ld hl,($73F6)",
    "    add hl,de",
    "    jp AMY_RAW_VPEEK_PACED"
  ] }],
  spriteGroup("", otir), spriteGroup("_PACED", outiPaced),
  spritePartGroup("", otir), spritePartGroup("_PACED", outiPaced),
  ...[...guardOffSpriteGroup(), ...manualRegisterRoutines].map((routine) => [routine]),
  ...manualGeometryGroups
];
export const RAW_RUNTIME_NAMES = RAW_RUNTIME_GROUPS.flat().map((part) => part.name);

// Runtime entry emitted by the ordinary statement compiler -> [raw, paced] twin.
const TWINS = new Map([
  ["WRITE_VRAM", ["AMY_RAW_WRITE", "AMY_RAW_WRITE_PACED"]],
  ["AMY_COPY_BYTES_TO_VRAM", ["AMY_RAW_WRITE", "AMY_RAW_WRITE_PACED"]],
  ["AMY_PUT_VRAM", ["AMY_RAW_WRITE", "AMY_RAW_WRITE_PACED"]],
  ["FILL_VRAM", ["AMY_RAW_FILL", "AMY_RAW_FILL_PACED"]],
  ["READ_VRAM", ["AMY_RAW_READ", "AMY_RAW_READ_PACED"]],
  ["AMY_GET_VRAM", ["AMY_RAW_READ", "AMY_RAW_READ_PACED"]],
  ["AMY_PUT_AT", ["AMY_RAW_PUT_AT", "AMY_RAW_PUT_AT_PACED"]],
  ["AMY_PUT_CHAR_AT", ["AMY_RAW_PUT_CHAR_AT", "AMY_RAW_PUT_CHAR_AT"]],
  ["AMY_FILL_AT", ["AMY_RAW_FILL_AT", "AMY_RAW_FILL_AT_PACED"]],
  ["AMY_VPOKE", ["AMY_RAW_VPOKE", "AMY_RAW_VPOKE"]],
  ["AMY_VPEEK", ["AMY_RAW_VPEEK", "AMY_RAW_VPEEK_PACED"]],
  ["AMY_UPDATE_SPRITES", ["AMY_RAW_UPDATE_SPRITES", "AMY_RAW_UPDATE_SPRITES_PACED"]],
  ["AMY_UPDATE_SPRITES_PARTIAL", ["AMY_RAW_UPDATE_SPRITES_PARTIAL", "AMY_RAW_UPDATE_SPRITES_PARTIAL_PACED"]],
  ["AMY_DEFINE_MODE2_THIRDS", ["AMY_RAW_DEFINE_THIRDS", "AMY_RAW_DEFINE_THIRDS_PACED"]]
]);
// Address arithmetic that the ordinary statement leaves to OS7: replaced, but not what makes a
// statement raw.
const HELPER_TWINS = new Map([["CALC_OFFSET", "AMY_RAW_CALC_OFFSET"]]);
// Calls that are already the bare operation once the compiler's wrapper is gone.
const BARE_ALREADY = /^(?:[a-z0-9]+_decompress|AMY_[A-Z0-9_]*DECOMPRESS[A-Z0-9_]*|AMY_SCROLL_FLUSH\w*|AMY_SCROLL_\d+_PUT|AMY_RAY_DRAW|AMY_BANK_\w+)$/;

export function createRawFormHelpers(deps) {
  const {
    constantValue, loadVramAddressIntoDE, loadVramAddressIntoHL, loadSourceAddressIntoHL, loadCountIntoBC,
    loadCountIntoDE, loadByteIntoA, storeByteFromA, valueType, splitArgs, makeLabel, normalizeExpression, getRuntimeInfo
  } = deps;
  const used = new Set();
  const pacedCopyCandidates = new Map();
  const failure = (log) => ({ handled: true, ok: false, log });
  const success = (lines) => ({ handled: true, ok: true, lines });
  const constantTarget = (lines, register) => {
    const match = lines.length === 1 && new RegExp(`^\\s*ld ${register},(?!\\()(.+)$`).exec(lines[0]);
    return match ? match[1].trim() : null;
  };
  const seekConstant = (expr, write) => [
    // A literal comes first so that no assembler reads the operand as a memory reference.
    `    ld a,$FF & (${expr})`, "    out ($BF),a",
    `    ld a,${write ? "$40 |" : "$3F &"} ((${expr}) >> 8)`, "    out ($BF),a"];
  const simpleByteLoad = (lines) => lines.length === 1 && /^\s*(?:ld a,(?:\$[0-9A-Fa-f]+|\d+|\(AMY_UVAR_\w+\))|xor a)\s*$/.test(lines[0]);

  // Copy from RAM or ROM to VRAM: the address bytes, then the loop, all in line when the count is
  // a constant. `budget` = { after } for `paced after N`.
  function emitOut(form, countToken, rawLine) {
    const count = constantValue(countToken);
    const paced = form.mode === "paced";
    if (form.mode === "after") {
      const limit = constantValue(form.after);
      if (Number.isInteger(limit)) {
        if (!Number.isInteger(count)) return { error: `raw ... paced after a constant needs a constant count; use a u16 budget variable for a run-time count: ${rawLine}` };
        if (limit < 0 || limit > 0xFFFF) return { error: `raw ... paced after N needs N from 0 to 65535: ${rawLine}` };
        const fast = Math.min(limit, count);
        return { lines: [...(fast > 0 ? loopLines(fast, false) : []), ...(count - fast > 0 ? loopLines(count - fast, true) : [])] };
      }
      const info = getRuntimeInfo(form.after);
      const type = valueType(form.after);
      if (!info || !/^[A-Za-z_]\w*$/.test(form.after) || !/^u?int16$|^u16$|^word$/i.test(String(type))) {
        return { error: `raw ... paced after N needs a constant or a u16 variable (the fast-byte budget): ${rawLine}` };
      }
      const loadCount = loadCountIntoBC(countToken);
      if (!loadCount) return { error: `raw copy needs a valid byte count: ${rawLine}` };
      const budgetAddress = loadSourceAddressIntoHL(form.after);
      const symbol = budgetAddress && constantTarget(budgetAddress, "hl");
      if (!symbol) return { error: `raw ... paced after N: the budget must be a plain global u16 variable: ${rawLine}` };
      used.add("AMY_RAW_OUT_BUDGET");
      return { prefix: [...loadCount, "    push bc"], lines: ["    pop bc", `    ld de,${symbol}`, "    call AMY_RAW_OUT_BUDGET"] };
    }
    if (Number.isInteger(count)) {
      if (count < 1 || count > 0x4000) return { error: `raw copy needs a count from 1 to 16384: ${rawLine}` };
      return { lines: loopLines(count, paced) };
    }
    const loadCount = loadCountIntoBC(countToken);
    if (!loadCount) return { error: `raw copy needs a valid byte count: ${rawLine}` };
    const routine = paced ? "AMY_RAW_OUT_PACED" : "AMY_RAW_OUT";
    used.add(routine);
    return { prefix: [...loadCount, "    push bc"], lines: ["    pop bc", `    call ${routine}`] };
  }
  function loopLines(count, paced) {
    // 64 bytes and more: the unrolled writer is faster than OTIR even with its entry code.
    if (!paced && count >= 64) {
      if (count <= 256) { used.add("AMY_RAW_OUTI16"); return [`    ld bc,$${(count & 255).toString(16).toUpperCase().padStart(2, "0")}BE`, "    call AMY_RAW_OUTI16"]; }
      used.add("AMY_RAW_OUT");
      return [`    ld bc,${count}`, "    call AMY_RAW_OUT"];
    }
    const low = count & 255;
    const pages = (count >> 8) + (low ? 1 : 0);
    const lines = [`    ld bc,$${low.toString(16).toUpperCase().padStart(2, "0")}BE`];
    const label = paced || pages > 1 ? makeLabel("RawOut") : null;
    if (pages > 1) lines.push(`    ld a,${pages}`);
    if (label) lines.push(`${label}:`);
    lines.push(...(paced ? ["    outi", `    jr nz,${label}`] : ["    otir"]));
    if (pages > 1) lines.push("    dec a", `    jr nz,${label}`);
    return lines;
  }

  // Constant-folded shapes. Returns { handled: false } to let the ordinary compiler run.
  function compileSpecial(line, rawLine, form, displayAndNmiOff = false) {
    const paced = form.mode === "paced";
    const copy = /^copy\s+(.+?)\s+count\s+(.+?)\s+to\s+(vram\b.+)$/i.exec(line) || (() => {
      const tail = /^copy\s+(.+?)\s+to\s+(vram\b.+?)\s+count\s+(.+)$/i.exec(line);
      return tail ? [tail[0], tail[1], tail[3], tail[2]] : null;
    })();
    if (copy && !/^vram\b/i.test(copy[1].trim()) && !/^(?:bytes|bcd)\b/i.test(copy[1].trim()) && !/\bfrom\s+bank\b/i.test(line)) {
      const target = loadVramAddressIntoDE(copy[3].trim());
      const source = loadSourceAddressIntoHL(normalizeExpression(copy[1].trim()));
      if (!target || !source) return { handled: false };
      const out = emitOut(form, copy[2].trim(), rawLine);
      if (out.error) return failure(out.error);
      const address = constantTarget(target, "de");
      // A constant address needs only A and a plain source only HL: the count can be loaded first
      // and kept in BC without a push and a pop.
      const plain = address && constantTarget(source, "hl") !== null && out.prefix;
      if (plain) return success([...out.prefix.slice(0, -1), ...seekConstant(address, true), ...source, ...out.lines.slice(1)]);
      const lines = [...(out.prefix || []), ...(address ? seekConstant(address, true) : [...target, ...seekWriteDE]), ...source, ...out.lines];
      const count = constantValue(copy[2].trim());
      if (displayAndNmiOff && paced && !form.explicit && address && constantTarget(source, "hl") !== null
        && Number.isInteger(count) && count >= 1 && count <= 256) {
        const marker = `; @amy-paced-copy ${pacedCopyCandidates.size}`;
        pacedCopyCandidates.set(marker, {
          length: lines.length,
          replacement: [`    ld de,$3FFF & (${address})`, ...source, `    ld c,${count & 255}`, `    call ${sharedPacedWrite}`]
        });
        lines.unshift(marker);
      }
      return success(lines);
    }
    if (form.mode === "after") return { handled: false };

    const fill = /^fill\s+(.+?)\s+count\s+(.+?)\s+to\s+(vram\b.+)$/i.exec(line);
    if (fill) {
      const target = loadVramAddressIntoHL(fill[3].trim());
      const value = loadByteIntoA(fill[1].trim());
      if (!target || !value) return { handled: false };
      const address = constantTarget(target, "hl");
      const seek = address ? seekConstant(address, true) : [...target, ...seekWriteHL];
      const count = constantValue(fill[2].trim());
      if (Number.isInteger(count) && count >= 1 && count <= 256) {
        const label = makeLabel("RawFill");
        return success([...seek, ...value, `    ld b,${count & 255}`, `${label}:`, "    out ($BE),a", ...(paced ? ["    nop"] : []), `    djnz ${label}`]);
      }
      if (Number.isInteger(count) && (count < 1 || count > 0x4000)) return failure(`raw fill needs a count from 1 to 16384: ${rawLine}`);
      const loadCount = loadCountIntoDE(fill[2].trim());
      if (!loadCount) return { handled: false };
      const routine = paced ? "AMY_RAW_FILL_OUT_PACED" : "AMY_RAW_FILL_OUT";
      used.add(routine);
      return success([...seek, ...loadCount, ...value, `    call ${routine}`]);
    }

    const vpoke = /^vpoke\s+(.+)$/i.exec(line);
    if (vpoke) {
      const parts = splitArgs(vpoke[1]);
      const target = parts.length === 2 ? loadVramAddressIntoHL(parts[0]) : null;
      const value = parts.length === 2 ? loadByteIntoA(parts[1]) : null;
      if (!target || !value) return { handled: false };
      const address = constantTarget(target, "hl");
      // The value is worked out first, so no expression runs between the address and the data byte.
      if (address) return success([...value, `    ld hl,$4000 + (${address})`, "    ld c,$BF", "    out (c),l", "    out (c),h", "    out ($BE),a"]);
      return success([...target, "    set 6,h", ...(simpleByteLoad(value) ? value : ["    push hl", ...value, "    pop hl"]),
        "    ld c,$BF", "    out (c),l", "    out (c),h", "    out ($BE),a"]);
    }

    const vpeek = /^vpeek\s+(.+)\s+into\s+(\S+)$/i.exec(line);
    if (vpeek) {
      const target = loadVramAddressIntoHL(vpeek[1]);
      const store = storeByteFromA(vpeek[2]);
      if (!target || !store || valueType(vpeek[2]) !== "int8") return { handled: false };
      const address = constantTarget(target, "hl");
      const pad = paced ? ["    jr $+2", "    nop"] : [];
      return success([...(address ? seekConstant(address, false) : [...target, "    ld a,l", "    out ($BF),a", "    ld a,h", "    out ($BF),a"]),
        ...pad, "    in a,($BE)", ...store]);
    }

    const putChar = /^put\s+char\s+(.+?)\s+at\s+(.+?)\s*,\s*(.+)$/i.exec(line);
    if (putChar) {
      const column = constantValue(putChar[2].trim());
      const row = constantValue(putChar[3].trim());
      const value = loadByteIntoA(putChar[1].trim());
      if (!Number.isInteger(column) || !Number.isInteger(row) || !value) return { handled: false };
      if (column < 0 || column > 31 || row < 0 || row > 23) return failure(`raw put char needs a column from 0 to 31 and a row from 0 to 23: ${rawLine}`);
      const offset = row * 32 + column;
      // The name table base comes from the OS7 pointer, so page flipping keeps working.
      return success([`    ld a,${offset & 255}`, "    out ($BF),a", "    ld a,($73F7)", `    add a,${(offset >> 8) + 0x40}`, "    out ($BF),a",
        ...value, "    out ($BE),a"]);
    }
    return { handled: false };
  }

  // Re-point the runtime calls of one statement at their raw twins. Returns { lines, effective }.
  function rewriteChunk(chunk, form) {
    const paced = form.mode !== "fast";
    let effective = false;
    let error = null;
    const zeroLabels = new Set();
    for (const entry of chunk) {
      const zero = /^\s*jr z,(AMY_\w*CopyVramCountZero\w*)\s*$/.exec(String(entry));
      if (zero) zeroLabels.add(zero[1]);
    }
    const lines = [];
    for (let index = 0; index < chunk.length; index += 1) {
      const entry = String(chunk[index]);
      // A literal printed at a constant cell: offset + name-table base, then WRITE_VRAM. The raw
      // form sends the two address bytes and the text in line; the base still comes from the OS7
      // pointer, so page flipping keeps working.
      const literal = matchLiteralAtConstantCell(chunk, index);
      if (literal) {
        const label = paced ? makeLabel("RawOut") : null;
        lines.push(`    ld a,${literal.offset & 255}`, "    out ($BF),a", "    ld a,($73F7)", `    add a,${(literal.offset >> 8) + 0x40}`, "    out ($BF),a",
          `    ld hl,${literal.source}`, `    ld bc,$${(literal.count & 255).toString(16).toUpperCase().padStart(2, "0")}BE`,
          ...(paced ? [`${label}:`, "    outi", `    jr nz,${label}`] : ["    otir"]));
        effective = true;
        index += 6;
        continue;
      }
      // The zero-count test of `copy` with a run-time count: a raw count is the programmer's.
      if (/^\s*ld a,b\s*$/.test(entry) && /^\s*or c\s*$/.test(String(chunk[index + 1] || "")) && zeroLabels.has(/^\s*jr z,(\w+)/.exec(String(chunk[index + 2] || ""))?.[1])) { index += 2; continue; }
      if (zeroLabels.has(entry.trim().replace(/:$/, "")) && /:$/.test(entry.trim())) continue;
      const call = /^(\s*)(call|jp)\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(entry);
      if (!call) { if (/\b(?:out|outi|otir|in|ini|inir)\b.*\(\$B[EF]\)|\botir\b|\bouti\b/.test(entry)) effective = true; lines.push(entry); continue; }
      const twin = TWINS.get(call[3]);
      if (twin) {
        const name = twin[paced ? 1 : 0];
        used.add(name);
        effective = true;
        lines.push(`${call[1]}${call[2]} ${name}`);
        continue;
      }
      if (HELPER_TWINS.has(call[3])) {
        used.add(HELPER_TWINS.get(call[3]));
        lines.push(`${call[1]}${call[2]} ${HELPER_TWINS.get(call[3])}`);
        continue;
      }
      if (call[3] === "AMY_UPDATE_SPRITES_FLICKER") {
        if (form.explicit) error = "raw update sprites sends the table in its own order; it cannot be combined with sprites flicker on";
        else {
          used.add("AMY_MANUAL_UPDATE_SPRITES_FLICKER");
          used.add("AMY_MANUAL_UPDATE_SPRITES");
          effective = true;
          lines.push(`${call[1]}${call[2]} AMY_MANUAL_UPDATE_SPRITES_FLICKER`);
          continue;
        }
      }
      if (BARE_ALREADY.test(call[3])) effective = true;
      lines.push(entry);
    }
    if (form.mode === "after" && !error && !chunk.some((entry) => /\bAMY_SCROLL_FLUSH_BUDGET\b/.test(String(entry)))) {
      error = "paced after N is available for raw copy ... to vram and raw flush vram, written on a line of their own (not after then)";
    }
    return { lines, effective, error };
  }

  function rewriteGuardOffCalls(chunk, usesRawLowering) {
    return chunk.map((entry) => {
      const call = /^(\s*(?:call|jp)\s+)(\w+)\s*$/.exec(entry);
      const plain = call && (manualRegisterTargets.get(call[2]) ?? geometryLabels.get(call[2]));
      if (plain) {
        used.add(plain);
        return `${call[1]}${plain}`;
      }
      if (!usesRawLowering && call?.[2] === "AMY_UPDATE_SPRITES") {
        used.add("AMY_MANUAL_UPDATE_SPRITES");
        return `${call[1]}AMY_MANUAL_UPDATE_SPRITES`;
      }
      if (!/^\s*(?:call|jp)\s+AMY_GET_CHAR_AT\s*$/.test(entry)) return entry;
      used.add("AMY_RAW_GET_CHAR_AT");
      used.add("AMY_RAW_CALC_OFFSET");
      used.add("AMY_RAW_VPEEK_PACED");
      return entry.replace("AMY_GET_CHAR_AT", "AMY_RAW_GET_CHAR_AT");
    });
  }

  function matchLiteralAtConstantCell(chunk, index) {
    const shape = [/^\s*ld de,\$([0-9A-Fa-f]{4})\s*$/, /^\s*ld hl,\(VDP_NAME_SHADOW\)\s*$/, /^\s*add hl,de\s*$/, /^\s*ex de,hl\s*$/,
      /^\s*ld hl,([A-Za-z_][A-Za-z0-9_]*)\s*$/, /^\s*ld bc,\$([0-9A-Fa-f]{4})\s*$/, /^\s*call WRITE_VRAM\s*$/];
    const found = shape.map((pattern, step) => pattern.exec(String(chunk[index + step] ?? "")));
    if (found.some((match) => !match)) return null;
    const offset = Number.parseInt(found[0][1], 16);
    const count = Number.parseInt(found[5][1], 16);
    if (offset >= 768 || count < 1 || count > 256) return null;
    return { offset, count, source: found[4][1] };
  }

  // Known display-off window (the compiler has proved: display blanked, NMI off): the OS7
  // transfers of an ordinary statement are re-pointed at their exact fast twins.
  function rewriteDisplayOff(chunk) {
    let changed = false;
    const lines = chunk.map((entry) => {
      const call = /^(\s*)(call|jp)\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(String(entry));
      const twin = call && DISPLAY_OFF_TWINS.get(call[3]);
      if (!twin) return entry;
      used.add(twin);
      changed = true;
      return `${call[1]}${call[2]} ${twin}`;
    });
    return { lines, changed };
  }

  function noteUse(name) { used.add(name); }

  function sharePacedCopies(body) {
    if (!pacedCopyCandidates.size) return;
    const sites = [];
    for (const [index, line] of body.entries()) {
      const candidate = pacedCopyCandidates.get(line);
      if (candidate) sites.push({ index, ...candidate });
    }
    // Each call saves seven bytes. The complete shared writer costs 19 bytes.
    const share = sites.length * 7 > 19;
    for (const { index, length, replacement } of sites.reverse()) {
      if (share) body.splice(index, length + 1, ...replacement);
      else body.splice(index, 1);
    }
    if (share) used.add(sharedPacedWrite);
  }

  // Append the raw routines that the program names (statements or inline ASM).
  function finish(scanLines, romData) {
    const text = scanLines.map((entry) => String(entry)).join("\n");
    if (!used.size && !/\bAMY_(?:RAW|FAST)_/.test(text)) return;
    const wanted = new Set(used);
    for (const name of RAW_RUNTIME_NAMES) if (new RegExp(`\\b${name}\\b`).test(text)) wanted.add(name);
    const emitted = new Set();
    // Dependencies between groups (a routine that calls another one).
    const dependencies = (part) => part.lines.map((entry) => /^\s*(?:call|jp|jr)\s+(?:(?:nz|z|nc|c|po|pe|p|m)\s*,\s*)?(AMY_(?:RAW|FAST|MANUAL)_\w+)/.exec(entry)?.[1])
      .filter((name) => name && RAW_RUNTIME_NAMES.includes(name));
    for (let changed = true; changed;) {
      changed = false;
      for (const group of RAW_RUNTIME_GROUPS) {
        const first = group.findIndex((part) => wanted.has(part.name));
        if (first < 0) continue;
        for (const part of group.slice(first)) {
          for (const name of [part.name, ...dependencies(part)]) if (!wanted.has(name)) { wanted.add(name); changed = true; }
        }
      }
    }
    for (const group of RAW_RUNTIME_GROUPS) {
      const first = group.findIndex((part) => wanted.has(part.name));
      if (first < 0) continue;
      const head = group[first].name;
      romData.push(`AMY_OPTIMIZER_TIMING_BEGIN_${head}:`);
      for (const part of group.slice(first)) {
        if (emitted.has(part.name)) continue;
        emitted.add(part.name);
        romData.push(`${part.name}:`, ...part.lines);
      }
      romData.push(`AMY_OPTIMIZER_TIMING_END_${head}:`);
    }
  }

  return { compileSpecial, rewriteChunk, rewriteGuardOffCalls, rewriteDisplayOff, sharePacedCopies, finish, noteUse };
}
