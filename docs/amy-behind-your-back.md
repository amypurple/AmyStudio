# What Amy does behind your back

Amy adds code you did not write, so that a first program works without knowing the machine.
This page lists every automatic behaviour, what it costs, and how to take it over when you want
the bytes or the cycles back.

Nothing here is needed to make a first game. Read it when a frame gets tight, when the ROM gets
full, or when you want to know exactly what runs between two of your lines.

**Amy only links what the source uses.** A program that never reads the joystick has no joystick
code; a program with no sound statement has no sound service. Most rows below therefore start with
"when you use ...".

## How to read the numbers

Every figure names its source. None is a promise: they describe the `balanced` optimizer profile,
the Gearcoleco test core with the real OS7 BIOS, NTSC. Figures marked GI and TA were taken at
commit `cd3b01a`, before the guards were repaired; where a repair changed one, the row gives the
new figure with its own mark.

| Mark | Source |
|---|---|
| **GI** | Guard inventory of 2026-12-26 (37 guards, 161 single-statement programs, cycles counted by single-stepping the CPU between two markers). `GI G01` is guard G01 of that inventory. |
| **TA** | Tiers audit of 2026-12-26 (persona test programs; cycles per frame handler measured from the NMI entry to its return). |
| **RP** | Guard repairs of 2026-12-26: each statement moved one CPU cycle at a time across the VBlank (0 corrupted runs of 17,100 after the repairs), cycles counted between two markers. |
| **PN** | Machine-level forms of 2026-12-26 (`on nmi ... raw`, `startup skip`, `controllers manual`, `service vblank`, `vdp register`): cycles from the emulator clock. |
| **RF** | Raw forms of 2026-12-26: bytes at the statement and cycles of one execution right after `wait`, printed by `tools/test-raw-vram-forms.mjs --table` and `tools/test-raw-flush-vram.mjs --table`. |
| **here** | Measured while writing or updating this page, by compiling the fixture shown or by the test named. |
| **read** | Read in the generated listing or the runtime source; not timed. |

An NTSC frame is 59,736 CPU cycles; the part from the end of the picture to line 0 is 15,960
cycles (`docs/colecovision-frame-and-audio-timing.md`). "Per use" means each time the statement runs.
"One-time" means bytes added to the ROM once, however often the statement is used.

