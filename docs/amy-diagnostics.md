# Amy compiler messages: hints, notes and how to silence them

The compiler speaks in two voices.

- A **hint** (code `B` and three digits) is for someone writing a first game. It uses plain words,
  talks about the screen, the joystick and the line to change, and offers a corrected line to copy.
- A **note** (code `M` and three digits) is for someone who knows the machine. It is precise about
  the video chip, the frame interrupt and memory.

Every message has a **stable code**. A code never changes meaning, so it can be searched for,
quoted in a forum post, or silenced.

## What a message looks like

An error stops the build. It names the line, repeats what the compiler could not accept, explains
it, and shows a line that works:

```text
Transpile failed: Line 3: unknown statement: print "HI"
  Hint B101: print needs to know where on the screen to write: the column (0 to 31), the row (0 to 23), then what to print.
  Did you mean:   print at 2,2, "HI"
```

A warning does not stop the build. On the command line a hint starts with `HINT` and a machine
warning with `WARN`; in Amy Studio they appear under **Hints** and **Warnings** in the build log.

The machine-level forms (`on nmi ... raw`, `on vblank ... saving`, `controllers manual`,
`startup skip`, `service vblank`) and the raw forms (`raw <statement>`, `guard off`,
`pcm manual`) add a third kind of line, `NOTE` (**Notes** in the build log).
A note is not a warning: it states which automatic work the program has taken over, so that the
list is in front of you when you build. Notes have `M2xx` codes, are in the machine voice and are
silenced like any other coded message.

```text
NOTE line 1: controllers manual: the frame handler no longer polls or decodes the controllers. ... [M204]
```

When a machine-level form is refused, the error carries an `M3xx` code at the end of its text.

```text
HINT line 4: This loop draws on the screen ("print at 2,2, X" on line 6) but never waits for the next picture, ... [B205]
     Did you mean:   wait
WARN line 7: "display on" (line 7) shows the picture but leaves the VBlank interrupt off, ... [M101]
```

With `--report-json`, each diagnostic carries `code`, `voice` (`hint` or `note`), `level`
(`beginner`, `game` or `machine`), `severity`, the exact `line`, `message`, and when there is one
the `example` line, the lines that go with it (`also`, `declare`, `append`) and the machine
`detail`.

A hint never changes the program: the checks read the source and generate no code. The ROM is the
same bytes with a hint shown or silenced.

## Silencing a message

Errors cannot be silenced (`B1xx`, `M3xx`). Every `B2xx` hint, `M1xx` warning and `M2xx` note can,
in three places.

**One line.** Put the code in a comment at the end of the line, or on a comment line just above
it. Use this when you did the thing on purpose.

```basic
display off        ' quiet M102
' quiet B206
print at 0,23, "EDGE TO EDGE"
```

`' quiet all` silences every code on that line.

**The whole program.** Write `quiet` and the codes on a line of their own, anywhere outside a
`sub`. `hints off` silences the beginner voice, `notes off` the machine voice. These lines produce
no code.

```basic
quiet B206, M107
hints off
```

**The command line**, for a project or a build script:

```powershell
node tools/amyc.mjs game.alexis --quiet B206,M107 --no-hints
```

| Option | Effect |
|---|---|
| `--quiet CODE[,CODE]` | Silence these codes; may be repeated |
| `--no-hints` | Silence every `B` hint |
| `--no-notes` | Silence the machine voice: every `M1xx` warning and `M2xx` note |

## The codes

"Level" is the rung of the ladder the message mostly concerns: someone at the beginner rung is the
most likely to meet it.

### Beginner hints on errors (the build stops)

