// Mistakes a first-day Amy programmer makes, mostly habits from 1980s BASIC.
// Shared by tools/test-beginner-hints.mjs (every case must report the listed
// code and line, and the suggested correction must compile) and by
// tools/report-beginner-hints.mjs (prints the message table for the docs).
//
// source   the program as the beginner typed it
// code     the hint code that must be reported
// line     the 1-based line the diagnostic must point at
// fixups   optional [from, to] text replacements the correction also needs
//          elsewhere in the program (for example the goto of a renamed label)
// noFix    true when the hint cannot offer a line to copy
// insertAfterLine  for a missing block ending: where the suggested ending
//          goes (the hint cannot know; by default the test appends it)

const H = "text screen\nscreen on\n";

export const BEGINNER_ERROR_CASES = [
  { id: "print-text", habit: 'print "HI"', source: `${H}print "HI"\n`, code: "B101", line: 3 },
  { id: "print-variable", habit: "print V", source: `u8 V = 3\n${H}print V\n`, code: "B101", line: 4 },
  { id: "print-brackets", habit: 'print("HI")', source: `${H}print("HI")\n`, code: "B101", line: 3 },
  { id: "print-question-mark", habit: '? "HI"', source: `${H}? "HI"\n`, code: "B101", line: 3 },
  { id: "print-chr", habit: "chr$(65)", source: `${H}print at 2,2, chr$(65)\n`, code: "B101", line: 3 },
  { id: "line-numbers", habit: "10 PRINT ...", source: `10 text screen\n20 screen on\n`, code: "B102", line: 1, fixups: [["20 screen on", "screen on"]] },
  { id: "goto-line-number", habit: "goto 10", source: `${H}goto 10\n`, code: "B102", line: 3 },
  { id: "let", habit: "let X = 5", source: `u8 X\n${H}let X = 5\n`, code: "B103", line: 4 },
  { id: "let-undeclared", habit: "let X = 5 (no declaration)", source: `${H}let X = 5\n`, code: "B103", line: 3 },
  { id: "undeclared-variable", habit: "X = 5 with no declaration", source: `${H}X = 5\n`, code: "B104", line: 3 },
  { id: "undeclared-for-variable", habit: "for I = 1 to 10 with no declaration", source: `${H}for I = 1 to 10\n  wait\nnext I\n`, code: "B104", line: 3 },
  { id: "undeclared-in-expression", habit: "V = Q + 1, Q unknown", source: `u8 V\n${H}V = Q + 1\n`, code: "B104", line: 4 },
  { id: "missing-end-if", habit: "if ... then with no end if", source: `u8 X = 5\n${H}if X = 5 then\n  print at 2,2, "Y"\nwait\n`, code: "B105", line: 4 },
  { id: "missing-next", habit: "for with no next", source: `u8 I\n${H}for I = 1 to 10\n  print at 2,2, I\n`, code: "B105", line: 4 },
  { id: "missing-end-while", habit: "while with no end while", source: `u8 X\n${H}while X < 3\n  X += 1\n`, code: "B105", line: 4 },
  { id: "missing-loop", habit: "do with no loop", source: `u8 X\n${H}do\n  X += 1\n  wait\n`, code: "B105", line: 4 },
  { id: "missing-end-sub", habit: "sub with no end sub", source: `sub Draw:\n  wait\n${H}Draw\n`, code: "B105", line: 1, stage: "assemble", insertAfterLine: 2 },
  { id: "label-named-loop", habit: "loop: as a label", source: `${H}loop:\n  wait\n  goto loop\n`, code: "B106", line: 3, fixups: [["goto loop", ""]] },
  { id: "label-named-play", habit: "play: as a label", source: `${H}play:\n  wait\n  goto play\n`, code: "B106", line: 3, fixups: [["goto play", ""]] },
  { id: "sub-named-update", habit: "sub Update:", source: `sub Update:\n  wait\nend sub\n${H}`, code: "B106", line: 1 },
  { id: "string-variable", habit: 'A$ = "HELLO"', source: `${H}A$ = "HELLO"\n`, code: "B107", line: 3 },
  { id: "dim-array", habit: "dim A(10)", source: `dim A(10)\n${H}`, code: "B108", line: 1 },
  { id: "dim-as", habit: "dim X as integer", source: `dim X as integer\n${H}`, code: "B108", line: 1 },
  { id: "input", habit: "input N", source: `u8 N\n${H}input N\n`, code: "B109", line: 4 },
  { id: "inkey", habit: "K = inkey$", source: `u8 K\n${H}K = inkey$\n`, code: "B109", line: 4, stage: "assemble" },
  { id: "rnd", habit: "X = rnd(10)", source: `u8 X\n${H}X = rnd(10)\n`, code: "B110", line: 4 },
  { id: "int-rnd", habit: "X = int(rnd(1) * 6) + 1", source: `u8 X\n${H}X = int(rnd(1) * 6) + 1\n`, code: "B110", line: 4 },
  { id: "randomize", habit: "randomize", source: `${H}randomize\n`, code: "B110", line: 3 },
  { id: "poke", habit: "poke 28672, 1", source: `${H}poke 28672, 1\n`, code: "B111", line: 3 },
  { id: "sprite", habit: "sprite 1, 100, 80", source: `${H}sprite 1, 100, 80\n`, code: "B112", line: 3 },
  { id: "set-sprite-commas", habit: "set sprite 1, 100, 80", source: `${H}set sprite 1, 100, 80\n`, code: "B112", line: 3 },
  { id: "locate", habit: "locate 5,5", source: `${H}locate 5,5\n`, code: "B113", line: 3 },
  { id: "colon-separator", habit: "V = 1 : V = 2", source: `u8 V\n${H}V = 1 : V = 2\n`, code: "B114", line: 4 },
  { id: "sound", habit: "sound 1, 200, 15", source: `${H}sound 1, 200, 15\n`, code: "B115", line: 3 },
  { id: "single-quotes", habit: "print at 2,2, 'HI'", source: `${H}print at 2,2, 'HI'\n`, code: "B116", line: 3 },
  { id: "joy-function", habit: "if joy(1) = 1 then", source: `u8 X\n${H}if joy(1) = 1 then X = 1\n`, code: "B117", line: 4 },
  { id: "joypad-without-number", habit: "if joypad.left then", source: `u8 X\n${H}if joypad.left then X = 1\n`, code: "B117", line: 4 },
  { id: "bare-fire", habit: "if fire then", source: `u8 X\n${H}if fire then X = 1\n`, code: "B117", line: 4 },
  { id: "if-without-then", habit: "if X = 5 (no then)", source: `u8 X\n${H}if X = 5\n  X = 1\nend if\n`, code: "B118", line: 4 },
  { id: "array-index", habit: "A[9] in an array of 8", source: `u8 A[8]\n${H}A[9] = 1\n`, code: "B119", line: 4 },
  { id: "gosub", habit: "gosub Draw", source: `${H}gosub Draw\nloop forever\nsub Draw:\n  wait\nend sub\n`, code: "B120", line: 3 },
  { id: "call", habit: "call Draw", source: `sub Draw:\n  wait\nend sub\n${H}call Draw\n`, code: "B120", line: 6 },
  { id: "print-semicolons", habit: 'print at 2,2, "SCORE"; S', source: `u8 S\n${H}print at 2,2, "SCORE"; S\n`, code: "B121", line: 4 },
  { id: "print-missing-comma", habit: 'print at 2,2, "X=" X', source: `u8 X\n${H}print at 2,2, "X=" X\n`, code: "B121", line: 4 },
  { id: "print-tab", habit: 'print tab(5); "HI"', source: `${H}print tab(5); "HI"\n`, code: "B101", line: 3 },
  { id: "endif", habit: "endif", source: `u8 X\n${H}if X = 1 then\n  wait\nendif\n`, code: "B122", line: 6 },
  { id: "wend", habit: "wend", source: `u8 X\n${H}while X < 5\n  X += 1\nwend\n`, code: "B122", line: 6 },
  { id: "int-type", habit: "int X", source: `int X\n${H}X = 5\n`, code: "B123", line: 1 },
  { id: "color", habit: "color 2, 1", source: `${H}color 2, 1\n`, code: "B124", line: 3 },
  { id: "screen-number", habit: "screen 2", source: `${H}screen 2\n`, code: "B124", line: 3 },
  { id: "wait-seconds", habit: "wait 1 second", source: `${H}wait 1 second\n`, code: "B125", line: 3 },
  { id: "pause", habit: "pause 60", source: `${H}pause 60\n`, code: "B125", line: 3 },
  { id: "wait-key", habit: "wait key", source: `${H}wait key\n`, code: "B125", line: 3 },
  { id: "double-ampersand", habit: "if A = 1 && B = 2", source: `u8 X\n${H}if X = 1 && X = 2 then X = 1\n`, code: "B126", line: 4 },
  { id: "while-do", habit: "while X < 5 do", source: `u8 X\n${H}while X < 5 do\n  X += 1\nend while\n`, code: "B126", line: 4, stage: "assemble" },
  { id: "data-read", habit: "data 1,2,3", source: `u8 V\n${H}data 1,2,3\n`, code: "B127", line: 4 },
  { id: "late-declaration", habit: "declaring a variable in the middle", source: `${H}u8 X\nX = 1\n`, code: "B128", line: 3 },
  { id: "goto-nowhere", habit: "goto a label that does not exist", source: `${H}goto Nowhere\n`, code: "B129", line: 3 },
  { id: "unknown-sub", habit: "calling a sub that does not exist", source: `${H}DrawIt\n`, code: "B129", line: 3 },
  { id: "misspelled-sub", habit: "misspelling a sub name", source: `sub DrawShip:\n  wait\nend sub\n${H}DrawShp\n`, code: "B129", line: 6 },
  { id: "rem", habit: "rem comment", source: `${H}rem hello\n`, code: "B130", line: 3 },
  { id: "unknown-function", habit: "V = vdp.register(1)", source: `u8 V\n${H}V = vdp.register(1)\n`, code: "B131", line: 4, stage: "assemble", noFix: true },
  { id: "duplicate-name", habit: "the same name twice", source: `u8 X\nu8 X\n${H}`, code: "B132", line: 1, lineAlternatives: [2] },
  { id: "at-before-align", habit: "at $7300 before align 256", source: `u8 State at $7300\nu8 Ring[32] align 256\n${H}`, code: "B133", line: 2 },
  { id: "beep-with-sound-table", habit: "beep next to a sound table", source: `${H}set sound table T\nbeep\nloop forever\ndata T words\n  @S1, $702B\nend data\ndata S1 bytes $40,$FE,$00,$20,$50\n`, code: "B134", line: 4 },
  { id: "typo-statement", habit: "pritn at / scren on", source: `text screen\nscren on\n`, code: "B135", line: 2 },
  { id: "stop", habit: "stop / end of program", source: `${H}stop\n`, code: "B135", line: 3 },
  { id: "else-statement", habit: "else X = 3 in a block if", source: `u8 X\n${H}if X = 1 then\n  X = 2\nelse X = 3\nend if\n`, code: "B136", line: 6 }
];

