// Amy diagnostics: one place that turns the compiler core's raw messages into
// coded, located diagnostics in two voices, applies the programmer's "quiet"
// choices, and adds the source-only beginner checks.
//
// The core keeps producing its messages; nothing here touches generated code.

import { DIAGNOSTIC_CATALOG, getDiagnosticInfo, isDiagnosticCode } from "./diagnosticCatalog.js";
import { RAW_STATEMENT } from "./rawFormHelpers.js";
import { explainAssemblerError, explainTranspileError, listStatementLines, splitSourceLines } from "./beginnerHints.js";
import { lintAmySource } from "./sourceLint.js";

export { DIAGNOSTIC_CATALOG, getDiagnosticInfo, isDiagnosticCode, explainAssemblerError, explainTranspileError };

const CODE_LIST = "[BM][0-9]{3}(?:\\s*,\\s*[BM][0-9]{3})*";
const PROJECT_QUIET = new RegExp(`^quiet\\s+(${CODE_LIST})$`, "i");
const VOICE_SWITCH = /^(hints|notes)\s+(on|off)$/i;
const LINE_QUIET = new RegExp(`'\\s*quiet\\s+(${CODE_LIST}|all)\\b`, "i");

function defaultStrip(rawLine) {
  const text = String(rawLine || "");
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '"') inString = !inString;
    else if (!inString && ch === "'") return text.slice(0, index).trimEnd();
  }
  return text;
}

function commentOf(rawLine) {
  const text = String(rawLine || "");
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '"') inString = !inString;
    else if (!inString && ch === "'") return text.slice(index);
  }
  return "";
}

function parseCodes(text) {
  return String(text || "").split(",").map((code) => code.trim().toUpperCase()).filter(isDiagnosticCode);
}

// Reads the quiet choices written in the source.
//   quiet B206, M102        project-wide, a statement on its own line
//   hints off / notes off   a whole voice, project-wide
//   display off  ' quiet M102     this line only (trailing comment)
//   ' quiet M102            comment-only line: applies to the next statement
// `source` is the text handed to the compiler core: the project statements are
// blanked there (they emit nothing), so line numbers do not move.
export function readQuietDirectives(sourceText, stripComment = defaultStrip) {
  const lines = splitSourceLines(sourceText);
  const project = new Set();
  const perLine = new Map();
  let hints = true;
  let notes = true;
  let changed = false;
  let pending = null;
  let inAsm = false;
  const out = lines.map((raw, index) => {
    const code = stripComment(raw).trim();
    if (inAsm) {
      if (/^\}/.test(code)) inAsm = false;
      return raw;
    }
    if (/^(?:timed\s+)?asm\b[^{]*\{/i.test(code) && !/\}\s*$/.test(code)) inAsm = true;
    const lineQuiet = commentOf(raw).match(LINE_QUIET);
    const codes = lineQuiet ? (/^all$/i.test(lineQuiet[1]) ? ["ALL"] : parseCodes(lineQuiet[1])) : null;
    if (!code) {
      if (codes) pending = [...(pending || []), ...codes];
      return raw;
    }
    const target = new Set([...(pending || []), ...(codes || [])]);
    pending = null;
    if (target.size) perLine.set(index + 1, target);
    const projectQuiet = code.match(PROJECT_QUIET);
    if (projectQuiet) {
      for (const entry of parseCodes(projectQuiet[1])) project.add(entry);
      changed = true;
      return "";
    }
    const voice = code.match(VOICE_SWITCH);
    if (voice) {
      if (/^hints$/i.test(voice[1])) hints = /^on$/i.test(voice[2]);
      else notes = /^on$/i.test(voice[2]);
      changed = true;
      return "";
    }
    return raw;
  });
  return { project, perLine, hints, notes, source: changed ? out.join("\n") : String(sourceText || "") };
}

// ---------------------------------------------------------------------------
// Existing core warnings -> coded diagnostics.

const UPLOAD_STATEMENT = /^(?:define\s+(?:chars|colors)\b|copy\b.*\bto\s+vram\.|fill\b.*\bto\s+vram\.|decompress\b|upload\s+picture\b|load\s+default\s+ascii\b|cls\b|print\b|put\b|fill\b|merge\b|load\s+mode\s+2\b|set\s+text\s+colors\b|vpoke\b|[A-Za-z_]\w*$)/i;