| Code | Level | What it is about |
|---|---|---|
| B101 | beginner | print without a screen position |
| B102 | beginner | BASIC line number |
| B103 | beginner | let is not needed |
| B104 | beginner | variable used before it was declared |
| B105 | beginner | block opened and never closed |
| B106 | beginner | name is an Amy word |
| B107 | beginner | no string variables |
| B108 | beginner | dim / array declaration |
| B109 | beginner | input: there is no keyboard |
| B110 | beginner | rnd is spelled random |
| B111 | beginner | poke / peek spelling |
| B112 | beginner | sprite statement spelling |
| B113 | beginner | locate / tab: the position goes in print at |
| B114 | beginner | one statement per line |
| B115 | beginner | sound statement spelling |
| B116 | beginner | text needs double quotes |
| B117 | beginner | joystick spelling |
| B118 | beginner | if needs then |
| B119 | beginner | array index outside the array |
| B120 | beginner | gosub / call: call a sub by its name |
| B121 | beginner | print items are separated by commas |
| B122 | beginner | old block ending (endif, wend, next without for) |
| B123 | beginner | type name from another language |
| B124 | beginner | screen mode / colour statement from another BASIC |
| B125 | beginner | wait spelling |
| B126 | beginner | operator from another language |
| B127 | beginner | data / read from BASIC |
| B128 | beginner | declaration after the first statement |
| B129 | beginner | jump or call to a name that does not exist |
| B130 | beginner | comment spelling (rem) |
| B131 | beginner | something Amy did not understand inside a line |
| B132 | beginner | name used twice |
| B133 | machine | pinned address before aligned data |
| B134 | beginner | beep cannot be heard next to the OS7 sound engine |
| B135 | beginner | unknown statement, close to a known one |
| B136 | beginner | else with a statement on the same line |

### Beginner hints on programs that build

| Code | Level | What it is about |
|---|---|---|
| B201 | beginner | play sound / play song with no sound table: silence |
| B202 | beginner | the screen is never switched on |
| B203 | beginner | position outside the 32 x 24 screen |
| B204 | beginner | more than 32 sprites |
| B205 | beginner | main loop draws and never waits |
| B206 | game | text in the columns a TV may hide |
| B207 | beginner | more characters than the table or the data holds |
| B208 | beginner | number too large for the variable |
| B209 | game | screen statements before the screen mode are undone |
| B210 | beginner | joystick read in a program that never refreshes it |
| B211 | beginner | raw or guard off in a program that never makes a safe moment for it |

### Machine notes

| Code | Level | What it is about |
|---|---|---|
| M101 | machine | display on leaves the VBlank interrupt off |
| M102 | machine | display off leaves the VBlank interrupt on |
| M103 | machine | R1 setting replaced by a later one in straight-line code |
| M104 | machine | R1 modifiers that cancel out are not emitted |
| M105 | machine | PCM pauses during input, pause and menu waits |
| M106 | machine | global read after a call that may write it |
| M107 | machine | stack headroom below the advisory budget |
| M108 | machine | end sub without an open sub was ignored |
| M109 | machine | VRAM text statement advisory |
| M199 | machine | uncatalogued compiler warning |

### Machine-level forms: notes (what the program has taken over)

| Code | Level | What it is about |
|---|---|---|
| M201 | machine | startup skip: the start-up steps that are not emitted |
| M202 | machine | on nmi raw: the handler's duties and the services now off |
| M203 | machine | on vblank saving: the registers saved around the hook |
| M204 | machine | controllers manual: the handler no longer polls |
| M205 | machine | service or poll statement where the frame handler may also run |
| M206 | machine | statements compiled with the VDP guard in a program that keeps the interrupt off |
| M207 | machine | raw forms and guard off regions: what is no longer protected, and what the programmer guarantees |
| M208 | machine | pcm manual: wait no longer feeds the PCM clip |
| M299 | machine | uncatalogued compiler note |

### Machine-level forms: refusals (the build stops)

| Code | Level | What it is about |
|---|---|---|
| M301 | machine | startup skip: step that cannot be skipped, or unknown step |
| M302 | machine | on nmi raw: handler form, or a feature that needs the generated handler |
| M303 | machine | on vblank saving: register list |
| M304 | machine | controllers manual: nothing polls, or an input wait cannot be served |
| M305 | machine | vdp register / poll vdp status: operand |
| M306 | machine | machine-level form in the wrong place or on the wrong target |
| M307 | machine | raw: the statement has no unguarded form |
| M308 | machine | raw: operand out of range (the raw form does no run-time check) |
| M309 | machine | raw update sprites with sprites flicker |
| M310 | machine | paced clause where it has no meaning |
| M311 | machine | draw columns and raw draw columns in one cartridge |
| M312 | machine | pcm manual / pump pcm: place or count |
| M313 | machine | inline ASM directive that the assembler would skip without a message (cond, endc, end) |