// Programs that compile and misbehave. Each must produce the hint, and the
// ROM must be the same bytes with and without the hint (checked by the test
// by silencing it).
export const BEGINNER_SILENT_CASES = [
  { id: "play-sound-no-table", code: "B201", line: 3, source: `${H}play sound 1\n` },
  { id: "no-screen-on", code: "B202", line: 1, source: `text screen\nprint at 5,5, "HI"\n` },
  { id: "print-off-screen", code: "B203", line: 3, source: `${H}print at 40,26, "HI"\n` },
  { id: "print-past-right-edge", code: "B203", line: 3, source: `${H}print at 20,5, "THIS TEXT IS TOO LONG"\n` },
  { id: "put-char-off-screen", code: "B203", line: 3, source: `${H}put char 65 at 5,24\n` },
  { id: "too-many-sprites", code: "B204", line: 3, source: `${H}set sprite count 40\n` },
  { id: "loop-without-wait", code: "B205", line: 4, source: `u8 X\n${H}Main:\n  X += 1\n  print at 2,2, X\n  goto Main\n` },
  { id: "do-loop-without-wait", code: "B205", line: 4, source: `u8 X\n${H}do\n  X += 1\n  put char X at 5,5\nloop\n` },
  { id: "overscan-left", code: "B206", line: 3, source: `${H}print at 0,5, "SCORE"\n` },
  { id: "overscan-right", code: "B206", line: 3, source: `${H}print at 27,5, "SCORE"\n` },
  { id: "define-chars-past-255", code: "B207", line: 6, source: `data C bytes\n  1,2,3,4,5,6,7,8\nend data\n${H}define chars C at 250 count 20\n` },
  { id: "define-chars-past-data", code: "B207", line: 6, source: `data C bytes\n  1,2,3,4,5,6,7,8\nend data\n${H}define chars C at 65 count 4\n` },
  { id: "number-too-large", code: "B208", line: 4, source: `u8 V\n${H}V = 300\n` },
  { id: "screen-on-before-mode", code: "B209", line: 3, source: `screen on\nscreen off\ntile screen\nscreen on\n` }
];

// Correct programs that must stay free of hints.
export const BEGINNER_CLEAN_CASES = [
  { id: "hello", source: `text screen\nprint at 12,10, "HELLO"\nscreen on\n` },
  { id: "loop-with-wait", source: `u8 X\n${H}Main:\n  wait\n  X += 1\n  print at 2,2, X\n  goto Main\n` },
  { id: "loop-waits-in-sub", source: `u8 X\nsub NextFrame:\n  wait\nend sub\n${H}Main:\n  NextFrame\n  print at 2,2, X\n  goto Main\n` },
  { id: "beep", source: `${H}beep\nbeep hz 440 for 12 frames\n` },
  { id: "sound-table", source: `${H}set sound table T\nplay sound 1\nloop forever\ndata T words\n  @S1, $702B\nend data\ndata S1 bytes $40,$FE,$00,$20,$50\n` },
  { id: "fill-loop", source: `u8 I\n${H}for I = 0 to 23\n  put char 65 at 5,I\nnext I\n` },
  { id: "safe-columns", source: `${H}print at 2,5, "SCORE"\nprint at 26,5, "LEVEL"\n` }
];