function firstLineAfter(statements, after, pattern) {
  return statements.find((entry) => entry.number > after && pattern.test(entry.text)) || null;
}

function isHideUploadShow(statements, offLine, onLine) {
  if (!offLine || !onLine) return false;
  return statements.some((entry) => entry.number > offLine && entry.number < onLine && UPLOAD_STATEMENT.test(entry.text));
}

function translateCoreWarning(text, statements) {
  let match;

  if ((match = text.match(/^(.+?) supersedes earlier (.+?) \(line (\d+)\) for the same VDP register 1 setting category/i))) {
    const later = match[1];
    const earlier = match[2];
    const earlierLine = Number(match[3]);
    const laterEntry = firstLineAfter(statements, earlierLine, new RegExp(`^${later.replace(/\s+/g, "\\s+")}\\b`, "i"));
    // Hide, upload, show: both writes are wanted and both are emitted.
    if (/^(?:display|screen) on/i.test(later) && /^(?:display|screen) off/i.test(earlier)
        && isHideUploadShow(statements, earlierLine, laterEntry?.number)) return null;
    return {
      code: "M103", line: laterEntry?.number || earlierLine,
      message: `"${later}"${laterEntry ? ` (line ${laterEntry.number})` : ""} replaces "${earlier}" (line ${earlierLine}) with nothing between them that needed the first setting. Both are kept in the ROM; delete the first one if it is a leftover.`,
      detail: text
    };
  }

  if ((match = text.match(/^display on only enables the display bit here; NMI remains disabled.*?(?:after (.+?) \(line (\d+)\))?\./i))) {
    const modeLine = match[2] ? Number(match[2]) : 0;
    const entry = firstLineAfter(statements, modeLine, /^display\s+on$/i);
    return {
      code: "M101", line: entry?.number || modeLine,
      message: `"display on"${entry ? ` (line ${entry.number})` : ""} shows the picture but leaves the VBlank interrupt off${match[1] ? `, as ${match[1]} (line ${modeLine}) left it` : ""}: the joystick is not refreshed, timers and OS7 sound do not run, and wait falls back to polling. Write "screen on" to get the picture and the interrupt together; keep "display on" if that is what you want.`,
      detail: text
    };
  }

  if (/^display off only disables the display bit here; NMI remains enabled/i.test(text)) {
    const entries = statements.filter((entry) => /^display\s+off(?:\s+quiet)?$/i.test(entry.text));
    // Deliberate when something is uploaded before the picture comes back.
    const deliberate = entries.length && entries.every((entry) => {
      const on = firstLineAfter(statements, entry.number, /^(?:display|screen)\s+on\b/i);
      return on && isHideUploadShow(statements, entry.number, on.number);
    });
    if (deliberate) return null;
    return {
      code: "M102", line: entries[0]?.number || 0,
      message: `"display off"${entries[0] ? ` (line ${entries[0].number})` : ""} blanks the picture and leaves the VBlank interrupt running (music, timers and the joystick keep working). That is the right choice for loading with sound; write "screen off" if you meant to stop the interrupt as well.`,
      detail: text
    };
  }

  if ((match = text.match(/^(.+?) resets VDP register 1 to its mode baseline and may override earlier R1 modifiers \((.+?)\); if you want/i))) {
    const mode = match[1];
    const earlier = match[2];
    const firstEarlierLine = Number(earlier.match(/line (\d+)/)?.[1] || 0);
    const entry = firstLineAfter(statements, firstEarlierLine, new RegExp(`^${mode.replace(/\s+/g, "\\s+")}\\b`, "i"));
    return {
      code: "B209", line: entry?.number || firstEarlierLine,
      message: `"${mode}"${entry ? ` (line ${entry.number})` : ""} sets the screen up from scratch: picture off, sprites back to small. What came before it is undone: ${earlier}. Put those lines after "${mode}", or delete them if they are leftovers.`,
      example: mode,
      detail: text
    };
  }

  if ((match = text.match(/^(.+?) makes earlier pure R1 modifiers redundant in this straight-line flow \((.+?)\), so they are omitted/i))) {
    const firstEarlierLine = Number(match[2].match(/line (\d+)/)?.[1] || 0);
    return {
      code: "M104", line: firstEarlierLine,
      message: `No code is generated for ${match[2]}: "${match[1]}" follows with nothing in between that could observe them, and it rewrites VDP register 1 completely.`,
      detail: text
    };
  }
  if ((match = text.match(/^Earlier pure R1 modifiers \((.+?)\) collectively return to the active mode baseline/i))) {
    return {
      code: "M104", line: Number(match[1].match(/line (\d+)/)?.[1] || 0),
      message: `No code is generated for ${match[1]}: together they put VDP register 1 back to the value it already had.`,
      detail: text
    };
  }

  if (/^PCM advances during wait/i.test(text)) {
    return { code: "M105", line: 0, message: text, detail: null };
  }
  if ((match = text.match(/^line (\d+): (.+ controls a decision after a call to .+)$/i))) {
    return { code: "M106", line: Number(match[1]), message: match[2], detail: null };
  }
  if (/^Only \d+ byte\(s\) remain below the initial OS7 stack pointer/i.test(text)) {
    return { code: "M107", line: 0, message: text, detail: null };
  }
  if (/does not close an explicit subroutine and was ignored/i.test(text)) {
    const entry = statements.find((candidate) => /^end\s+sub$/i.test(candidate.text));
    return { code: "M108", line: entry?.number || 0, message: text, detail: null };
  }
  if ((match = text.match(/^line (\d+): (VRAM fill adds a runtime offset.+)$/i))) {
    return { code: "M109", line: Number(match[1]), message: match[2], detail: null };
  }
  // Machine-level contract: a read of the joystick that nothing can refresh.
  if ((match = text.match(/^line (\d+): (joypad\(\) and keypad\(\) are refreshed by the frame handler, but this program never turns the VDP interrupt on.+)$/i))) {
    return {
      code: "B210", line: Number(match[1]),
      message: "The joystick is read here, but it will never change: the console refreshes it once per picture, and that only happens after \"screen on\". Write \"screen on\" where the screen is ready (not \"display on\" or \"screen on no nmi\").",
      example: "screen on",
      detail: match[2]
    };
  }
  match = text.match(/\bline (\d+)\b/i);
  return { code: "M199", line: match ? Number(match[1]) : 0, message: text, detail: null };
}

