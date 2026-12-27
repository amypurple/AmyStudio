// Stable diagnostic codes for the Amy compiler.
//
// Two voices:
//   hint  (B###)  plain words for a first-day programmer: talks about the
//                 screen, the joystick and the line to change.
//   note  (M###)  precise machine wording for people who know the VDP, the
//                 NMI and the memory map.
//
// A code never changes meaning. Retire a code instead of reusing it.
// `level` is the rung of the ladder the diagnostic mostly concerns
// (beginner / game / machine); it is documentation, not behaviour.
//
// B1## are attached to compile errors (the build stops).
// B2## and M1## are warnings (the build succeeds). M2## are informational
// notes of the machine-level forms: they state which automatic work the
// programmer has taken over. Warnings and notes can be silenced per line
// (`' quiet B205`), per project (`quiet B205`) or from the CLI (`--quiet B205`).
// M3## name the refusals of the machine-level forms (errors; not silenceable).

export const DIAGNOSTIC_CATALOG = Object.freeze([
  // --- beginner hints attached to errors -----------------------------------
  { code: "B101", voice: "hint", level: "beginner", severity: "error", title: "print without a screen position" },
  { code: "B102", voice: "hint", level: "beginner", severity: "error", title: "BASIC line number" },
  { code: "B103", voice: "hint", level: "beginner", severity: "error", title: "let is not needed" },
  { code: "B104", voice: "hint", level: "beginner", severity: "error", title: "variable used before it was declared" },
  { code: "B105", voice: "hint", level: "beginner", severity: "error", title: "block opened and never closed" },
  { code: "B106", voice: "hint", level: "beginner", severity: "error", title: "name is an Amy word" },
  { code: "B107", voice: "hint", level: "beginner", severity: "error", title: "no string variables" },
  { code: "B108", voice: "hint", level: "beginner", severity: "error", title: "dim / array declaration" },
  { code: "B109", voice: "hint", level: "beginner", severity: "error", title: "input: there is no keyboard" },
  { code: "B110", voice: "hint", level: "beginner", severity: "error", title: "rnd is spelled random" },
  { code: "B111", voice: "hint", level: "beginner", severity: "error", title: "poke / peek spelling" },
  { code: "B112", voice: "hint", level: "beginner", severity: "error", title: "sprite statement spelling" },
  { code: "B113", voice: "hint", level: "beginner", severity: "error", title: "locate / tab: the position goes in print at" },
  { code: "B114", voice: "hint", level: "beginner", severity: "error", title: "one statement per line" },
  { code: "B115", voice: "hint", level: "beginner", severity: "error", title: "sound statement spelling" },
  { code: "B116", voice: "hint", level: "beginner", severity: "error", title: "text needs double quotes" },
  { code: "B117", voice: "hint", level: "beginner", severity: "error", title: "joystick spelling" },
  { code: "B118", voice: "hint", level: "beginner", severity: "error", title: "if needs then" },
  { code: "B119", voice: "hint", level: "beginner", severity: "error", title: "array index outside the array" },
  { code: "B120", voice: "hint", level: "beginner", severity: "error", title: "gosub / call: call a sub by its name" },
  { code: "B121", voice: "hint", level: "beginner", severity: "error", title: "print items are separated by commas" },
  { code: "B122", voice: "hint", level: "beginner", severity: "error", title: "old block ending (endif, wend, next without for)" },
  { code: "B123", voice: "hint", level: "beginner", severity: "error", title: "type name from another language" },
  { code: "B124", voice: "hint", level: "beginner", severity: "error", title: "screen mode / colour statement from another BASIC" },
  { code: "B125", voice: "hint", level: "beginner", severity: "error", title: "wait spelling" },
  { code: "B126", voice: "hint", level: "beginner", severity: "error", title: "operator from another language" },
  { code: "B127", voice: "hint", level: "beginner", severity: "error", title: "data / read from BASIC" },
  { code: "B128", voice: "hint", level: "beginner", severity: "error", title: "declaration after the first statement" },
  { code: "B129", voice: "hint", level: "beginner", severity: "error", title: "jump or call to a name that does not exist" },
  { code: "B130", voice: "hint", level: "beginner", severity: "error", title: "comment spelling (rem)" },
  { code: "B131", voice: "hint", level: "beginner", severity: "error", title: "something Amy did not understand inside a line" },
  { code: "B132", voice: "hint", level: "beginner", severity: "error", title: "name used twice" },
  { code: "B133", voice: "hint", level: "machine", severity: "error", title: "pinned address before aligned data" },
  { code: "B134", voice: "hint", level: "beginner", severity: "error", title: "beep cannot be heard next to the OS7 sound engine" },
  { code: "B135", voice: "hint", level: "beginner", severity: "error", title: "unknown statement, close to a known one" },
  { code: "B136", voice: "hint", level: "beginner", severity: "error", title: "else with a statement on the same line" },

  // --- beginner hints on programs that compile (silent failures) -----------
  { code: "B201", voice: "hint", level: "beginner", severity: "warning", title: "play sound / play song with no sound table: silence" },
  { code: "B202", voice: "hint", level: "beginner", severity: "warning", title: "the screen is never switched on" },
  { code: "B203", voice: "hint", level: "beginner", severity: "warning", title: "position outside the 32 x 24 screen" },
  { code: "B204", voice: "hint", level: "beginner", severity: "warning", title: "more than 32 sprites" },
  { code: "B205", voice: "hint", level: "beginner", severity: "warning", title: "main loop draws and never waits" },
  { code: "B206", voice: "hint", level: "game", severity: "warning", title: "text in the columns a TV may hide" },
  { code: "B207", voice: "hint", level: "beginner", severity: "warning", title: "more characters than the table or the data holds" },
  { code: "B208", voice: "hint", level: "beginner", severity: "warning", title: "number too large for the variable" },
  { code: "B209", voice: "hint", level: "game", severity: "warning", title: "screen statements before the screen mode are undone" },
  { code: "B210", voice: "hint", level: "beginner", severity: "warning", title: "joystick read in a program that never refreshes it" },
  { code: "B211", voice: "hint", level: "beginner", severity: "warning", title: "raw or guard off in a program that never makes a safe moment for it" },

  // --- machine notes (existing warnings, now coded) -------------------------
  { code: "M101", voice: "note", level: "machine", severity: "warning", title: "display on leaves the VBlank interrupt off" },
  { code: "M102", voice: "note", level: "machine", severity: "warning", title: "display off leaves the VBlank interrupt on" },
  { code: "M103", voice: "note", level: "machine", severity: "warning", title: "R1 setting replaced by a later one in straight-line code" },
  { code: "M104", voice: "note", level: "machine", severity: "warning", title: "R1 modifiers that cancel out are not emitted" },
  { code: "M105", voice: "note", level: "machine", severity: "warning", title: "PCM pauses during input, pause and menu waits" },
  { code: "M106", voice: "note", level: "machine", severity: "warning", title: "global read after a call that may write it" },
  { code: "M107", voice: "note", level: "machine", severity: "warning", title: "stack headroom below the advisory budget" },
  { code: "M108", voice: "note", level: "machine", severity: "warning", title: "end sub without an open sub was ignored" },
  { code: "M109", voice: "note", level: "machine", severity: "warning", title: "VRAM text statement advisory" },
  { code: "M199", voice: "note", level: "machine", severity: "warning", title: "uncatalogued compiler warning" },

  // --- machine-level forms: what the programmer has taken over (notes) ------
  { code: "M201", voice: "note", level: "machine", severity: "note", title: "startup skip: the start-up steps that are not emitted" },
  { code: "M202", voice: "note", level: "machine", severity: "note", title: "on nmi raw: the handler's duties and the services now off" },
  { code: "M203", voice: "note", level: "machine", severity: "note", title: "on vblank saving: the registers saved around the hook" },
  { code: "M204", voice: "note", level: "machine", severity: "note", title: "controllers manual: the handler no longer polls" },
  { code: "M205", voice: "note", level: "machine", severity: "note", title: "service or poll statement where the frame handler may also run" },
  { code: "M206", voice: "note", level: "machine", severity: "note", title: "statements compiled with the VDP guard in a program that keeps the interrupt off" },
  { code: "M207", voice: "note", level: "machine", severity: "note", title: "raw forms and guard off regions: what is no longer protected, and what the programmer guarantees" },
  { code: "M208", voice: "note", level: "machine", severity: "note", title: "pcm manual: wait no longer feeds the PCM clip" },
  { code: "M299", voice: "note", level: "machine", severity: "note", title: "uncatalogued compiler note" },

  // --- machine-level forms: refusals (errors) -------------------------------
  { code: "M301", voice: "note", level: "machine", severity: "error", title: "startup skip: step that cannot be skipped, or unknown step" },
  { code: "M302", voice: "note", level: "machine", severity: "error", title: "on nmi raw: handler form, or a feature that needs the generated handler" },
  { code: "M303", voice: "note", level: "machine", severity: "error", title: "on vblank saving: register list" },
  { code: "M304", voice: "note", level: "machine", severity: "error", title: "controllers manual: nothing polls, or an input wait cannot be served" },
  { code: "M305", voice: "note", level: "machine", severity: "error", title: "vdp register / poll vdp status: operand" },
  { code: "M306", voice: "note", level: "machine", severity: "error", title: "machine-level form in the wrong place or on the wrong target" },
  { code: "M307", voice: "note", level: "machine", severity: "error", title: "raw: the statement has no unguarded form" },
  { code: "M308", voice: "note", level: "machine", severity: "error", title: "raw: operand out of range (the raw form does no run-time check)" },
  { code: "M309", voice: "note", level: "machine", severity: "error", title: "raw update sprites with sprites flicker" },
  { code: "M310", voice: "note", level: "machine", severity: "error", title: "paced clause where it has no meaning" },
  { code: "M311", voice: "note", level: "machine", severity: "error", title: "draw columns and raw draw columns in one cartridge" },
  { code: "M312", voice: "note", level: "machine", severity: "error", title: "pcm manual / pump pcm: place or count" },
  { code: "M313", voice: "note", level: "machine", severity: "error", title: "inline ASM directive that the assembler would skip without a message (cond, endc, end)" }
]);

const BY_CODE = new Map(DIAGNOSTIC_CATALOG.map((entry) => [entry.code, entry]));

export function getDiagnosticInfo(code) {
  return BY_CODE.get(String(code || "").toUpperCase()) || null;
}

export function isDiagnosticCode(text) {
  return /^[BM][0-9]{3}$/i.test(String(text || "").trim());
}
