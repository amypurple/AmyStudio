// Guard cost report: what the compiler inserted to protect each source line, what it costs, and
// the form that goes without it.
//
// The transpiler calls describeGuards() on the lines one statement emitted. Nothing here changes
// generated code: the report is data on the transpile result, and the listing comments are only
// added when the build asks for them (--guard-report), because a comment line between two
// instructions could hide a pair from a peephole pass.
//
// Cycles are tabulated from measurements (GearColeco test core, real OS7, NTSC, one wait cycle per
// opcode fetch), not computed: the guard inventory of 2026-12-26 and the repairs series. They are
// the cost of the protection alone, per execution of the statement.
import { RAW_STATEMENT } from "./rawFormHelpers.js";

// routine the statement calls -> the protection that comes with it
const BY_CALL = new Map([
  ["AMY_VRAM_BEGIN", { kind: "wrapper", what: "managed VRAM wrapper: VDP interrupt bit cleared and restored around the statement (two register writes)", siteBytes: 6, cycles: 503,
    helpers: ["AMY_VRAM_BEGIN", "AMY_VRAM_END", "AMY_VDP_WRITE_REG", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G01" }],
  ["AMY_VRAM_WRITE", { kind: "marker", what: "$701F marker around the two address bytes; data at the OS7 speed (39 cycles a byte)", siteBytes: 0, cycles: 12,
    helpers: ["AMY_VRAM_WRITE", "AMY_VRAM_SET_WRITE_ADDR", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 2" }],
  ["AMY_VRAM_FILL", { kind: "marker", what: "$701F marker around the two address bytes; fill at the OS7 speed (47 cycles a byte)", siteBytes: 0, cycles: 40,
    helpers: ["AMY_VRAM_FILL", "AMY_VRAM_SET_WRITE_ADDR", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 2" }],
  ["AMY_VRAM_READ", { kind: "marker", what: "$701F marker held across the OS7 read", siteBytes: 0, cycles: 103, helpers: ["AMY_VRAM_READ", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 2" }],
  ["AMY_GET_VRAM_NMI", { kind: "marker", what: "$701F marker held across the OS7 read", siteBytes: 0, cycles: 103, helpers: ["AMY_GET_VRAM_NMI", "AMY_VRAM_READ", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 2" }],
  ["AMY_PUT_FRAME", { kind: "marker", what: "$701F marker held across OS7 PUT_FRAME", siteBytes: 0, cycles: 103, helpers: ["AMY_PUT_FRAME", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 2", noRaw: true }],
  ["AMY_PUT_AT_NMI", { kind: "marker", what: "$701F marker around the two address bytes", siteBytes: 0, cycles: 116, helpers: ["AMY_PUT_AT_NMI", "AMY_VRAM_SET_WRITE_ADDR", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 2" }],
  ["AMY_VPOKE", { kind: "marker", what: "$701F marker inside the routine, trailing pad", siteBytes: 0, cycles: 90, helpers: ["AMY_VPOKE", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03" }],
  ["AMY_VPEEK", { kind: "marker", what: "$701F marker inside the routine, 40-cycle read pad", siteBytes: 0, cycles: 130, helpers: ["AMY_VPEEK", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03, G05a" }],
  ["AMY_PUT_CHAR_AT", { kind: "marker", what: "$701F marker inside the routine; cell address through OS7 CALC_OFFSET (178 cycles more)", siteBytes: 0, cycles: 90, helpers: ["AMY_PUT_CHAR_AT", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03, G08b" }],
  ["AMY_GET_CHAR_AT", { kind: "marker", what: "$701F marker inside the routine", siteBytes: 0, cycles: 90, helpers: ["AMY_GET_CHAR_AT", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03", noRaw: true }],
  ["AMY_FILL_AT", { kind: "marker", what: "$701F marker inside the routine", siteBytes: 0, cycles: 85, helpers: ["AMY_FILL_AT", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03" }],
  ["AMY_UPDATE_SPRITES", { kind: "marker", what: "$701F marker around the address, 39 cycles of pacing pads per sprite, colour byte masked", siteBytes: 0, cycles: 90, cyclesNote: "+ 39 per sprite (246 for 4, 1,338 for 32)",
    helpers: ["AMY_UPDATE_SPRITES", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03, G05a" }],
  ["AMY_UPDATE_SPRITES_PARTIAL", { kind: "marker", what: "$701F marker around the address, pad after every byte", siteBytes: 0, cycles: 90, cyclesNote: "+ 20 per sprite (170 for 4)",
    helpers: ["AMY_UPDATE_SPRITES_PARTIAL", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory G03, G05a" }],
  ["AMY_UPDATE_SPRITES_FLICKER", { kind: "marker", what: "$701F marker around the address, pacing pads per sprite", siteBytes: 0, cycles: 90, cyclesNote: "+ pads per sprite (402 for 8)",
    helpers: ["AMY_UPDATE_SPRITES_FLICKER", "AMY_RELEASE_VDP_GUARD"], measured: "guard inventory", noRaw: true }],
  ["AMY_VDP_WRITE_REG", { kind: "register", what: "VDP register write under the $701F marker", siteBytes: 0, cycles: 11, cyclesNote: "0 for register 1, measured against the plain OS7 write",
    helpers: ["AMY_VDP_WRITE_REG", "AMY_RELEASE_VDP_GUARD"], measured: "repairs, fix 1; vdp register: integration, decision a (145 cycles plain, 156 guarded)", noRaw: true, rawFor: /^vdp\s+register\b/i,
    instead: "nmi off or guard off around it gives the plain write" }],
  // A mode statement where the interrupt may be on starts with one guarded interrupt-off write
  // (every mode statement leaves the interrupt off). `nmi off` itself calls the same routine as
  // its own work, so the entry only counts for mode statements.
  ["AMY_DISABLE_NMI", { kind: "register", what: "guarded interrupt-off write in front of the mode statement (25 to 50 cycle offsets per statement lost a register write before it)", siteBytes: 3, cycles: 207,
    helpers: ["AMY_DISABLE_NMI", "AMY_VDP_WRITE_REG", "AMY_RELEASE_VDP_GUARD"], measured: "integration, decision f (mode 2 screen 1,750 to 1,957 cycles)", noRaw: true,
    onlyFor: /^(?:text\s+screen|tile\s+screen|mode\s+2\s+screen|picture\s+screen|multicolor\s+screen|bitmap\s+screen|graphics\s+mode\b)/i,
    instead: "in start-up code, after nmi off / screen off / screen on no nmi in the same routine, or inside guard off, the statement has no such write" }],
  ["AMY_SCREEN_ON_NMI_ANY", { kind: "register", what: "screen on with the NMI state tested at run time", siteBytes: 0, cycles: 30, helpers: ["AMY_SCREEN_ON_NMI_ANY"], measured: "read in the listing, not measured", noRaw: true,
    instead: "where the compiler knows NMI is off (start-up code, nmi off, guard off) the plain helper is used" }],
  ["AMY_ENABLE_NMI_ANY", { kind: "register", what: "nmi on with the NMI state tested at run time", siteBytes: 0, cycles: 30, helpers: ["AMY_ENABLE_NMI_ANY"], measured: "read in the listing, not measured", noRaw: true,
    instead: "where the compiler knows NMI is off the plain helper is used" }],
  ["AMY_WAIT_FRAMES_SAFE", { kind: "wait", what: "safe frame wait: tests the interrupt bit, 4,096-turn time-out, falls back to polling the VDP", siteBytes: 5, cycles: 107, cyclesNote: "per frame, wake-up later than halt",
    helpers: ["AMY_WAIT_FRAMES_SAFE"], measured: "guard inventory G16", noRaw: true, instead: "halt (1 byte; hangs if NMI is off)" }],
  ["AMY_PCM_START", { kind: "frame-service", what: "play pcm tests NO_NMI and holds the frame service off during its set-up", siteBytes: 0, cycles: 55, helpers: ["AMY_PCM_START"], measured: "guard inventory G14", noRaw: true }],
  ["AMY_PCM_STOP", { kind: "frame-service", what: "stop pcm tests NO_NMI", siteBytes: 0, cycles: 14, helpers: ["AMY_PCM_STOP"], measured: "guard inventory G14", noRaw: true }]
]);
// The plain OS7 route where the compiler already knows NMI is off: not a protection, but slower
// than the raw form, which is why it is listed (with guard: false).
const OS7_ROUTE = new Map([
  ["WRITE_VRAM", "OS7 WRITE_VRAM, 39 cycles a byte (raw: 23)"], ["AMY_COPY_BYTES_TO_VRAM", "OS7 WRITE_VRAM, 39 cycles a byte (raw: 23)"],
  ["FILL_VRAM", "OS7 FILL_VRAM, 47 cycles a byte (raw: 26)"], ["READ_VRAM", "OS7 READ_VRAM"], ["AMY_GET_VRAM", "OS7 READ_VRAM"],
  ["AMY_PUT_AT", "OS7 CALC_OFFSET for the cell address, 39 cycles a byte (raw: 23)"]
]);

const callOf = (entry) => /^\s*(?:call|jp)\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(String(entry))?.[1] || null;
const rawFormOf = (statement) => {
  const tail = String(statement).replace(/^(?:if\b.*?\bthen|else)\s+/i, "");
  return RAW_STATEMENT.test(tail) ? `raw ${tail}` : null;
};

// Protections found in the lines one statement emitted.
export function describeGuards(chunk, statement) {
  const found = [];
  const seen = new Set();
  const raw = rawFormOf(statement);
  const lines = chunk.map((entry) => String(entry));
  const wrapped = lines.some((entry) => callOf(entry) === "AMY_VRAM_BEGIN");
  for (let index = 0; index < lines.length; index += 1) {
    const call = callOf(lines[index]);
    const tailStatement = String(statement).replace(/^(?:if\b.*?\bthen|else)\s+/i, "");
    if (call && BY_CALL.has(call) && !seen.has(call) && (!BY_CALL.get(call).onlyFor || BY_CALL.get(call).onlyFor.test(tailStatement))) {
      seen.add(call);
      const guard = BY_CALL.get(call);
      const allowsRaw = !guard.noRaw || (guard.rawFor && guard.rawFor.test(tailStatement));
      // vdp register 1 = V where the interrupt may be on: the run-time test of the stored
      // interrupt bit is 16 bytes at the statement (22 against the 6 of the plain form).
      const registerOneTest = call === "AMY_VDP_WRITE_REG" && lines.some((entry) => /^\s*and \$20\s*$/.test(entry)) && lines.some((entry) => callOf(entry) === "WRITE_REGISTER");
      const count = lines.filter((entry) => callOf(entry) === call).length;
      found.push({
        guard: true, kind: guard.kind, routine: call, what: guard.what,
        siteBytes: registerOneTest ? 16 : guard.siteBytes, cycles: guard.cycles * (guard.kind === "wrapper" ? 1 : count),
        cyclesNote: registerOneTest ? "register 1: the stored interrupt bit is tested at run time and the plain OS7 write is used when it is off; not timed alone" : guard.cyclesNote || null, measured: guard.measured,
        helpers: guard.helpers, uses: count,
        raw: allowsRaw ? raw : null, instead: (allowsRaw && raw) ? null : guard.instead || (guard.noRaw ? null : "nmi off ... nmi on, or guard off ... guard on, around the statement")
      });
    } else if (call && OS7_ROUTE.has(call) && !seen.has(call) && !wrapped && raw) {
      seen.add(call);
      found.push({ guard: false, kind: "os7-route", routine: call, what: OS7_ROUTE.get(call), siteBytes: 0, cycles: 0, cyclesNote: null, measured: "guard inventory G08", helpers: [], uses: 1, raw, instead: null });
    }
    // play song / voice: the frame service is held off with NO_NMI around the call.
    if (/^\s*ld \(NO_NMI\),a\s*$/.test(lines[index]) && !seen.has("NO_NMI") && /^(?:if\b.*?\bthen\s+|else\s+)?(?:play\s+song|voice\s+(?:start|stop)|next\s+song)\b/i.test(statement)) {
      seen.add("NO_NMI");
      found.push({ guard: true, kind: "frame-service", routine: "NO_NMI", what: "frame service held off (NO_NMI) while the statement publishes its state", siteBytes: 10, cycles: 73, cyclesNote: null,
        measured: "guard inventory G13", helpers: [], uses: 1, raw: null, instead: null });
    }
    // copy / fill with a run-time count: a count of 0 would mean 65,536 to OS7.
    if (/^\s*j[rp] z,AMY_\w*(?:CopyVramCountZero|COPY_VRAM_COUNT_ZERO)\w*\s*$/.test(lines[index]) && !seen.has("zero")) {
      seen.add("zero");
      found.push({ guard: true, kind: "zero-count", routine: null, what: "zero-count test (OS7 would write 65,536 bytes)", siteBytes: 4, cycles: 18, cyclesNote: null, measured: "guard inventory G06", helpers: [], uses: 1, raw, instead: raw ? null : "a constant count" });
    }
  }
  return found;
}

// Listing comments for one statement (only when the build asks for them).
export function guardCommentLines(lineNumber, statement, guards) {
  return guards.filter((entry) => entry.guard).map((entry) => {
    const cost = `+${entry.siteBytes} bytes here, about ${entry.cycles} cycles${entry.cyclesNote ? ` (${entry.cyclesNote})` : ""}`;
    const way = entry.raw ? ` Without it: ${entry.raw}` : entry.instead ? ` Instead: ${entry.instead}` : " No unguarded form.";
    return `; amy guard: line ${lineNumber}: ${entry.what}; ${cost}.${way}`.replace(/\s+/g, " ");
  });
}

// Listing comments without touching the code that is assembled. A comment line between two
// instructions can keep a peephole from pairing them (measured: two adjacent wrapped copies lose
// the END/BEGIN merge, +6 bytes). So the build stays as it is, a second, commented transpile is
// made on the side, and its comments are carried over to the real listing by walking both in
// step. The result has exactly the real listing's lines, plus comment lines.
export function annotateListing(realText, commentedText, window = 24) {
  const real = String(realText).split("\n");
  const out = [];
  let pending = [];
  let position = 0;
  for (const line of String(commentedText).split("\n")) {
    if (line.startsWith("; amy guard:")) { pending.push(line); continue; }
    let found = -1;
    for (let index = position; index < real.length && index < position + window; index += 1) {
      if (real[index] === line) { found = index; break; }
    }
    if (found < 0) continue;                     // the line only exists in the commented build
    out.push(...real.slice(position, found), ...pending, real[found]);
    pending = [];
    position = found + 1;
  }
  out.push(...pending, ...real.slice(position));
  return out.join("\n");
}

function symbolSizes(symbolsText) {
  const symbols = [];
  for (const line of String(symbolsText || "").split(/\r?\n/)) {
    const match = /^([A-Za-z_.][\w.]*):?\s+equ\s+\$([0-9A-Fa-f]+)/i.exec(line);
    if (match) symbols.push([match[1], Number.parseInt(match[2], 16)]);
  }
  const code = symbols.filter(([name, address]) => address >= 0x8000 && !name.includes(".") && !/^AMY_OPTIMIZER_TIMING_/.test(name)).sort((a, b) => a[1] - b[1]);
  const sizes = new Map();
  code.forEach(([name, address], index) => {
    // Size up to the next label that is not one of the routine's own inner labels.
    const next = code.slice(index + 1).find(([other, otherAddress]) => otherAddress > address && !other.startsWith(`${name}_`));
    if (next) sizes.set(name, next[1] - address);
  });
  return sizes;
}

// Report object for the CLI and the IDE. `entries` comes from the transpile result
// ([{ line, statement, guards }]); `symbolsText` (optional) gives the size of each helper as linked.
export function buildGuardReport(entries, symbolsText = "", finalAsm = "") {
  const sizes = symbolSizes(symbolsText);
  const helperNames = new Set();
  const lines = (entries || []).map(({ line, statement, guards }) => {
    for (const guard of guards) if (guard.guard) for (const helper of guard.helpers) helperNames.add(helper);
    return { line, statement, guards };
  });
  const helpers = [...helperNames].map((name) => ({ name, bytes: sizes.get(name) ?? null })).filter((helper) => helper.bytes !== null || !symbolsText);
  // The NMI handler tests the marker when any marker routine is linked: 14 bytes, 35 cycles a frame.
  const nmiMarkerTest = helpers.some((helper) => helper.name === "AMY_RELEASE_VDP_GUARD") ? { bytes: 14, cyclesPerFrame: 35, ramBytes: 1 } : null;
  // What happens to a VBlank that arrives inside a marker (read in the final listing): the
  // release routine enters the frame handler (the frame is served late), or, with an on vblank
  // sub or 120 colours, only acknowledges it (that frame's hook and services are skipped).
  const releaseBody = /^AMY_RELEASE_VDP_GUARD:\s*\n((?:(?![A-Za-z_][A-Za-z0-9_]*:\s*$).*\n){1,16})/m.exec(String(finalAsm || ""));
  const deferredFrame = !nmiMarkerTest || !releaseBody ? null
    : /^\s*jp\s+Nmi\b/m.test(releaseBody[1]) ? "served"
    : "skipped";
  const guarded = lines.flatMap((entry) => entry.guards.filter((guard) => guard.guard));
  // Adjacent wrapped statements share one wrapper: the compiler drops the END/BEGIN pair between them.
  const wrappersReported = guarded.filter((guard) => guard.kind === "wrapper").length;
  const wrappersInCode = finalAsm ? (String(finalAsm).match(/^\s*call\s+AMY_VRAM_BEGIN\s*$/gm) || []).length : wrappersReported;
  const mergedWrappers = Math.max(0, wrappersReported - wrappersInCode);
  return {
    format: "amy-guard-report-v1",
    cyclesAre: "tabulated from measurements on the GearColeco test core (real OS7, NTSC); cost of the protection alone, per execution",
    lines,
    helpers,
    nmiMarkerTest,
    deferredFrame,
    totals: {
      guardedStatements: lines.filter((entry) => entry.guards.some((guard) => guard.guard)).length,
      mergedWrappers,
      siteBytes: guarded.reduce((total, guard) => total + guard.siteBytes, 0) - 6 * mergedWrappers,
      helperBytes: helpers.reduce((total, helper) => total + (helper.bytes || 0), 0) + (nmiMarkerTest ? nmiMarkerTest.bytes : 0),
      cyclesIfEachRunsOnce: guarded.reduce((total, guard) => total + guard.cycles, 0) - 503 * mergedWrappers,
      withRawForm: lines.filter((entry) => entry.guards.some((guard) => guard.raw)).length,
      byKind: guarded.reduce((kinds, guard) => ({ ...kinds, [guard.kind]: (kinds[guard.kind] || 0) + 1 }), {})
    }
  };
}

export function formatGuardReport(report) {
  const out = ["Guard report (protection the compiler inserted, per source line)"];
  if (!report.lines.length) out.push("  none: no statement of this program is guarded and none uses the OS7 loops where a raw form exists.");
  for (const entry of report.lines) {
    out.push(`  line ${entry.line}: ${entry.statement}`);
    for (const guard of entry.guards) {
      const cost = guard.guard ? `+${guard.siteBytes} B at the site, about ${guard.cycles} cycles${guard.cyclesNote ? ` (${guard.cyclesNote})` : ""}` : "not a guard";
      out.push(`      ${guard.kind}: ${guard.what} [${cost}]`);
      if (guard.raw) out.push(`      -> ${guard.raw}`);
      else if (guard.instead) out.push(`      -> ${guard.instead}`);
    }
  }
  if (report.helpers.length) {
    out.push("  routines linked once for these statements (whole routine, protection included):");
    for (const helper of report.helpers) out.push(`      ${helper.name}${helper.bytes === null ? "" : `  ${helper.bytes} B`}`);
    if (report.nmiMarkerTest) out.push(`      $701F test in the NMI handler  ${report.nmiMarkerTest.bytes} B, ${report.nmiMarkerTest.cyclesPerFrame} cycles every frame, ${report.nmiMarkerTest.ramBytes} RAM byte`);
    if (report.deferredFrame === "served") out.push("      a VBlank that arrives inside a marker is served when the marker is released (the release routine enters the frame handler): controllers, music, timers and the frame counter run late, not never");
    if (report.deferredFrame === "skipped") out.push("      a VBlank that arrives inside a marker is only acknowledged: this program has an on vblank sub or 120 colours, whose handler may write to the VDP, so that frame's hook and services are skipped");
  }
  const totals = report.totals;
  out.push(`  totals: ${totals.guardedStatements} guarded statement(s), ${totals.siteBytes} B at the sites, ${totals.helperBytes} B in routines linked once, about ${totals.cyclesIfEachRunsOnce} cycles of protection if each runs once; ${totals.withRawForm} line(s) have a raw form.`);
  if (totals.mergedWrappers) out.push(`  ${totals.mergedWrappers} wrapper(s) are shared with the statement that follows (END/BEGIN pair dropped): the totals count them once.`);
  out.push(`  cycles: ${report.cyclesAre}.`);
  return out.join("\n");
}