// Notes of the machine-level forms (machineContract.js) -> coded diagnostics.
// A note that is not recognized keeps its text under M299, so a reworded note
// shows up as a gap in the table instead of disappearing.
const MACHINE_NOTE_PATTERNS = [
  ["M201", /^startup skips /i],
  ["M202", /^on nmi \S+ raw \(line (\d+)\):/i],
  ["M203", /^on vblank \S+ saving .*?\(line (\d+)\):/i],
  ["M204", /^controllers manual\b/i],
  ["M205", /^line (\d+): '(?:poll controllers|service vblank|service sound)' runs work that the frame handler also does/i],
  ["M206", /^line (\d+): \d+ statement\(s\) .*are compiled with the VDP guard/i],
  ["M207", /^line (\d+): raw forms: /i],
  ["M208", /^pcm manual \(line (\d+)\):/i]
];

function translateMachineNote(text, statements) {
  for (const [code, pattern] of MACHINE_NOTE_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    let line = match[1] ? Number(match[1]) : 0;
    if (!line && code === "M201") line = statements.find((entry) => /^startup\s+(?:minimal|skip)\b/i.test(entry.text))?.number || 0;
    if (!line && code === "M204") line = statements.find((entry) => /^controllers\s+manual$/i.test(entry.text))?.number || 0;
    // The note already names its line where it has one; do not print it twice.
    const message = text.replace(/^line \d+: /i, "");
    return { code, line, message, detail: null, severity: "note" };
  }
  const match = text.match(/\bline (\d+)\b/i);
  return { code: "M299", line: match ? Number(match[1]) : 0, message: text, detail: null, severity: "note" };
}