[Raw statement forms](amy-language.md#raw-statement-forms) emit the bare operation and let
your program supply the interrupt and VRAM timing.

**Pro NMI control** is the set of machine-level forms described in
`docs/amy-language.md` under "Machine-Level Control": `startup skip` / `startup minimal`,
`on nmi Sub raw`, `on vblank Sub saving ...`, `controllers manual` with `poll controllers`,
`service vblank` / `service sound`, `vdp register N = V [direct]` and `poll vdp status`. Each one
prints a note (codes M201 to M206, `docs/amy-diagnostics.md`) that lists what you have taken over.

Each section ends with a small program. Compile it with `--asm` and search the listing for the
symbols named: that is the code Amy added. `tools/test-behind-your-back-doc.mjs` does exactly that
for every section, so this page cannot name a routine that no longer exists.

---

## Start-up

Before your first line runs, the generated `Start:` does this:

| What | Cost | Source |
|---|---|---|
| `im 1`, `ei` | 3 bytes | read |
| `call TURN_OFF_SOUND`, `call MODE_1` (BIOS: silence the sound chip, put the video chip in a known mode) | 6 bytes; 248 + 4,308 cycles, once | GI G11b |
| Clear the runtime state and all user RAM, so a variable with no initializer starts at 0. The frame interrupt is held off (`NO_NMI = 1`) until your initializers have run | 24 to 76 bytes in all (6 with no variable); 21,200 cycles once for the RAM clear | GI G11a |
| Falling off the end of the program loops forever, as if `loop forever` were the last line (`AMY_START_FOREVER`) | 2 bytes | read |

The sprite shadow table, when the program has sprites, is cleared with the runtime state: an entry
you have not set is at 0,0 with pattern 0 and the transparent colour instead of power-on RAM
(0 ROM bytes, about 2,700 cycles once; RP).

**Take it over:** `startup skip interrupts, sound, video, ram` leaves out the steps you name, and
`startup minimal` all four. The whole default sequence is 49 bytes and 25,939 cycles before your
first instruction; `startup minimal` is 27 bytes and 259 cycles (PN). Per step: `interrupts`
3 bytes and 15 cycles, `sound` 3 and 248, `video` 3 and 4,308, `ram` 13 and 21,109 (PN).
`ram` skips your variables only: Amy's own runtime cells, the sprite shadow included, are still
cleared when a service uses them. With `ram` skipped, `u8 Lives = 3` is still applied; `= 0` and no
initializer both mean "undefined". `text screen` and `tile screen` need `video` (or a cartridge
title): they load the font through pointers that only `MODE_1` sets, and the compiler refuses the
combination (M301).

<!-- fixture: startup-minimal -->
```basic
startup minimal
u8 Lives
Lives = 3
mode 2 screen
screen on
```
<!-- check: startup-minimal lacks TURN_OFF_SOUND, MODE_1, AMY_RAM_LIMIT -->

<!-- fixture: startup -->
```basic
u8 Lives = 3
text screen
print at 12,10, "HELLO"
screen on
```
<!-- check: startup has TURN_OFF_SOUND, MODE_1, ldir, AMY_START_FOREVER -->

## The frame handler (NMI)

Sixty times a second the video chip interrupts the program. Amy writes the handler and chooses
its shape from what the source uses. Cycles are per frame, from the interrupt to its return, with
an idle main loop (GI, section 3.2).

| When the source uses | Handler shape | Bytes | Cycles per frame |
|---|---|---:|---:|
| nothing that needs a frame service | acknowledge only (label `AMY_NMI_ACK_ONLY_CONTINUE`) | 8 | 83 |
| `frame` | acknowledge + frame counter | 31 | 174 |
| `joypad( )`, `keypad( )` | compact, with controllers | 44 | 489 |
| `on vblank Sub` | hook only | 65 | 482 |
| any sound statement | full (label `AMY_NMI_CONTINUE`) | 53 | 1,577 |
| song + controllers + hook | full | 114 | 2,979 |

The tiers audit timed the same shapes inside small programs and found 46 cycles for a hello
program and 515 with joystick directions (TA, section 4); the two methods differ in where they
start and stop counting. Use either as an order of magnitude.

The handler saves AF, BC, DE and HL (8 bytes, 34 to 103 cycles; GI G12a). The full and hook shapes
also save IX, IY and the alternate set (12 bytes, 178 cycles per frame; GI G12b). Before the first
instruction of an `on vblank` sub, 251 cycles have gone by (TA, section 4, P4).

**Take it over:** use fewer features (each row above is paid only when its feature appears);
`on vblank Sub` puts your own code in the handler.

- `on vblank Sub saving af, hl` saves only the registers you list, plus those the handler's own
  services need, and drops the re-entry guard: 54 cycles from the interrupt to the first
  instruction of the sub instead of 251, 121 per frame instead of 445 for a hook-only program (PN).
- `on nmi Sub raw` makes your sub the handler: the vector jumps to it and nothing is generated
  around it. Acknowledging the video chip and counting one byte per frame: 79 cycles against 478
  for the same work in an `on vblank` sub, ROM 188 bytes against 264 (PN). You then read the video
  status, save registers and call `service vblank` / `service sound` / `poll controllers` yourself;
  the note M202 lists it all, and the compiler refuses what cannot work (M302).
- `service vblank` runs this program's frame services where you say, for a program that keeps the
  interrupt off through a timed section: 2,355 cycles with one pad, a frame counter, a timer and a
  tune; `service sound` alone 1,846 (PN).

<!-- fixture: nmi-owned -->
```basic
on nmi Mine raw
u8 Ticks
text screen
screen on
Again:
  halt
  goto Again

sub Mine:
  asm {
    push af
    in a,(VDP_CTRL_PORT)
    pop af
  }
end sub
```
<!-- check: nmi-owned lacks AMY_NMI_ACK_ONLY_CONTINUE, AMY_NMI_CONTINUE, AMY_WAIT_FRAMES_SAFE -->

<!-- fixture: nmi-small -->
```basic
text screen
print at 12,10, "HELLO"
screen on
```
<!-- check: nmi-small has AMY_NMI_ACK_ONLY_CONTINUE -->
<!-- check: nmi-small lacks AMY_NMI_CONTINUE, PLAY_SOUNDS, JOYPAD_1 -->

## Controllers

When the source reads `joypad( )` or `keypad( )` anywhere, the handler polls and decodes **both**
controllers and both keypads every frame, even if you only test `joypad(1).fire`. This is the
"compact, with controllers" row above: 44 bytes and 489 cycles per frame (GI), 515 cycles in the
audit's joystick program (TA).

`joypad( )` therefore returns what the last frame interrupt saw. With the interrupt off
(`nmi off`, `screen on no nmi`) the value stops changing. When nothing in the whole program turns
the interrupt on, the compiler says so (hint B210); inside an `nmi off` region of a program that
does turn it on elsewhere, it still says nothing (TA, S11).

When the source uses `.pressed` or `.released`, `wait` also computes the edges
(`AMY_WAIT_FRAMES_WITH_PRESSED`; read, not timed).

**Take it over:** `controllers manual` removes the poll from the handler, and `poll controllers`
reads and decodes them when you say. In a program that reads one direction, the handler goes from
466 to 60 cycles per frame and the ROM from 345 to 320 bytes; `poll controllers` costs 378 cycles
when called (one controller segment) or 1,015 with the general decoder (PN). With
`controllers manual`, `.pressed` and `.released` are latched by the poll, not by `wait`. A program
that never polls, or an input wait that nothing can serve, is refused (M304).

<!-- fixture: controllers-manual -->
```basic
controllers manual
u8 X
text screen
screen on
Again:
  wait
  poll controllers
  if joypad(1).fire then X += 1
  goto Again
```
<!-- check: controllers-manual has AMY_POLL_CONTROLLERS, AMY_NMI_ACK_ONLY_CONTINUE -->
<!-- check: controllers-manual lacks AMY_NMI_COMPACT_CONTROLLERS_CONTINUE -->

<!-- fixture: controllers -->
```basic
u8 X
text screen
screen on
Again:
  wait
  if joypad(1).fire.pressed then X += 1
  goto Again
```
<!-- check: controllers has AMY_NMI_COMPACT_CONTROLLERS_CONTINUE, AMY_WAIT_FRAMES_WITH_PRESSED, JOYPAD_1 -->

## Sound service

When the source has any OS7 sound statement (`set sound table`, `play sound`, `play song`,
`mute all`, `sound runtime`), the handler calls the BIOS sound engine every frame
(`PLAY_SOUNDS`, `UPDATE_SOUND_ADDR`): the full handler, 1,577 cycles per frame (GI) or 1,407 in
the audit's program (TA).

| What | Cost | Source |
|---|---|---|
| A dummy sound table (`AMY_SOUND_TABLE_DUMMY`) installed at start, so the engine has something valid to read before your `set sound table` | linked with the sound runtime | read; TA, section 4, P1 |
| `play sound N` with **no** `set sound table`: the engine runs on the dummy table and the ROM is silent | 1,407 cycles per frame for nothing (TA). The compiler now says so: hint B201 | TA; here |
| `play sound` sets the "sound on" flag again; since the repairs the store is inside the helper, not at every statement | 5 bytes one-time (was 5 bytes and 22 cycles per use) | GI G15a; RP |
| `play sound Var` checks the index is 1 to 61 | 3 bytes, 13 cycles per use | GI G15b |
| `play song` holds the handler off while it publishes the first row | 10 bytes, 73 of 6,590 cycles | GI G13 |
| The engine silences every channel it is not playing, each frame. A tone you write to the chip yourself lasts two frames | measured: 2 audible frames out of 20 asked | here (`tools/test-beep-statement.mjs`) |

**Take it over:** `sound runtime off` stops the per-frame call (and `sound runtime on` resumes
it). With no OS7 sound statement at all, nothing is linked: `beep` and `psg tone` / `psg volume` /
`psg noise` write the chip directly. Use a constant index in `play sound` to drop the range test.

<!-- fixture: sound-service -->
```basic
text screen
screen on
play sound 1   ' quiet B201
```
<!-- check: sound-service has AMY_SOUND_TABLE_DUMMY, PLAY_SOUNDS, AMY_NMI_CONTINUE -->

<!-- fixture: sound-direct -->
```basic
text screen
screen on
beep
psg tone 1, 254
psg volume 1, 4
```
<!-- check: sound-direct has AMY_PSG_TONE, AMY_PSG_VOLUME, AMY_NMI_ACK_ONLY_CONTINUE -->
<!-- check: sound-direct lacks PLAY_SOUNDS, AMY_SOUND_TABLE_DUMMY -->

## `wait`

`wait` is a safe wait, not a bare `halt`. It checks whether the frame interrupt is on; if it is,
it clears a flag and loops until the handler sets it, with a 4,096-turn timeout; if it is off, it
polls the video chip instead. So `wait` cannot hang.

| What | Cost | Source |
|---|---|---|
| `AMY_WAIT_FRAMES_SAFE` | 6 bytes per use, 53 to 56 bytes one-time | GI G16 |
| Wake-up after the interrupt | 152.6 cycles on average (128 to 171) against 46 for `halt`: about 107 more per frame | GI G16 |
| With `.pressed` / `.released`: edges are latched in `wait` | read, not timed | TA, section 5 |
| With `play pcm` / `say`: `wait` feeds the sample player | read, not timed | `docs/amy-language.md`, Non-blocking PCM |

**Take it over:** `halt` (1 byte). It is the bare instruction: with the interrupt off it never
returns.

<!-- fixture: wait-safe -->
```basic
text screen
screen on
Again:
  wait
  goto Again
```
<!-- check: wait-safe has AMY_WAIT_FRAMES_SAFE -->

<!-- fixture: wait-halt -->
```basic
text screen
screen on
Again:
  halt
  goto Again
```
<!-- check: wait-halt lacks AMY_WAIT_FRAMES_SAFE -->

## Writing to video memory

Three different things happen, depending on the statement. Knowing which is which explains most
surprises.

### Bulk uploads are wrapped

`copy ... to vram.*`, `fill ... to vram.*`, `merge`, `decompress ... to vram.*`,
`load mode 2 text colors`, `reflect` / `rotate` / `enlarge pattern`, `flush vram`, `put shifted`:
the transfer runs between `AMY_VRAM_BEGIN` and `AMY_VRAM_END`, which switch the frame interrupt
off in the video chip and back on.

| What | Cost | Source |
|---|---|---|
| The wrapper | 6 bytes per use, 38 bytes one-time, 503 cycles per use (48 % of an 8-byte copy, 25 % of a 32-byte copy) | GI G01 |
| Where the compiler knows the interrupt is off, no wrapper is emitted: start-up code before anything can turn it on, and after `nmi off`, `screen off` or `screen on no nmi` in the same routine | 0 (was 6 bytes and 503 cycles per statement) | GI G26, G27; RP |
| The same wrapper inside an `on vblank` sub, where the interrupt cannot recur | 503 cycles, no benefit | GI G25 |
| A runtime count is tested for zero (OS7 would treat 0 as 65,536) | 4 bytes, 18 cycles | GI G06 |
| The transfer itself goes through the BIOS | 39 cycles per byte against 23 for a hand-written `otir`; 32 bytes: 1,476 against 793 | GI G08 |

**Take it over:** put the uploads of one frame between `nmi off` and `nmi on`. Inside that
region the statements call the BIOS directly, with no wrapper. The pair costs 207 + 231 cycles
(RP; TA, section 4), so it pays from the second upload. The rule is lexical and ends with the
routine: an upload inside a `sub` called from the region is still wrapped (TA, R2), and the next
`sub` in the file starts guarded again. Use `raw copy` for an upload whose timing you manage.

<!-- fixture: upload-wrapped -->
```basic
u8 Row[32]
text screen
screen on
Again:
  wait
  copy Row count 32 to vram.name + 96
  goto Again
```
<!-- check: upload-wrapped has AMY_VRAM_BEGIN, AMY_VRAM_END -->

<!-- fixture: upload-owned -->
```basic
u8 Row[32]
text screen
screen on
Again:
  wait
  nmi off
  copy Row count 32 to vram.name + 96
  nmi on
  goto Again
```
<!-- check: upload-owned has AMY_DISABLE_NMI, AMY_ENABLE_NMI -->
<!-- check: upload-owned lacks AMY_VRAM_BEGIN, AMY_VRAM_END -->

### Single cells are locked

`vpoke`, `vpeek`, `put char`, `get char`, `fill ... at`, BCD `print` (one per digit), `pset` /
`line` / `circle` (two per pixel), tile collision reads, and the address set-up of
`update sprites`: the helper sets a marker byte at `$701F`; a frame interrupt that arrives
meanwhile sees the marker, returns at once, and its work is done when the helper ends
(`AMY_RELEASE_VDP_GUARD`).

| What | Cost | Source |
|---|---|---|
| The lock | 85 to 90 cycles per use; 22 bytes one-time, 14 in the handler, 1 byte of RAM | GI G03 |
| The handler's test of the marker | 35 cycles per frame once any locked helper is linked | GI G04 |
| `put char 65 at 3,2` in all | 445 cycles, of which 178 compute the address at run time, against 60 for three bare `out`s | GI G08b |
| A frame that arrives inside the lock is served when the lock is released: the release routine enters the frame handler, so controllers, music, timers and the frame counter run a few cycles late instead of not at all. Before this, 74 of 630 cycle offsets across one `print at` lost that frame's service | 0 lost of 9,270 runs; the release routine is 16 bytes instead of 22 | here (`tools/test-vdp-guard-deferred-frame-service.mjs`) |
| The exception: with an `on vblank` sub or `120 colors`, the handler may write to the video chip itself, so a frame that arrives inside the lock is only acknowledged and that frame's hook and services are skipped | by design | GI G03; read |

**Take it over:** use `raw vpoke` or `raw vpeek` to supply your own timing. The regular
`vpoke` keeps its lock inside `nmi off`. In a program with
`on nmi Sub raw` whose source never reads `$701F`, nobody could see the marker: `print`, `put`,
`fill`, `cls` and the register statements are then compiled without it, and the note M202 says so.

<!-- fixture: cell-locked -->
```basic
text screen
screen on
vpoke vram.name + 5, 65
```
<!-- check: cell-locked has AMY_RELEASE_VDP_GUARD -->

### Text and tables: the address is locked, the data is not

`print at`, `put Name at`, `put ... count`, `put ... frame`, `fill row`, `cls`, `set text colors`,
`get ... count` and `copy vram.* ... to` RAM: a write to video memory starts with two address
bytes, and a frame interrupt between them used to send the text somewhere else (at `cd3b01a`,
17 to 25 consecutive cycle offsets per statement: an "H" in the pattern table, a stray "HELLO" on
the wrong row after about 100 seconds in the audit's loop; RP, TA S1).

Since the repairs these statements send the two address bytes under the same `$701F` marker as a
single cell, then release it: the data bytes flow with the interrupt live, so music and
controllers keep running during a long transfer. The guarded routines are linked only when a
statement can run with the interrupt on.

| What | Cost | Source |
|---|---|---|
| `print at 1,1, "HI"` with the interrupt possibly on | 352 cycles (was 340); call site unchanged | RP |
| `print V at` (u8), `put ... count 2` | 984 and 594 cycles (were 868 and 478) | RP |
| `fill row` (2 cells), `cls`, `set text colors` | 523, 36,306 and 1,708 cycles: 40 more each | RP |
| `put ... frame 2x1`, `get count 2`, `copy vram.* count 2 to` RAM | 1,679, 570 and 340 cycles: 103 more each | RP |
| `define chars` (1 tile), `load default ascii`: several address set-ups inside one BIOS routine, so the whole statement gets the bulk wrapper | 2,607 and 33,979 cycles: 502 more each, 6 bytes per use | RP |
| One-time routines, each linked when used with the interrupt possibly on: address set-up 16 bytes, write loop 20, fill loop 13, `put` 18, read 11 and 9, frame 11 | 122 bytes more for a program that uses registers, print, put, fill and a frame and had no guard before (894 to 1,016 bytes) | RP |
| The same statements where the compiler knows the interrupt is off (start-up code, `nmi off` / `screen off` / `screen on no nmi` regions) | plain BIOS calls: 0 bytes and 0 cycles added; `print at 1,1, "HI"` is 17 bytes and 340 cycles | RP; GI, section 4 |

A loop that draws and never waits is no longer a corruption risk. It is still not paced: its speed
changes with every line you add, and it redraws in the middle of a picture. The compiler points at
such loops (hint B205).

**Take it over:** draw in start-up code, or between `nmi off` and `nmi on`: there the statements
are the plain BIOS calls. Use `raw print` or `raw put char` when you manage VDP timing yourself.

<!-- fixture: text-startup -->
```basic
text screen
print at 2,2, "HI"
screen on
```
<!-- check: text-startup lacks AMY_VRAM_BEGIN, AMY_RELEASE_VDP_GUARD, AMY_VRAM_WRITE -->

<!-- fixture: text-guarded -->
```basic
u8 Score
text screen
screen on
Again:
  wait
  print at 2,2, "SCORE ", Score
  goto Again
```
<!-- check: text-guarded has AMY_RELEASE_VDP_GUARD -->
<!-- check: text-guarded lacks AMY_VRAM_BEGIN -->

<!-- fixture: text-owned -->
```basic
u8 Score
text screen
screen on
Again:
  wait
  nmi off
  print at 2,2, "SCORE ", Score
  fill row 4 from 2 count 8 with 42
  nmi on
  goto Again
```
<!-- check: text-owned lacks AMY_VRAM_WRITE, AMY_VRAM_FILL, AMY_PUT_AT_NMI, AMY_VRAM_BEGIN -->

## Sprites

| What | Cost | Source |
|---|---|---|
| A shadow table in RAM (`AMY_SPRITE_TABLE`): `set sprite` writes there, `update sprites` uploads it. User RAM shrinks by 131 bytes as soon as sprites are used | 131 bytes of RAM | TA, section 5 |
| `update sprites` | 3 bytes per use, 98 one-time; 842 cycles for 4 sprites, 4,986 for 32 | GI, section 4 |
| Pacing between bytes, so the video chip keeps up while the picture is drawn | 39 cycles per sprite (1,248 of 4,986 for 32 sprites) | GI G05a |
| An end marker (`$D0`) after the last sprite, so older sprites do not linger. With all 32 sprites in use there is no room for it and it is not written (it used to land on the first byte after the table) | 4 bytes one-time, plus 4 to 9 for the bounds test | GI G17a; RP |
| The shadow table is cleared at start-up, so `update sprites` never uploads power-on RAM for a sprite you have not set | 0 bytes; about 2,700 cycles once | RP |
| The colour byte is masked to its valid bits | 3 bytes one-time | GI G17b |
| `sprites flicker on` (you ask for it): rotates the order each frame so more than four sprites on a row all show, in turns | 245 bytes; 2,987 cycles for 8 sprites against 842 | GI, section 3.5 |

**Take it over:** `copy Table count N to vram.spr_attr` uploads your own table (wrapped, as any
bulk upload), and `update sprites from First count Count` uploads part of the shadow.
Use `raw update sprites` when you manage the lock and pacing.

<!-- fixture: sprites -->
```basic
text screen
set sprite count 4
set sprite 0 to 80,100,0,15
screen on
update sprites
```
<!-- check: sprites has AMY_UPDATE_SPRITES, AMY_SPRITE_TABLE, AMY_RELEASE_VDP_GUARD -->

## Screen set-up

| What | Cost | Source |
|---|---|---|
| `text screen`: sets the mode, loads the BIOS font, fills the colours | 17 bytes per use, 69 one-time; 72,017 cycles | GI, section 4 |
| `tile screen` | 31 + 109 bytes; 385,068 cycles | GI, section 4 |
| `bitmap screen` | 5 + 95 bytes; 607,565 cycles | GI, section 4 |
| `mode 2 screen` (registers only, you load everything) | 3 + 44 bytes; 1,750 cycles | GI, section 4 |
| A screen mode statement (`text screen`, `tile screen`, `mode 2 screen`, ...) that runs where the interrupt may be on first turns it off with one guarded write; every mode statement leaves it off anyway. In start-up code nothing is added | 3 bytes per use; `mode 2 screen` 1,957 cycles instead of 1,750 | here (`tools/test-mode-statement-nmi-race.mjs`) |
| Every statement that changes the display, the interrupt or the sprite size keeps a copy of video register 1 in RAM (`$73C4`), which OS7 also reads | 14 bytes inline or 3 + helper; 194 to 231 cycles | GI G09a; RP |
| Where the interrupt may be on, those statements and `backdrop` send their two register bytes under the `$701F` marker (`AMY_VDP_WRITE_REG`). The guarded writer skips the BIOS routine, which pays for the lock | 16 bytes one-time; `nmi off` 207 cycles (was 208), `display off` 194 (197), `backdrop` 180 (169) | RP |
| `screen on` and `nmi on` where the compiler cannot tell whether the interrupt is already on test the stored copy at run time, so that turning it on is never done under the lock | 20 and 9 bytes one-time | RP |
| `backdrop` keeps a copy of register 7, read only by `sleep after` | 3 bytes + 1 of RAM, 14 cycles | GI G09b |
| Display statements that cancel out before a screen mode statement are not emitted at all | saves bytes; note M104 says which | here |
| `sleep after N seconds` blanks the screen when nobody touches the controller | 483 bytes when used | GI, section 3.5 |

**Take it over:** `mode 2 screen`, `picture screen` and `graphics mode 1 text` set registers and
leave the tables to you. `vdp register N = Value` writes any register: 6 bytes and 145 cycles
through the BIOS where the interrupt is known off (PN), the guarded writer and 156 cycles where it
may be on (here, `tools/test-vdp-register-statement-nmi-race.mjs`), with the stored copies of
registers 0, 1 and 7 kept in step. `vdp register N = Value direct` is two bare port writes, 8 bytes
and 40 cycles (PN), for cycle-exact work: nothing protects it, and with the generated handler
running, 20 of 780 cycle offsets across it lose the write (here). `poll vdp status into V` reads
the status port (5 bytes, 26 cycles; PN); it clears the frame flag, so it is for programs that keep
the interrupt off or own the handler.

<!-- fixture: register-direct -->
```basic
text screen
screen on
Again:
  wait
  vdp register 7 = $F4
  vdp register 7 = $01 direct
  goto Again
```
<!-- check: register-direct has AMY_VDP_WRITE_REG, AMY_RELEASE_VDP_GUARD -->

<!-- fixture: screen -->
```basic
text screen
backdrop 4
screen on
```
<!-- check: screen has AMY_SET_GRAPHICS_MODE1_TEXT, LOAD_ASCII, AMY_SCREEN_ON_NMI -->

## Smaller things

| What | Cost | Take it over | Source |
|---|---|---|---|
| `random( )` checks that the seed is not zero (the BIOS generator would stay at 0) | 15 + 6 bytes one-time | no | GI G18a |
| `random(A, B)` saves BC and DE around each draw | 4 bytes, 46 cycles per attempt | no | GI G18b |
| `start timer` / `stop timer` update the timer in an order the handler can interrupt safely | 4 of 20 bytes, 19 of 97 cycles | no | GI G19 |
| `spinner(N)` disables the maskable interrupt while it reads and clears | 2 bytes, 10 cycles | no | GI G20 |
| `on V goto` / `on V gosub` check the index against the list | 4 bytes, 16 cycles | no | GI G22 |
| `call bank N, Sub` saves and restores the bank | 33 to 36 bytes per imported symbol, 206 cycles per call | `bank select` and your own bookkeeping | GI G21 |
| IX and IY are saved around some BIOS calls (`put ... frame`, `play sound`) | 8 bytes per use, 66 cycles | no | GI G23 |
| Inline `asm { }` is left exactly as written by the optimizer | 0 | `asm relax { }` lets the optimizer shorten jumps | `docs/amy-optimization-cookbook.md` |
| Compile-time checks: constant array index, sprite number 0 to 31, sound index 1 to 61, and every B and M diagnostic | 0 bytes, 0 cycles | `' quiet CODE` | here |

<!-- fixture: random -->
```basic
u8 Die
text screen
screen on
Die = random(1, 6)
```
<!-- check: random has AMY_RANDOM_U8 -->

## On real games

Across the games measured, all of the above adds up to 270 to 367 bytes of ROM (0.8 % to 1.5 % of
a 21K to 32K game) and 258 to 810 cycles per gameplay frame (0.43 % to 1.36 % of a frame). No
optimizer profile removes any of it (GI, headline). The cost matters per statement, inside a tight
window, not per game.