## Notes on some checks

- **B205** (a loop that draws and never waits) looks at `Label:` ... `goto Label` and `do` ...
  `loop` loops that draw (`print`, `put`, `cls`, `fill`, `vpoke`, `update sprites`) and contain no
  `wait`, `pause`, `choose`, `halt` or `beep`, directly or in a `sub` they call. It stays silent for
  programs that use `nmi off`, `screen on no nmi`, `on vblank`, `timed asm` or inline ASM: those
  programmers own the timing.
- **B206** (columns a TV may hide) is reported once per program, on the first line concerned, with
  the other line numbers listed. Columns 0, 1 and 31 are outside the safe area of many CRT sets.
- **B203** (off the screen) checks constant positions only: `print at 40,26, ...`, a text that runs
  past column 31, `put char ... at X,24`.
- **B201** (no sound table) is not reported when the source contains `set sound table` anywhere,
  including in inline ASM that installs a table itself.
- **M102** and **M103** are not reported for the hide, upload, show idiom: `display off`, then
  uploads or drawing, then `display on` or `screen on`.
- **M199** is the code given to a compiler warning that has not been catalogued yet, and **M299**
  to a note that has not. If you see one, it is a gap in this table.
- **B205** and **B202** are not reported for a program that uses a machine-level form (an owned
  NMI handler, `controllers manual`, `service vblank`, `poll controllers`, `poll vdp status`,
  `vdp register`): that program owns its frame timing and may switch the picture on through a
  register.
- **B210** (joystick never refreshed) is the beginner wording of a machine fact: `joypad()` and
  `keypad()` are refreshed by the frame handler, and nothing in the program turns the VDP interrupt
  on. The machine wording is the diagnostic's `detail`. A program that polls on purpose with the
  interrupt off writes `poll controllers` and gets no hint.
- **M207** is the one note of the raw forms. It is given once per program, on the first raw line
  or `guard off`, and lists the unpaced raw statements, the paced ones and the regions by line.
  It states the contract: no VBlank NMI inside one of these statements, and the vertical blank or
  a blanked display for the unpaced ones. `raw vdp register` is the direct register write and is
  not counted as a data statement. **M208** is the note of `pcm manual`.
- **B211** is the beginner wording of M207 for the one case the source shows by itself: a raw
  line or a `guard off` region in a program that has no `wait`, no `on vblank` / `on nmi` sub, no
  `nmi off`, `screen off`, `display off` or `screen on no nmi` anywhere, and no inline ASM. It
  offers the line without the word `raw`. The machine wording is the diagnostic's `detail`.
  A program with any of those gets the note only.
- **B205** and **B202** are not reported either for a program that uses a raw form, a `guard off`
  region, `pcm manual` or `pump pcm`.
- **M206** names the statements that were compiled with the VDP guard in a program that runs its
  services itself and never turns the interrupt on. The compiler knows the interrupt is off in
  start-up code and, inside one routine, after `screen on no nmi`, `screen off` or `nmi off`.

## What the compiler cannot see

Some mistakes only exist while the program runs, and Amy adds no run-time checks for them: a fifth
sprite on the same row of the screen (the video chip shows four; `sprites flicker on` shares them
out), a position or an array index that is a variable and goes out of range, a `u8` that counts
below 0 or above 255 and wraps around, recursion that never ends.

## For tool authors

The catalogue is `studio/core/compiler/diagnosticCatalog.js`. `transpileAmyCore` returns
`diagnostics` (the structured list) beside `warnings` (the same messages as text, each ending in
its `[code]`). `explainAssemblerError` maps an assembler error caused by a word the Amy front end
let through back to its Amy line.