// Refusals of the machine-level forms -> error codes. Returns null for any
// other error.
const MACHINE_ERROR_PATTERNS = [
  ["M301", /startup skip (?:interrupts cannot|needs a list)|unknown start-up step|cannot be used with 'startup skip video'/i],
  ["M303", /\bon vblank \S+ saving:|saving list/i],
  ["M302", /\bon nmi \S+ raw\b|Expected 'on nmi SubName raw'|from the NMI handler while it waits|'wait' sees a new frame through NMI_FLAG/i],
  ["M304", /^(?:Line \d+: )?controllers manual:|with 'controllers manual' nothing refreshes/i],
  ["M305", /\bvdp register (?:needs|value)|poll vdp status into needs/i],
  ["M306", /is a whole-program declaration and must be written at top level|is an OS7 cartridge form and is not available|needs the OS7 cartridge runtime and is not available/i],
  // Raw forms (rawFormHelpers.js, scrollHelpers.js, raycastHelpers.js, transpileAmyCore.js).
  ["M310", /\bpaced after N is available for|\braw vdp register takes no paced clause|\braw flush vram paced after N needs a byte count/i],
  ["M307", /\braw has no unguarded form for this statement/i],
  ["M308", /\braw fill needs a count from|\braw put char needs a column from/i],
  ["M309", /\braw update sprites sends the table in its own order/i],
  ["M311", /\bUse either draw columns or raw draw columns in one cartridge/i],
  ["M312", /\bpcm manual is a declaration|\bpump pcm (?:needs|takes) a count of byte pairs/i],
  ["M313", /\binline ASM: '(?:cond|endc|end)' is not carried out by the assembler/i]
];

export function machineErrorCode(log) {
  const text = String(log || "");
  for (const [code, pattern] of MACHINE_ERROR_PATTERNS) if (pattern.test(text)) return code;
  return null;
}

export function formatDiagnostic(diagnostic) {
  const where = diagnostic.line ? `line ${diagnostic.line}: ` : "";
  const example = diagnostic.example ? ` Did you mean: ${diagnostic.example}` : "";
  return `${where}${diagnostic.message}${example} [${diagnostic.code}]`;
}

function normalizeOptions(options = {}) {
  const quiet = new Set();
  for (const entry of [].concat(options.quiet || [])) {
    for (const code of String(entry || "").split(",")) {
      if (isDiagnosticCode(code)) quiet.add(code.trim().toUpperCase());
    }
  }
  return { quiet, hints: options.hints !== false, notes: options.notes !== false };
}

// Called once per successful or failed transpile. Returns the same result
// object shape, with:
//   warnings     strings, one per diagnostic kept, each ending in its [code]
//   diagnostics  [{ severity, code, voice, level, line, message, example, detail }]
//   log          the error with its hint, or the summary with the kept warnings
export function applyAmyDiagnostics(sourceText, result, { stripComment = defaultStrip, options = {}, quietState = null } = {}) {
  if (!result || typeof result !== "object") return result;
  if (result.ok === false) {
    // A refusal of a machine-level form speaks for itself, in the machine voice.
    const machineCode = machineErrorCode(result.log);
    if (machineCode) {
      const text = String(result.log || "").trim();
      const line = Number(text.match(/^Line (\d+):/i)?.[1] || 0);
      return {
        ...result, rawLog: result.log, log: `${text} [${machineCode}]`,
        diagnostics: [{ severity: "error", code: machineCode, voice: "note", level: "machine", line, message: text.replace(/^Line \d+:\s*/i, ""), example: null, detail: null }]
      };
    }
    const explained = explainTranspileError(result.log, sourceText, { stripComment });
    if (!explained) return result;
    return { ...result, rawLog: result.log, log: explained.log, diagnostics: [explained.diagnostic] };
  }
  if (!Array.isArray(result.warnings) && !Array.isArray(result.notes)) return result;
  const quiet = quietState || readQuietDirectives(sourceText, stripComment);
  const cli = normalizeOptions(options);
  const statements = listStatementLines(sourceText, stripComment);

  const diagnostics = [];
  for (const text of result.warnings || []) {
    const translated = translateCoreWarning(String(text), statements);
    if (translated) diagnostics.push(translated);
  }
  for (const text of result.notes || []) diagnostics.push(translateMachineNote(String(text), statements));
  let lintHints = [];
  try {
    lintHints = lintAmySource(sourceText, { stripComment, machine: describeMachineLevelSource(statements) });
  } catch {
    lintHints = [];
  }
  diagnostics.push(...lintHints);
  // The beginner hint B209 and the machine note M104 can describe the same
  // statements; keep the plain one and carry the precise one as its detail.
  for (const hint of diagnostics.filter((entry) => entry.code === "B209")) {
    const list = hint.message.match(/undone: (.+?)\. Put those/)?.[1];
    const twin = diagnostics.findIndex((entry) => entry.code === "M104" && list && entry.message.includes(list));
    if (twin >= 0) {
      hint.detail = `${hint.detail} ${diagnostics[twin].detail}`;
      diagnostics.splice(twin, 1);
    }
  }

  const kept = [];
  const seen = new Set();
  for (const diagnostic of diagnostics) {
    const info = getDiagnosticInfo(diagnostic.code) || { voice: "note", level: "machine" };
    if (info.voice === "hint" && !(quiet.hints && cli.hints)) continue;
    if (info.voice === "note" && !(quiet.notes && cli.notes)) continue;
    if (quiet.project.has(diagnostic.code) || cli.quiet.has(diagnostic.code)) continue;
    const lineQuiet = diagnostic.line ? quiet.perLine.get(diagnostic.line) : null;
    if (lineQuiet && (lineQuiet.has(diagnostic.code) || lineQuiet.has("ALL"))) continue;
    const key = `${diagnostic.code}:${diagnostic.line}:${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      severity: diagnostic.severity || "warning", code: diagnostic.code, voice: info.voice, level: info.level,
      line: diagnostic.line || 0, message: diagnostic.message,
      example: diagnostic.example || null, detail: diagnostic.detail || null
    });
  }
  // Hints first, then machine warnings, then the informational notes.
  const rank = (entry) => (entry.voice === "hint" ? 0 : entry.severity === "note" ? 2 : 1);
  kept.sort((a, b) => rank(a) - rank(b) || a.line - b.line);

  const isNote = (entry) => entry.severity === "note";
  const warnings = kept.filter((entry) => !isNote(entry)).map(formatDiagnostic);
  const notes = kept.filter(isNote).map(formatDiagnostic);
  let log = String(result.log || "");
  for (const heading of ["\n\nWarnings:\n", "\n\nNotes:\n"]) {
    const marker = log.indexOf(heading);
    if (marker >= 0) log = log.slice(0, marker);
  }
  const hintLines = kept.filter((entry) => entry.voice === "hint").map((entry) => `- ${formatDiagnostic(entry)}`);
  const warningLines = kept.filter((entry) => entry.voice === "note" && !isNote(entry)).map((entry) => `- ${formatDiagnostic(entry)}`);
  if (hintLines.length) log += `\n\nHints:\n${hintLines.join("\n")}`;
  if (warningLines.length) log += `\n\nWarnings:\n${warningLines.join("\n")}`;
  if (notes.length) log += `\n\nNotes:\n${notes.map((entry) => `- ${entry}`).join("\n")}`;
  const { notes: _coreNotes, ...rest } = result;
  return { ...rest, warnings, ...(notes.length || Array.isArray(result.notes) ? { notes } : {}), diagnostics: kept, log };
}

// What the source-only checks need to know about machine-level forms: a
// program that owns the frame timing is not given beginner advice about it.
export function describeMachineLevelSource(statements) {
  const has = (pattern) => statements.some((entry) => pattern.test(entry.text));
  return {
    ownsNmi: has(/^on\s+nmi\s+[A-Za-z_]\w*\s+raw$/i),
    savingHook: has(/^on\s+vblank\s+[A-Za-z_]\w*\s+saving\b/i),
    controllersManual: has(/^controllers\s+manual$/i),
    startupSkip: has(/^startup\s+(?:minimal|skip\b)/i),
    servesItself: has(/(?:^|\bthen\s+|\belse\s+)(?:service\s+(?:vblank|sound)|poll\s+controllers)$/i),
    pollsStatus: has(/(?:^|\bthen\s+|\belse\s+)poll\s+vdp\s+status\b/i),
    writesRegisters: has(/(?:^|\bthen\s+|\belse\s+)(?:raw\s+)?vdp\s+register\b/i),
    // Raw forms: `raw <statement>`, a `guard off` region, a manual PCM pump.
    rawForms: has(new RegExp(`(?:^|\\bthen\\s+|\\belse\\s+)raw\\s+${RAW_STATEMENT.source.replace(/^\^/, "")}`, "i")) || has(/^guard\s+off$/i),
    pcmManual: has(/^pcm\s+manual$/i) || has(/(?:^|\bthen\s+|\belse\s+)pump\s+pcm\b/i)
  };
}
