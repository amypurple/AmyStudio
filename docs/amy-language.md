# Amy Language Reference

This is the user-facing Amy language reference.

Amy is a compact BASIC-like language for ColecoVision that compiles to Z80 assembly. It is designed for fast game-programming work: clear screen setup, direct sprite control, tile and bitmap helpers, sound playback, typed variables, arrays, records, and inline ASM when precision matters.

Amy is not meant to hide the machine. It makes common ColecoVision work concise while allowing inline ASM anywhere precision matters.

Important status note:
- this file is the **live implemented reference**
- current examples prefer the modern Amy surface syntax
- older spellings are documented only when they explain current cleanup work
- archived historical notes live under `docs/archive/`

This document is the main reference for the Amy source language:
- what is implemented today
- what syntax is canonical today
- what extensions are planned but not implemented yet

## Three rungs: beginner, game, machine

Amy is one language read at three depths. Nobody picks a level; you step down where you stand,
one statement at a time, when you want more control.

| Rung | Who | What you write | What Amy takes care of |
|---|---|---|---|
| **Beginner** | a first game, BASIC habits | `text screen`, `print at`, `set sprite`, `joypad(1).left`, `wait`, `beep` | everything: screen set-up, the frame interrupt, the joystick, safe timing |
| **Game** | a few games made | tiles, objects, sprite flicker, timers, music and effects, `display off` loading, `nmi off` batches | the same, and you start choosing when it happens |
| **Machine** | knows the video chip and OS7 | `vpoke`, `copy ... to vram.*`, `on vblank`, `at` / `align`, `psg`, `asm { }`, `timed asm`, and the [machine-level forms](#machine-level-control): `on nmi ... raw`, `controllers manual`, `service vblank`, `startup skip`, `vdp register` | only what you ask for; each machine-level form prints a note (M201 to M206) listing what you have taken over |

Each statement family below opens with a box naming the form for each rung. The forms in a box all
exist today. **Pro NMI control** (owning the frame interrupt, the start-up and the controller
poll) has landed as the machine-level forms and is named on the Machine rung where it applies.
[Raw statement forms](#raw-statement-forms) emit the bare operation and let the program
manage interrupt timing and VRAM access.

Related pages:

- [Your first hour with Amy](amy-first-hour.md): from hello to a small game.
- [Compiler messages](amy-diagnostics.md): hints, notes, their codes, and how to silence one.
- [What Amy does behind your back](amy-behind-your-back.md): every automatic behaviour, its cost
  in bytes and cycles, and how to take it over.

---

## Design Goals

- Generate predictable Z80 ASM.
- Use the active ColecoVision memory profile, with `memory "..."` only as an optional override.
- Allow direct calls to library routines.
- Allow inline ASM blocks without fighting the compiler.
- Keep declarations explicit enough for ROM/RAM/VRAM planning.
- Read like BASIC; compile close to hand-written Z80.

## Status

Amy is pre-release and still being simplified. The current docs teach the modern Amy spelling first.

Current policy:
- the strict canonical teaching style lives in the manual-oriented reference
- this file teaches the canonical surface first and marks non-canonical forms explicitly
- new demos and new code must use the canonical forms
- planned extensions are listed explicitly near the end of this document and should not be treated as implemented

Removed spellings produce compile errors with fix-it hints pointing to the canonical replacement; the complete list is in [amy-removed-forms.md](amy-removed-forms.md).

Status tags used below:
- **Canonical** — preferred spelling for new code and examples.
- **Removed** — compile error with a fix-it hint.
- **Planned** — design direction only; do not rely on it.
- **Experimental** — compiles, but the behavior or quality bar is not release-grade yet.

Amy style rule: prefer the short form that exposes the machine contract. If a
convenience command hides important VDP, RAM, stack, or NMI side effects, this
reference states those side effects near the command.

---

## Canonical Minimal Program

```basic
cartridge "HELLO AMY/AMY/1986"

' Tiny cartridge starter
text screen
print at 10,11, "HELLO WORLD" ' HUD text
screen on
```

### CVOS Link UART

See [the UART samples](../examples/cvos-link/README.md) for target setup and GearColeco loopback.

### Experimental FujiNet cartridge target

The native Amy mailbox statements reuse the FujiNet transport library.
Select the FujiNet project target and use these statements from foreground
code.

```basic
Present = fujinet present
fujinet begin $71, $52, 1
fujinet param16 $0123
fujinet post Sequence
LinkStatus = fujinet poll Sequence
```

In this READ example the network device has already been opened. Declare
`Present`, `Sequence` and `LinkStatus` as bytes. Poll on later frames until
the result is 1 for success, 0 for pending, or at least $80 for an error.
Impose a timeout and keep one transaction outstanding. After success,
`Length = fujinet reply length` loads a word, and
`Value = fujinet reply byte Index` reads a byte at index 0–255. Check the
index against the returned length. Use `fujinet param8 Value` for a
size-prefixed byte parameter and `fujinet send Value` for a raw payload byte.
Keep mailbox accesses out of NMI handlers.

See [the native OPEN and READ example](../studio/examples-src/fujinet-network-read.alexis).

Select `--target colecovision-fujinet` in the CLI, or start a **ColecoVision
FujiNet** project in Studio. This produces an exact 32 KiB ROM while reserving
`$F800-$FFFF` for the cartridge mailbox, so Amy code and data are limited to
30 KiB. The packager writes the required `FUJI` claim at `$FCFC` automatically.

Low-level, non-blocking mailbox primitives are available through:

```basic
memory "colecovision-fujinet"
include "include/fujinet_mailbox.inc"
```

`FN_PRESENT`, `FN_BEGIN`, `FN_TX_BYTE`, `FN_PARAM8`, `FN_PARAM16`,
`FN_COMMIT_BEGIN`, `FN_POLL` and `FN_REPLY_LENGTH` expose the transport without
freezing NMI-driven sound or controller updates. FujiBus parameters are
size-prefixed: use `FN_PARAM8` or `FN_PARAM16`; reserve raw `FN_TX_BYTE` for
payload bytes. `FN_APPKEY_OPEN_BEGIN` prepares the exact six-byte appkey open
payload, including the reserved byte required by firmware. The program must
post it with `FN_COMMIT_BEGIN`, poll on later frames, impose its own timeout and
never access `$F800` or above from an NMI handler.

For larger projects, choose **ColecoVision FujiNet APPBANK** or use
`memory "colecovision-fujinet-appbank"`. An APPBANK project has one resident
`appbank-window` output and up to eleven `appbank-page` outputs of 8 KiB each.
Page zero occupies `$C000-$DFFF` in the 32 KiB window; reading `$FD80+n`
selects page `n`. `FN_SELECT_APPBANK_PAGE` performs that read. Call it only
from resident code at `$8000-$BFFF` or `$E000-$F7FF`, never from code that is
about to map itself out.

ROM Test & Debug offers deterministic **Presence only**, **TCP loopback** and
**Amy Chess peer** profiles. They validate detection, APPBANK mapping, Network
Device OPEN/STATUS/READ/WRITE/CLOSE framing, NAK handling, timeouts and the
Amy Chess relay protocol without opening an Internet connection. The FujiNet
debugger tab records the bytes sent and received and can simulate a disconnect.
End-to-end public-server validation still requires physical FujiNet or a
compatible external emulator/bridge.

---

## File Shape

```basic
cartridge "NAME/AMY/1986"

asset WarriorPattern from "assets/warrior/pattern.zx0" codec zx0

const TileBase = $00
u16 Score = 0, Lives = 3

text screen
print at 12,10, "DEMO"
screen on
```

### Cartridge metadata

```basic
cartridge "GAME TITLE/PUBLISHER/1986"
cartridge "MAPPY {tm}/NAMCO/1984"
```

Implemented today:
- `cartridge` switches the ROM header to `AA 55`
- the BIOS title string is emitted at `$8024`
- code starts after the zero-terminated title string
- the Studio can preview both the ColecoVision BIOS title screen and the DINA 2-in-1 title screen from the compiled ROM
- the Studio can also preview directly from valid source metadata before compilation
- executable top-level code becomes the implicit `Start`
- falling off the end of `Start` loops forever implicitly for cartridge-style programs; add an explicit `goto MainLoop` when you want that behavior to be obvious

Supported title escapes:
- `{c}`
- `{tm}`

Ordinary quoted Amy strings do not currently have a backslash escape for an embedded
double quote: `\"` is rejected. For tile data, insert character 34 with `{34}`; for
screen output, split the output or emit the quote tile explicitly.

Lowercase letters are accepted in source, but the ColecoVision BIOS title screen is uppercase-only.
The compiler and Studio preview normalize lowercase to uppercase for cartridge title rendering.

### Comments

```basic
' Full-line comment
print at 3,12, "SPECIAL-04" ' Inline note
print at 3,13, "COMPACT PLAYER" rem Another inline comment
```

Implemented today:
- apostrophe comments work on full lines and after code
- `REM` comments were removed; use apostrophe comments
- comment markers inside string literals are preserved as text
- Amy Studio supports `Ctrl+/` (`Cmd+/` on macOS keyboards) to comment or uncomment all selected source lines

Amy does not currently have a block-comment syntax. Use the editor shortcut for temporary multi-line commenting.

### Compile-Time Conditionals

Amy supports a small conditional-compilation pre-pass. Disabled blocks are removed before variables, DATA, assets, includes, and runtime helpers are scanned, so they do not increase ROM size and do not create missing-symbol errors.

Canonical modern form:

```basic
define DEBUG
define TITLE_ONLY

if defined DEBUG and TITLE_ONLY
  asset DebugTitle from "@project/debug-title.pattern.zx0" codec zx0
  print centered at 10, "DEBUG TITLE"
else defined DEBUG
  print centered at 10, "DEBUG GAME"
else defined
  print centered at 10, "NORMAL"
end defined
```

Useful forms:

```basic
if defined DEBUG or TITLE_ONLY
  ' compile this block when either flag exists
end defined

if defined DEBUG and not TITLE_ONLY
  ' compile this block only for debug non-title builds
end defined

if not defined FULL_GAME
  include asm "@project/test-engine.inc"
end defined
```

Rules:
- `define NAME` and `#define NAME` create compile-time flags only; they are not runtime variables and emit no code.
- `if defined NAME` starts a compile-time block. After the first `defined`, bare symbols in the expression mean "is defined", so `if defined DEBUG and TITLE_ONLY` means `DEBUG` and `TITLE_ONLY` are both defined.
- Supported expression words are `and`, `or`, and `not`; parentheses and `defined(NAME)` are also accepted for clarity.
- `else defined CONDITION` starts another compile-time branch in the same block.
- `else defined` is the compile-time fallback branch. Amy intentionally does not use plain `else` for this, so normal runtime `if ... else ... end if` code remains safe inside compile-time blocks.
- `end defined` closes the modern compile-time block.
- Flags are evaluated in source order. A `define NAME` only affects conditionals that appear after it, and only when the `define` itself is in an active compile-time branch.

Legacy-compatible forms remain accepted:

```basic
ifdef DEBUG_HOLES
  print centered at 10, "DEBUG HOLES"
else ifdef
  print centered at 10, "NORMAL"
end ifdef
```

### Source Debug Breakpoints

Amy code can ask the development emulator to stop automatically at a named source location:

```basic
define DEBUG

if defined DEBUG
  debug breakpoint "game_loop"
end defined
```

`debug breakpoint` accepts a quoted identifier beginning with a letter and containing only letters, digits, and underscores. In the current implementation it emits `AMY_ULBL_BREAK_game_loop` plus one unique `NOP`. Those symbol and marker spellings are non-normative codegen details. After compilation, the local development emulator discovers every such symbol and arms it automatically on Run and Reset. The Breakpoints panel shows it as `source: game_loop`.

In Amy Studio, the preferred workflow is to click an executable line's gutter. A red marker creates a normal breakpoint; Shift-click or right-click opens a condition editor for forms such as `Score >= 10`, `Lives = 0`, or `$712F <> 3`. Conditions support `u8`, `i8`, `u16`, and `i16` values. They are stored as project metadata, injected only into the source copy sent to the compiler, and never alter the visible Amy listing.

When a condition is false, the recorder continues automatically. When it is true, execution pauses and Amy Studio selects and highlights the corresponding source line. Gutter breakpoints are intended for development and remain absent from a project that does not define them.

Keep source breakpoints inside a compile-time debug block. Removing `define DEBUG` removes both the symbol and marker byte from the release ROM. Use `test checkpoint` instead when the location identifies a repeatable automated-test assertion rather than an interactive debugging stop.
### Symbolic ROM-Test Checkpoints

A debug-only build can expose stable execution points to the GearColeco test runner:

```basic
define ROM_TEST_CHECKPOINTS

if defined ROM_TEST_CHECKPOINTS
  test checkpoint "player_over_cat"
end defined
```

`test checkpoint` accepts a quoted identifier containing letters, digits, and underscores, beginning with a letter. The current implementation emits the symbol `AMY_ULBL_TEST_player_over_cat` plus one `NOP`, giving the emulator a unique executable breakpoint address. Those exact symbol and marker spellings are non-normative codegen details. Keep checkpoints inside a compile-time block so release builds contain neither the symbol nor the marker byte.

The checkpoint does not perform an assertion itself. The ROM test suite resolves it through the generated `.sym` file, stops before the marker executes, then may inspect RAM, VRAM, VDP state, sprites, or a screenshot. A finite frame budget remains mandatory and becomes the timeout if the checkpoint is never reached.
C-style forms remain accepted for familiarity:

```basic
#define DEBUG_HOLES
#ifdef DEBUG_HOLES
  print centered at 10, "DEBUG HOLES"
#else
  print centered at 10, "NORMAL"
#endif
```
Statement conventions used throughout this document:

- `Name` — source identifier
- identifiers are case-insensitive across variables, labels, subs, functions, data and types; `Ty` and `TY`, or `f560` and `F560`, are the same name
- identifiers cannot collide with Amy keywords or builtins; for example, use `UpdateGame`, `MoveStep` or `ScenePicture` rather than `Update`, `Step` or `Picture`
- `X,Y` — name-table column, row (`u8`)
- `W,H` — width, height (`u8`)
- `N`, `Count`, `Digits` — numeric literal or `u8` variable
- `vram.pattern`, `vram.color`, `vram.name` — VRAM target families
- `into Var` — write result into destination
- `to Dst` — copy or assign to destination
- `from Src` — read or subtract from source
- `at X,Y` — name-table coordinates, not pixel coordinates

### Reserved identifiers

The following names are language keywords or builtins and cannot be reused as variables, labels,
data blocks, types, subs or functions. Matching is case-insensitive.

```text
and or not if then else elseif do loop while until for to step next downto
select case goto return exit continue sub function const data restore read memory
asset codec picture bitmap sprite16 cartridge bank overlay screen display nmi graphics
text cls print put fill vpoke vpeek vram decompress copy define show sprites sprite
hitbox hide clear update swap wipe play stop mute sound song dsound tripcm enable
disable reset spinner spinners random floor fraction highbyte lowbyte highword lowword
sqrt log exp format fixed ufixed fixed32 fp5 float bool bcd u8 u16 u32 i8 i16 i32
joypad keypad vdp status frame on wait choose fire true false
```

---

## Variables and Declarations

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `u8 Lives = 3`, `u16 Score`, `u8 Stars[32]`, `bcd digits 6 Score` | places every variable, clears them all to 0 at start |
> | Game | records, `const`, `enum`, overlays and scenes | shares RAM between screens that are never active together |
> | Machine | `u8 State at $7300`, `u8 Ring[32] align 256`, `peek( )` / `poke( )`, `address of` | checks overlaps and the RAM window; nothing else |


### Global variables

Global declarations live at top level (outside any `sub` or `function`).

```basic
u8  Pad1 = 0, Pad2 = 0
u16 Score = 0, HighScore = 0
i8  Delta = -1, StepAmount = 1
i16 Velocity = 0, Gravity = 1
bool Ready = false, Paused = false
bcd digits 4 Coins, Gems
bcd digits 4 Timer = StartTimer
bcd digits 8 Score8, Best8
u8 Pattern[32]
u16 HighScores[10]
u8 Board[8,8]
```

#### Placing a variable: `at` and `align`

*Machine rung.* Amy normally chooses where each variable lives. Two attributes let you choose.

```basic
u8 Ring[32] align 256      ' start on the next 256-byte boundary
u8 State at $7300          ' exactly this address
u8 Speed at $7301 = 2      ' placement comes before the initializer
```

- `at Address` pins a global to an address inside the user RAM window of the target.
- `align N` starts it on the next boundary; `N` is a power of two.
- A declaration takes one or the other, written before an optional initializer.
- Amy checks the whole allocation for overlaps and for available RAM, and counts any gap below the
  highest allocation when it reports stack headroom.
- Stack locals, packed `bool` scalars, records and `bcd` declarations do not take placement
  attributes.
- `data Name bytes align 256` aligns a ROM table the same way; see
  [MegaCart project layout](megacart-project-layout-2026-09-29.md) for `in fixed` and
  `import fixed`.

**Order matters.** Variables are placed in the order they are declared, and a pinned address
moves the place where the next one goes. Declare aligned and ordinary variables first, pinned ones
last, as above. Written the other way round (`u8 State at $7300` first), `Ring` would be placed
after `$7300`, where the next 256-byte boundary is outside user RAM. The compiler reports that as
an order problem (hint B133) and names the line to move.

Compile-time constants may also be grouped as enums:

```basic
enum PlayerFrame:
  Standing = 0
  Jumping = 4
  Falling = 8
end enum
```

Enums emit the same kind of constants as `const`. Omitted enum values
auto-increment from the previous value, starting at `0`. Enums are not strict
runtime types yet, and bitwise flag operators are deferred to a later phase.

Records are available for grouped global data and stack-local scalar values:

```basic
record Piece:
  u8 X
  u8 Y
  u8 Tile
  u8 Flags
  u8 HistoryX[8]
  u16 Bonuses[3]
end record

Piece Pieces[4]
const MaxClouds = 4
Piece MorePieces[MaxClouds]
```

`record` is the canonical Amy spelling. `struct` was removed; use `record`.

Current implemented record scope:
- top-level record definitions
- top-level record variables
- top-level arrays of record, including compile-time constant lengths
- zero-initialized scalar record variables inside a sub or function
- zero-initialized arrays of records inside a sub or function
- field access such as `PieceVar.X` and `Pieces[I].Tile`
- nested record fields such as `PieceVar.Pos.X` and `Pieces[I].Pos.Y`
- fixed scalar array fields, including `fixed32`, such as `PieceVar.HistoryX[I]` and `Pieces[P].Bonuses[2]`
- scalar `fixed32` fields with the same assignment, comparison, and arithmetic semantics as standalone values
- packed scalar BCD fields such as `bcd digits 6 Score`

Local records and local arrays of records use the routine stack frame, so nested calls
receive independent storage and do not increase permanent global RAM. They currently
require zero initialization. Local record arrays accept the same compile-time constant
lengths, indexed field access, and both `for each Element in Array` and
`for each Element, Index in Array` syntax as global record arrays.
Qualified byte and word fields can be used directly as the right operand of `+=` and
`-=`, including fields reached through local records, global records, arrays, or overlays.

```basic
sub MoveTemporary:
  Piece Work = 0
  Work.X = 12
  Work.HistoryX[0] = Work.X
  return
end sub
```

Scalar array fields are byte-packed with no pointer, descriptor, or alignment padding.
`u8 Values[8]` occupies exactly 8 bytes, `u16 Values[3]` exactly 6 bytes, and
`u32 Values[3]` exactly 12 bytes. Literal
indexes are folded into direct addresses; runtime indexes use compact address arithmetic
and are not unrolled. Field lengths must be compile-time constants from 1 through 255.

Typed ROM templates can initialize a complete record array with one checked block copy:

```basic
data LevelTwoFlies records Actor
  40,48,6,5,FlyFlying
  200,88,-6,4,FlyFlying
  120,144,5,-6,FlyFlying
end data

Actor Flies[3]
copy LevelTwoFlies to Flies
```

`data Name records Type` follows the record field order. Each row must provide exactly one value per field. `copy Template to Array` requires the same record type and exactly the same number of rows/elements, then emits a direct ROM-to-RAM `LDIR`; it has no runtime helper.

A larger typed table can also hold several fixed-size templates. Select a byte offset at runtime and provide a constant `count` that exactly fills the destination:

```basic
data LevelOffsets bytes = 0,20,40,60
data LevelFlies records Actor
  ' Four consecutive 20-byte level templates.
end data

Actor Flies[4]
u8 LevelOffset = 0
LevelOffset = LevelOffsets[Level - 1]
copy LevelFlies + LevelOffset count 20 to Flies
```

This checked slice form still requires matching record types. Its `count` must be a compile-time constant exactly equal to the destination array size; partial initialization is rejected. Offsets are byte offsets, so an explicit offset table is often clearer and cheaper than runtime multiplication on Z80.

Records support scalar and fixed-array fields using `u8`, `i8`, `u16`, `i16`, `u32`,
`i32`, `fixed`, `ufixed`, and `bool`, packed scalar `bcd digits N` fields, plus nested-record fields
and one-level arrays of fixed-size records:

```basic
record Actor:
  u8 X
  u8 Y
  i8 DX
  i8 DY
end record

const MaxEnemies = 4

record GameMemory:
  Actor Enemies[MaxEnemies]
  bcd digits 6 Score
end record

GameMemory GameRam
GameRam.Enemies[I].X += 1
```

Fixed array lengths may be decimal or hexadecimal literals, or named integer constant
expressions known at compile time. Constants may reference other constants, including
forward references, and produce the same ROM layout and code as literals.

Two records of the same declared type can be copied directly:

```basic
Actor Source
Actor Destination
Destination = Source
SceneRam.Game.Player = Source
```

Whole-record assignment emits one inline Z80 `LDIR`; it allocates no pointer or helper
RAM. It accepts global and stack-local records, nested scalar record fields, overlay
parts, global or local record-array elements, and qualified overlay record-array
elements. Runtime indexes are evaluated once per operand using the normal checked
record-array address lowering. A copy between two aliases of the same static overlay
address is removed as a no-op. Different record types, invalid or wider indexes, and
pointer-backed `with` aliases are rejected rather than guessed.

Whole records of the same declared type can also be compared for byte-for-byte equality:

```basic
if Current = Saved then Match = 1
if Actors[I] <> Template then Changed += 1
```

`=` and `<>` emit an inline counted byte comparison with no helper RAM. The same global,
local, nested, overlay, and indexed operands accepted by whole-record assignment are
supported, and each runtime index is evaluated once. Ordering comparisons such as `<`
or `>` and different record types are rejected because records have no implicit ordering
semantics.

Indexed paths may combine a record-array index with a scalar array-field index, as in
`Container.Items[I].Flags[J]`. Each index contributes its own checked byte stride to the
address calculation. Constant indices are range-checked; runtime indices must be byte
expressions and have no implicit bounds check. Recursive record fields remain deferred.
Direct primitive 2D record fields are supported and documented below.

Repeated accesses to one record-array element should use a lexical alias:

```basic
with Ghosts[G] as Ghost
  Ghost.X += 1
  Ghost.HiddenTile = Tile
  Ghost.MoveTimer -= 1
end with
```

`Ghosts[G]` is evaluated once when entering the block. `Ghost` is a reference to the original element, never a copy, so writes immediately affect `Ghosts[G]`. Amy stores one hidden two-byte pointer and addresses fields with constant offsets. Nested aliases are allowed when their names differ, and an alias can be passed to a compatible `ref RecordType` parameter. The current safe implementation accepts `with` in `Start` and in routines proven non-reentrant; recursive and NMI-reachable routines are rejected until activation-local alias pointers are implemented.

Labels and jumps inside the same record-array alias block are valid, and code may jump out of
the block. A jump from outside into the block is rejected because it would bypass initialization
of the hidden alias pointer.

An overlay part can use the same readable block form as a pointer-free lexical alias:

```basic
with ArcadeRam.Reversi as R
  R.CursorX = 4
  R.Board[R.Cell] = R.CurrentPiece
end with
```

Unlike a record-array alias, an overlay alias stores no pointer and reserves no RAM. The
compiler expands `R.` to `ArcadeRam.Reversi.` before semantic analysis, while preserving
source line numbers, strings, and comments. Fully qualified and aliased versions therefore
produce byte-identical ROMs. Alias names must be distinct while nested, and an unknown
overlay or part is rejected by the normal qualified-operand resolver.

A global record can use the same zero-cost form:

```basic
PlayerState Player
with Player as P
  P.X = 12
  P.Score += 100
end with
```

This is also lexical expansion: it reserves no alias pointer and produces the same ROM as
writing `Player.X` and `Player.Score`. A scalar or unknown root cannot become a record through
an alias; its qualified fields are rejected normally.

Current record limits:
- no recursive records or 2D fields reached through nested record fields yet
- no whole-record assignment through pointer-backed aliases
- no whole-record comparison through pointer-backed aliases
- no arrays of BCD fields yet; BCD fields are scalar
- record array-field lengths are compile-time constants in `1..255`; runtime indexes have no implicit bounds check

For a pointer-backed `with Items[I] as Item` alias, assign or compare individual fields,
or use the original complete record operand (`Items[I]`) for a whole-record operation.
Amy rejects a whole-record alias operation explicitly rather than treating the alias as a scalar.

### RAM overlays and scenes (experimental)

An overlay reuses one physical RAM region for two or more mutually exclusive record
layouts:

```basic
record MenuMemory:
  u8 Selection
  u8 Blink
end record

record GameMemory:
  u8 PlayerX
  u8 PlayerY
  u8 EnemyX[8]
end record

overlay SceneRam
  Menu as MenuMemory
  Game as GameMemory
end overlay

SceneRam.Menu.Selection = 1
SceneRam.Game.PlayerX = 96
```

Every access must use the complete `Overlay.Part.Field` name. All parts begin at the
same address, so `SceneRam.Menu.Selection` and `SceneRam.Game.PlayerX` deliberately
refer to the same byte. The physical reservation is the size of the largest part;
the Studio RAM report also shows the sum of logical part sizes and the bytes saved.
Nested scalar records, fixed scalar arrays, and one-level record-array fields use their
normal packed record layout. A record-array element address is `field base + index *
record size`; its members retain their constant record offsets. The compiler emits
distinct `AMY_SCENE_*` aliases even where addresses match. ROM TEST & DEBUG receives
structured metadata for those aliases and displays the qualified Amy name, type, width,
and shared-overlay status. Without an active-part binding, the debugger reports the
active part as unknown instead of guessing which alias owns the live byte. A complete typed record data
table can initialize a qualified record-array field with `copy ... to Overlay.Part.Items`.
Fixed scalar arrays can be copied in either direction between local/global storage and
qualified overlay fields, for example `copy SceneRam.Game.Lookup to SavedLookup count 8`.
Packed BCD fields retain their declared digit count inside an overlay and occupy
`ceil(digits / 2)` bytes without alignment padding. Assignment, `inc`, `dec`, `+=`,
`-=`, comparisons, `clear`, same-digit-count copies, formatting, and canonical typed
printing accept complete names such as `SceneRam.Game.Score`.
Wide `u32` and `i32` scalar and array fields likewise support assignment, same-type
binary `+`/`-`, fitting integer literals, and `inc`/`dec` through complete record or
overlay-qualified names.
Qualified byte fields are also valid where the regular typed operand pipeline is used,
including canonical `Field = get char at X,Y`, `play sound Field`, `stop sound Field`,
and canonical typed printing such as `print Field at X,Y`.

Amy currently supports one overlay group per program. Raw overlays provide allocation,
qualified access, aliases, and accurate RAM accounting. The program must use only the
part owned by its current state and initialize that part before reading it. Overlay
addresses must not be passed by `ref`, stored in address tables, or accessed from opaque
ASM in portable code.

An optional debugger binding connects overlay parts to a typed state machine without
changing program execution:

```amy
u8 ActiveScene = Scenes.Menu
bind overlay SceneRam to ActiveScene using Scenes
```

Every overlay part name must match a state name in `Scenes`, and the selector must be a
global `u8`. The compiler adds an `activeWhen` predicate to every qualified field. ROM
TEST & DEBUG then suppresses watches for inactive aliases sharing the same physical byte.
The program remains responsible for assigning `ActiveScene`; zero means no part is active.

For compiler-managed lifecycle and dispatch, declare scenes whose names match the overlay
parts:

```amy
scene Menu uses SceneRam.Menu
  on enter MenuEnter
  on frame MenuFrame
end scene

scene Game uses SceneRam.Game
  on enter GameEnter
  on frame GameFrame
end scene

text screen
enter Menu
screen on
MainLoop:
  if RequestedScene = Scenes.Game then
    RequestedScene = 0
    enter Game
  end if
goto MainLoop
```

`Scenes.Menu` and `Scenes.Game` are compiler-generated one-based `u8` constants; zero
means that no scene owns the overlay. `enter SceneName` is mainline-only. It preserves
the previous VDP R1/display state, disables NMI, marks every overlay part inactive,
calls the parameterless `on enter` subroutine, activates the new part, and restores the
previous VDP state. This guarantees that the NMI never observes a half-initialized part.

The compiler also owns the program's single `on frame` hook and dispatches it to the
active scene's parameterless frame subroutine. A project using scenes therefore cannot
declare a separate top-level `on vblank` hook. Frame handlers run in NMI:
keep them short and nonblocking. Their reachable call paths reject `wait`, `pause`, NMI,
screen/display changes, scene transitions, and inline ASM. Enter paths reject blocking
waits and attempts to enable NMI/display before initialization finishes. Request a scene
change through a permanent global such as `RequestedScene`; mainline performs `enter`.

Scene ownership follows the static call graph. A routine that accesses
`SceneRam.Menu.*` must be reachable from Menu only; it cannot be shared with another
scene or access `SceneRam.Game.*`. Helpers shared by several scenes remain valid when
they use only parameters, locals, constants, or permanent RAM. This fail-closed rule
prevents one scene from silently interpreting another part's bytes at the shared address.

During development, opt in to deterministic missing-initialization diagnostics:

```amy
define AMY_DEBUG_SCENE_POISON
```

Before every `enter`, the compiler marks the physical overlay bytes with `$CD` while the
active-scene selector is zero and NMI is disabled. The target initializer must overwrite
every field it needs; ROM TEST & DEBUG marks an active field still filled with `$CD` as
`POISON` when the Memory Map is opened or refreshed, and the same value can drive a
conditional breakpoint. Compiler metadata identifies `$CD` as the active debug poison.
Remove the define for release builds: no poison helper, call, or runtime cost is emitted
when the mode is absent.

See `Amy Scenes and Overlays Lab` for an executable three-scene example. See `Amy Scene
Poison Self-Test` for a ROM-tested field intentionally left uninitialized.

Same-type declarations can share one line:

```basic
u8 PlayerX = 12, PlayerY = 16, PlayerDX = 1, PlayerDY = 0
bool Ready = false, GameOver = false
bcd digits 4 Coins, Bonus
bcd digits 8 Score8, Best8
```

### Debugging With Raw Bytes

For low-level debugging, you can copy the raw bytes of a scalar numeric value into a `u8` buffer:

```basic
copy bytes of Value to Buffer
print hex Value at X,Y
format hex Value into Buffer
```

Supported scalar sources:
- `u8`, `i8`
- `u16`, `i16`
- `fixed`, `ufixed`
- `u32`, `i32`
- `fixed32`
- `fp5`

Example:

```basic
fixed32 Number32 = 1.5
u8 Bytes[4] = 0
u8 HexText[14] = 0

copy bytes of Number32 to Bytes
print hex Number32 at 0,3
format hex Number32 into HexText

print Bytes[3] at 20,3 digits 3
print Bytes[2] at 24,3 digits 3
print Bytes[1] at 28,3 digits 3
print Bytes[0] at 32,3 digits 3
```

Notes:
- numeric storage is little-endian
- `Bytes[0]` is the lowest byte
- for readable 32-bit debug output, print `Bytes[3] Bytes[2] Bytes[1] Bytes[0]`
- `print hex` and `format hex` show raw memory bytes in little-endian order, as two-digit hex pairs separated by spaces
- required hex buffer width is `bytes * 3 - 1`, so `u8` needs 2 chars, `u16/fixed` needs 5, `u32/fixed32` needs 11, and `fp5` needs 14

For `fixed32 Number32 = 1.5`, the expected raw bytes are:

```basic
000 001 128 000
```

For `ufixed Tiny = raw $0001`, `print hex Tiny at X,Y` shows:

```basic
01 00
```

That means the raw 8.8 fixed-point value is one least-significant fractional unit, not the integer value `1`.

Without `raw`, fixed-point literals are value literals, even when written in hex:

```basic
ufixed One = 1.0       ' value syntax, raw storage $0100, print hex shows 00 01
ufixed AlsoOne = $0001 ' hex value syntax, same value intent as integer 1
ufixed Lsb = raw $0001 ' exact storage bits, value is 1/256
```

Use normal decimal or hex value syntax for game logic. Use `raw $xxxx` only for
special cases where the exact memory representation matters.

This is useful for separating:
- arithmetic bugs
- formatting bugs
- sign or endianness mistakes
- copy/store bugs

Older removed forms are kept in the development archive, not in the release-facing teaching path.

### Local variables

A typed declaration **inside** a `sub` or `function` becomes a procedure-local variable.

```basic
sub update_player:
  u8 TempX = 0, TempY = 0
  i16 Delta = -1, Accel = 0
  bool Dirty = false, Clamped = false
  u8 Scores[8] = 0
  return
```

Current implementation status:
- names are case-insensitive across visible scopes; a local such as `dx` cannot reuse a visible global/data name such as `DX`
- locals are initialized at procedure entry and released logically on return
- routines with parameters, functions, recursion-sensitive bodies, arrays, BCD, `bool` packs, and `fp5` locals use an `IX`-based stack frame
- simple scalar locals in parameterless leaf `sub` routines may be placed in private static RAM (the exact internal symbol name is non-normative) to avoid the IX prologue/epilogue
- this static-local optimization is a codegen detail; the Amy source still sees procedure-local variables, not globals
- recursive and re-entrant code keeps stack-backed locals where distinct active invocations are required
- proven non-reentrant routines whose parameters and locals are scalar `u8`/`i8`/`u16`/`i16` may use the frameless static ABI: callers and callees use private static cells whose exact internal symbols are non-normative
- direct or mutual recursion, NMI reachability, `ref`, aggregate/unsupported locals, unresolved ASM transfers, and non-data project includes conservatively retain the IX stack ABI
- readable ASM project includes preserve frameless optimization only when every substantive line is provably a label, constant, or data directive; unknown syntax fails closed
- handwritten ASM transfers to parameterized Amy routines force those targets to retain the
  stack ABI; conditional byte and direct word calls are covered by five-profile ROM tests

Accepted local scalar declarations: `u8`, `i8`, `u16`, `i16`, `u32`, `i32`, `bool`, `fixed`, `ufixed`.
Local `u8` and `u16` arrays are supported.
Local `bcd` variables are supported.
Local `u32`/`i32` arrays are supported.

Important current nuance:
- stack-friendly routine parameters are implemented
- recursion is now a valid design target
- local `u32` / `i32` scalars and arrays support arithmetic, bitwise operations, shifts,
  assignments, arguments, and returns using stack-backed storage when required
- `ref u32` / `ref i32` parameters mutate addressable wide variables without copying

Global and local `fixed`/`ufixed` arrays support indexed assignment and compound arithmetic.
The same indexed operations work for fixed-array fields in records and RAM overlays.
Natural `fixed`/`ufixed` multiplication and division expressions are also valid, for
example `Result = Left * Right` and `Result = Left / Right`. Unsigned 8.8 expressions
retain the full `0.0 .. 255.99609375` domain instead of using signed arithmetic.

Local-frame contract for inline ASM:
- inside a routine with locals or parameters, treat `IX` as the frame pointer
- inline ASM may use `AF`, `BC`, `DE`, and `HL` as scratch unless the surrounding
  Amy code needs a value you produced intentionally
- preserve `IX`, `SP`, and any RAM runtime state you do not explicitly own
- if inline ASM calls a BIOS or runtime routine, document the registers and RAM
  bytes it clobbers in a comment above the block

### Compile-time constants

```basic
const TileBase = $00
```

`const` declares a compile-time constant.

---

## Type Model

| Type | Meaning | Storage |
|---|---|---|
| `u8` | 8-bit unsigned value | 1 byte |
| `i8` | 8-bit signed value | 1 byte |
| `bool` | logical flag | packed bit (global) / 1 byte (local) |
| `u16` | 16-bit unsigned value | 2 bytes |
| `i16` | 16-bit signed value | 2 bytes |
| `fixed` | signed 8.8 fixed-point | 2 bytes |
| `ufixed` | unsigned 8.8 fixed-point | 2 bytes |
| `fixed32` | signed 16.16 fixed-point | 4 bytes, little-endian |
| `u32` | 32-bit unsigned integer | 4 bytes, little-endian |
| `i32` | 32-bit signed integer | 4 bytes, little-endian |
| `fp5` | historical 5-byte floating-point real | 5 bytes |
| `bcd digits N` | packed BCD with 1..12 decimal digits | `ceil(N/2)` bytes |
| `Type[N]` | fixed-size array | N × element size |

`fixed` ranges from `-128.0` through `127.99609375`; `ufixed` ranges from
`0.0` through `255.99609375`. Arithmetic wraps in the underlying 16-bit 8.8
representation, just like integer arithmetic on the Z80.

`fixed32` comparisons preserve all 16 fractional bits. Decimal value literals are
scaled automatically, so `if Distance >= 1001.5 then` compares against the 16.16
value; use `raw $03E98000` only when exact storage bits are intended.

Array lengths may be numeric literals or compile-time constant integer expressions,
for example `const MaxClouds = 4` followed by `u8 CloudX[MaxClouds]`.

The `N` in `bcd digits N` may likewise be a literal or named numeric constant from
1 to 12. It determines RAM layout at compile time and therefore cannot be a variable.

BCD values with different declared widths may be compared directly. Amy compares them
numerically by extending the shorter value with leading zero digits; storage width does
not change the value or make the comparison invalid.

Global `bool` variables are bit-packed: up to 8 globals share one byte. Source code uses them as normal named flags.
Comparisons may be assigned directly to a flag, for example `Hit = Row > 4`; the result is normalized to `true` or `false`.

Legacy scalar aliases such as `byte`, `word`, `integer`, `char`, `int`, `long`, and `boolean` are removed. Use canonical typed names only.

FP5 note:
- `fp5` is the canonical source spelling for the historical 5-byte real type
- `float` was removed; use `fp5`
- fixed-length global and local arrays use `fp5 Values[Count]`; each element occupies
  five bytes and accepts constant, byte-variable, or byte-expression indexes
- indexed FP5 values support assignment, copy, comparison, `+=`, `-=`, `*=`, `/=`,
  `clear`, `format`, direct `print`, `abs`, `sqrt`, `log`, `exp`, `sgn`, `int`, `random`, and two-way
  `fixed32` conversion; constant indexes are bounds-checked
- FP5 fields inside records and overlays are not part of this array support
- direct assignments between scalar `fp5` and `fixed32` values perform a numeric
  conversion; they do not copy the incompatible raw representations
- mixed `fp5`/`fixed32` arithmetic expressions remain invalid; convert through an
  assignment before doing arithmetic in the chosen type
- direct `fixed` or `ufixed` to `fixed32` assignment widens 8.8 to 16.16 without
  losing precision; `fixed32` to signed `fixed` drops the lowest 8 fractional bits
- `fixed32` to `ufixed` remains invalid because negative-value handling requires an
  explicit saturation or rejection policy

Comparison signedness is inferred from operand types:

```basic
if signed Delta < 0 then ...
if unsigned Score > Limit then ...
while signed VelocityY <= 0
```

- same-width signed operands use signed comparisons; unsigned operands use
  unsigned comparisons
- mixed 8/16-bit integer operands are promoted without truncation; a signed and
  unsigned mixture preserves the mathematical values, so `i16 -1 < u8 255`
  is true while `u16 65535 > i8 -1` is also true
- `fixed` and `ufixed` comparisons retain all 8 fractional bits; `fixed32`
  retains all 16 fractional bits
- BCD and FP5 use their numeric comparators, not their raw byte ordering
- explicit `signed` / `unsigned` remains available as an intentional override
  or ambiguity breaker

The compiler may exchange the operands to use a smaller instruction sequence.
This preserves `=` and `<>` and reverses relational direction (`0 < X` becomes
`X > 0`); it never changes the truth condition.

### Expression Precedence

Use parentheses when in doubt. Amy is meant to be quick to write, not clever to
decode.

| Priority | Form | Notes |
|---:|---|---|
| 1 | `Name(...)`, `Arr[I]`, `Rec.Field` | Calls, indexing, record fields |
| 2 | unary `+`, `-`, `not`, `~` | Negation, boolean not, bit complement |
| 3 | `*`, `/`, `%`, `mod` | Implemented where the target type supports it |
| 4 | `+`, `-` | Integer/fixed/fp5 support depends on type |
| 5 | `<<`, `>>` | Fixed shift counts in current codegen |
| 6 | `=`, `==`, `<>`, `<`, `<=`, `>`, `>=` | Add `signed` / `unsigned` when needed |
| 7 | boolean conditions | Prefer simple `if Flag then` style |

Expression codegen is intentionally partial. If a form fails to compile, split
it into two assignment lines rather than hiding the machine cost in a complex
expression.

### Fixed 8.8 to Byte Casts

Amy accepts the common sprite-position cast directly:

```basic
ufixed X8 = 96.5
fixed  V8 = -2.25
u8 ScreenX = X8   ' integer byte, same as highbyte X8
i8 SpeedY  = V8   ' signed integer byte, same as highbyte V8
```

This is compiled as a high-byte load from the 8.8 value. It has no runtime helper.
Amy keeps the rule narrow on purpose: unsigned 8.8 casts to `u8`, signed 8.8 casts to `i8`. Use `highbyte`, `whole`, or an explicit temporary when the signedness is intentionally different.

Fixed 8.8 numeric literals and supported byte conversions use fixed-point values:

```basic
ufixed X = 8      ' stores $0800
ufixed Half = 1.5 ' stores $0180
u8 ScreenX = X    ' reads the integer byte, 8
```

Direct assignments between a 16-bit integer variable and an 8.8 fixed-point
variable currently copy the stored word. For example, a stored integer word
`$0200` becomes `2.0` in 8.8 format. Use `whole` for the integer part when
converting an 8.8 value to an integer by value.

Comparisons keep full fixed-point precision. `if X > 8 then` compares `X` against `$0800`, so `8.5 > 8` is true. Use `if whole X > 8 then` only when you intentionally want to ignore the fractional byte.

### 8/16-bit Extraction Helpers

```basic
highbyte Value      ' high byte of a u16/i16/fixed
lowbyte  Value      ' low byte of a u16/i16/fixed
whole    FxPos      ' integer part of a fixed / future fixed
fraction FxPos      ' fractional byte of a fixed / future fixed
highword Value32    ' upper 16 bits of a u32/i32
lowword  Value32    ' lower 16 bits of a u32/i32
highword(Value32)   ' parenthesized forms are equivalent
lowword(Value32)
```

---

## Subroutines and Functions

### Sub (no return value)

```basic
sub DrawBorder:
  fill row 0 from 0 count 32 with $01
  return

sub DrawSprite(u8 X, u8 Y, u8 Pattern):
  set sprite 0 to Y,X,Pattern,15
  update sprites
  return
```

```basic
DrawBorder
DrawSprite(10, 20, 1)
```

Forms:

```basic
sub Name:
sub Name(Type param, Type param, ...):
end sub
exit sub
```

Parameters are passed by value unless prefixed with `ref`. Value parameters support
`u8`, `i8`, `u16`, `i16`, `fixed`, and `ufixed`; literal and computed arguments are copied into
the routine's ABI storage before the call. Both frameless static and IX-stack calls are
five-profile ROM-tested.

A ROM symbol address may be passed to a `u16` value parameter with `@Label`. This
is useful for zero-ended text and custom data readers without a global pointer:

```basic
data Greeting chars "HELLO{0}"

sub ShowText(u16 Address):
  C = peek(Address)
  ' ...
  return

ShowText(@Greeting)
```

`@Label` is an address, not a byte value, and is therefore rejected for `u8` or
`i8` parameters. It may also be assigned directly to a `u16` or `i16` pointer:

```basic
u16 MessageAddress = 0
MessageAddress = @Greeting
MessageAddress = MessageAddress + @Greeting  ' runtime byte offset plus ROM base
```

Address arithmetic accepts `u16 + @Label`, `@Label + u16`, and subtraction in
either order. Amy performs the calculation as a full 16-bit pointer operation;
it does not truncate the runtime offset to one byte.

Direct string-literal routine arguments are not supported.

Behavior:
- `end sub` closes the current subroutine explicitly
- if a `sub` reaches another `sub` before `end sub`, execution falls through into the next subroutine body
- if the file ends with an open `sub`, Amy adds the closing return implicitly at end of file
- `function` blocks close after a terminal `return Value`; `end function` was removed

Subroutine termination style:
- every ordinary `sub` should end with `return`, `exit sub`, `goto Label`, or
  `loop forever` before the next `sub` / `function`
- do not write `end sub` immediately after `return`; it is redundant and hidden
  by Studio examples
- do not rely on accidental fall-through; on Z80, code keeps executing until a
  `ret`, `jp`, branch, or loop stops it
- intentional fall-through is allowed only for low-level ASM-style tricks and
  should be marked with a comment immediately before the next `sub`

```basic
sub DrawHead:
  put char HeadTile at X,Y
  ' intentional fall-through into DrawTail
sub DrawTail:
  put char TailTile at OldX,OldY
  return
```

Removed procedure aliases and parser-level cleanup leftovers are summarized near the end of this document.

### Ref parameters (by reference)

`ref` passes the *address* of a variable instead of a copy, so the sub can
mutate the caller's data — the Amy equivalent of a C pointer parameter
(`void move(Actor *a)`). Records are always passed `ref`; scalars may be.

```basic
record Actor:
  u8 X
  u8 Y
  u16 Score
end record

Actor Hero
Actor Foes[3]
u8 Lives = 3

sub MoveActor(ref Actor A, u8 Dx):
  A.X += Dx
  A.Score += 10
  return

sub LoseLife(ref u8 V):
  dec V
  return
```

```basic
MoveActor(Hero, 3)      ' pushes @Hero (a constant address)
MoveActor(Foes[1], 2)   ' constant index folds to a constant address
LoseLife(Lives)
LoseLife(Hero.Y)        ' any addressable byte works
```

Stack-local records and indexed elements of stack-local record arrays are also valid
`ref RecordType` arguments. Amy computes their `IX`-relative address at the call site;
they do not require a global or static RAM alias.

Rules:
- allowed target types: `ref u8`, `ref i8`, `ref u16`, `ref i16`, `ref u32`, `ref i32`,
  `ref fixed`, `ref ufixed`, `ref fixed32`, and `ref RecordType`
- a record parameter **must** be `ref` (records are never copied)
- the argument must be an addressable variable of the exact same type:
  a global, a record field, an array element, a local, or another `ref` parameter
  (forwarding). Literals and expressions are compile errors.
- overlay-qualified fields cannot be passed by `ref`; their address has part-scoped
  lifetime and must not cross a routine boundary. Pass a copied value instead.
- reference arguments require the exact declared type, not merely the same byte width;
  `u16` cannot bind to `ref fixed`, and `i16` cannot bind to `ref u16`
- `ref` is not supported for `fp5`, `bool`, `bcd`, or whole arrays (yet) — declaring
  one is a compile error, never wrong code

Representative generated code (non-normative) — no runtime helper, no copy; the slot holds a 2-byte address
and every access dereferences through HL with constant offsets:

```asm
; caller: MoveActor(Hero, 3)
    ld hl,$0003
    push hl            ; Dx
    ld hl,$7020        ; @Hero — folded to a constant
    push hl
    call AMY_UPROC_MoveActor

; callee: A.Y += 1   (Y is at offset 1 in Actor)
    ld l,(ix+4)        ; load the pointer from the stack slot
    ld h,(ix+5)
    inc hl             ; + field offset (inc hl for offsets 1-3, ld de,N above)
    ld a,(hl)
    add a,1
    ...
    ld (hl),a
```

### Function (returns a value)

```basic
function AddTwo(u16 A, u16 B) as u16
  return A + B

function IsReady as u8
  return 1
```

```basic
Score = AddTwo(3, 4)
if IsReady == 1 then
  print at 10,8, "GO"
end if
```

No-argument functions can be used by name when no variable has the same identifier.

Forms:

```basic
function Name as Type
function Name(Type param, ...) as Type
  return Value
```

Current style rule:
- call procedures directly as `Name(...)` or `Name`
- use `Name(...)` directly where an expression value is wanted
- `call Name(...)` is removed from the language surface
- do not use a procedure-style call when you actually need the return value
- the preferred function terminator is `return Value`; do not write
  `end function` immediately after a terminal return
- a top-level terminal `return Value` closes the function immediately; declarations
  and executable mainline code may follow it
- a `goto` inside a function cannot jump forward past that closing return; place the
  target label before the final `return Value`, or express multiple exits with `if/else`
- a function that reaches the next routine or the end of file without a terminal
  `return Value` is a compile error

`return` accepts an expression, not only a plain variable or literal. Matching `u32` and `i32`
binary expressions are supported in function returns and function arguments, including recursive
calls; their intermediate values are preserved across nested calls.

`fixed` and `ufixed` functions preserve their declared 8.8 domain in both normal and inline
returns. Multiplication and division expressions may be returned directly, for example
`return Value / 2.0`; callers may immediately use that result in another fixed expression.
Computed fixed-point arguments use the declared parameter domain as well, including recursive
calls. Literal arguments are scaled as 8.8 values, so `Move(1.5)` passes raw `$0180`, not
the unscaled integer `$0001`.

Recursion uses the ColecoVision RAM stack and has no runtime overflow guard. Wide parameters and
locals consume more stack per call, so keep recursion shallow or use an iterative loop when the
maximum depth is not tightly bounded.

`fp5` functions use a dedicated five-byte return cell that is allocated only when
the project declares an `fp5` return. The caller copies the result immediately, so
later floating-point operations cannot overwrite it through the shared fp5
accumulators. A return may use an fp5 variable, a compatible numeric value, or
another fp5 function call. For a compound fp5 calculation, assign the expression
to an fp5 variable first and return that variable.

```basic
function MakeScale(fp5 Base) as fp5
  fp5 Result = 0
  Result = Base
  Result *= 1.5
  return Result

function RelayScale(fp5 Base) as fp5
  return MakeScale(Base)
```

```basic
function board_index(u8 X, u8 Y) as u8
  return (Y << 3) + X

function get_cell(u8 X, u8 Y) as u8
  return Board[board_index(X, Y)]
```

---

## Control Flow

### If / Then

```basic
if Score > 10 then
  print at 11,11, "PASS"
elseif Score > 5 then
  print at 11,11, "OK"
else
  print at 11,11, "FAIL"
end if
```

One-line guard form:

```basic
if N == 0 then return 0
if Done == 1 then exit sub
if Skip == 1 then continue for
if Ready == 1 then Score = 42
if Ready == 1 then StartRound
if SparkTile == 42 then put char 32 at SparkX,SparkY
if NeedsFlash then fill 15 count 4 at 8,10
if Hit then play sound 2
if Announce then play voxpcm VoiceReady
if DebugMark then vpoke vram.name + 31, 65
if Alert then backdrop red
if Refresh then copy Tiles count 32 to vram.pattern + 256
```

The guarded statement uses the same compiler implementation as its standalone form.
This includes `put char`, `put ... count/frame`, `fill`, `print ... at`,
`play sound`/`play sounds`, `play voxpcm`/`play tripcm`, `play pcm`/`stop pcm`,
`set sprite`/`hide sprite`, `vpoke`, and `backdrop`.
Only one statement is allowed in each branch; use a block `if` for multiple actions.

One-line `elseif` / `else` chains are supported when each branch contains one inline statement:

```basic
if Cell = CpuPiece then Score += 5 elseif Cell = HumanPiece then Score -= 5
if A = 1 then return 10 elseif A = 2 then return 20 else return 30
if Key = 1 then goto Menu elseif Key = 2 then goto Game else goto Done
```
Legacy machine-style branch (still valid):

```basic
if Score > 10 goto ShowPass
```

Signed / unsigned variants:

```basic
if signed Delta < 0 then ...
if unsigned Counter > Limit then ...
if not Ready then ...
```

Boolean conditions:

```basic
if Ready then ...
if not Ready then ...
```

### Select Case

```basic
select case Key
case 1
  DoOne
case 2 to 4
  DoRange
case is < 10
  DoSmallValue
case ExitOpenTile
  DoExit
case blastClears
  ClearTile
case else
  DoDefault
end select
```

Function calls are valid as the case expression: `select case AddTwo(1,2)`.
`case` values may be numeric literals, constants, ranges, or a declared
`tile type`; a tile type expands to all tile values in that group.
Relational arms accept `case is < Value`, `<=`, `>`, `>=`, `=`, `!=`, or
`<>`; they are tested in order like ordinary case arms.

Select several related values as a tuple when that avoids repeated `if X = ... and Y = ...`
conditions. Parentheses are required so tuple matching remains distinct from the scalar
`case 1, 2` form, which means "1 or 2":

```basic
select case (PlayerX, PlayerY)
case (4, 2)
  FoundExactTile
case (5 to 7, 3)
  FoundRowRange
case (8, 1), (8, 7)
  FoundEitherExit
case else
  KeepSearching
end select
```

Tuple cases must have the same number of components as the `select`. Each component accepts
a value or an inclusive `Low to High` range. Separate parenthesized tuples with commas when
several combinations share one body. Comparisons short-circuit and reserve no hidden RAM.

The block closes with `end select`. `endselect`, `default`, and `case default`
were removed; use `end select` and `case else`.

### For / Next

The loop variable must already be declared as a scalar integer variable. It is not
created implicitly by the `for` statement.

```basic
u8 I = 0
for I = 0 to 31
  put char Tiles[I] at I,10
next
```

```basic
u8 I = 0
for I = 0 to MaxClouds - 1
  set sprite I + 1 to Clouds[I].Y - 1, Clouds[I].X - 8, CloudPattern, 15
next I
```

```basic
u8 I = 0
for I = 7 downto 0
  hide sprite I
next
```

```basic
i8 File = 0
for File = 8 to 0 step -2
  print File at 0,4 digits 2
next
```

```basic
u8 Depth = 0
for Depth = 0 to MaxDepth()
  continue for        ' skip to next iteration
  exit for            ' break out
next
```

`next I` is preferred when the loop variable is useful documentation. The opening `for` line may end with `:` if desired.

Amy evaluates the start value, end bound, and step once when execution enters the
`for`, in that order. Changing a variable used by the bound or step inside the loop
does not alter the active loop. Reaching the same `for` again, including an inner
loop during a later outer iteration, evaluates those values again. Compile-time
constant bounds retain their compact immediate form; runtime bounds and steps use
collision-safe internal storage selected by loop nesting depth. Proven non-recursive
routines use compiler-owned static RAM for this state; recursive routines use an
activation-local IX frame so nested calls cannot overwrite one another.

Fixed global and local primitive arrays, plus qualified overlay record-array fields,
support element iteration. Omit the index when the body does not need it:

```basic
Actor Flies[3]

for each Fly in Flies
  Fly.X += Fly.DX
next
```

`Fly` is an alias for the current array element, not a copied record, so field assignments mutate the original array element. Amy supplies one collision-safe internal RAM byte as the index for the short form. For global record arrays, Amy lowers this form to a counted loop containing the same pointer-backed alias as `with Flies[I] as Fly`: the element address is computed once per iteration and one hidden two-byte pointer is reused by every field access. Qualified overlay record arrays use pointer-free qualified lowering. Primitive arrays, including stack-local arrays, retain direct indexed lowering. Local arrays are resolved within their declaring routine, so unrelated routines may safely reuse the same array name with different lengths. The source must be a fixed array with a compile-time constant nonzero length. Ref arrays are rejected clearly.

Use an explicit declared `u8` index when the loop body needs the position:

```basic
for each Element in GlobalArray                     ' preferred when Index is unused
for each Element, Index in LocalArray               ' valid inside its routine
for each Element in Overlay.Part.RecordArray        ' valid
```

Overlay record-array fields support the same canonical form:

```basic
for each Actor, I in SceneRam.Game.Actors
  Actor.X += 1
next Actor
```

The overlay form lowers to a counted loop whose element references remain fully
qualified. It therefore allocates no hidden alias pointer, but repeated field accesses
may recompute the indexed address. Use `for each` for clarity and measure very hot loops.

Qualified primitive `u8` array fields can also act as buffers for VRAM reads, including
`Buffer = get count N at X,Y`, `Buffer = get frame size W,H at X,Y`, and
`copy vram.name + Offset count N to Buffer`.
For constant frame dimensions, the compiler verifies that the buffer contains at least
`width * height` bytes and rejects undersized destinations before assembly.

Qualified fields can also be loop counters and mutation targets:

```basic
inc SceneRam.Game.Enemies[I].X
SceneRam.Game.Enemies[I].X += 2
for SceneRam.Game.Counter = 0 to 3
  SceneRam.Game.Sum += SceneRam.Game.Counter
next SceneRam.Game.Counter
```

This capability does not mean every temporary should move into an overlay. A frequently
accessed qualified counter may require repeated address calculations. Measure ROM size
and cycles: keeping one hot counter permanent can be preferable when saving one RAM byte
would add code and execution time.

`end for` and `for I from ...` were removed; use `next` and `for I = ...`.

Current behavior notes:
- `step 0` is invalid
- `downto ... step N` is supported
- `to ... step -N` is supported
- the loop exits cleanly when the next step crosses the bound; it does not require landing exactly on the final value

Forms:

```basic
for Var = start to end
for Var = start to end step N
for Var = start downto end
for Var = start downto end step N
next Var
continue for
exit for
```

### While / End While

```basic
while Counter <> 0
  dec Counter
end while
```

```basic
while signed DeltaX <= 0
  inc DeltaX
end while
```

Forms:

```basic
while condition
end while
continue while
exit while
```

`wend` was removed; use `end while`.

### Do / Loop

```basic
do
  wait
  Pad1 = joypad(1)
loop

do while Ready
  Update
loop

do
  Step
loop while Running

do
  Step
loop until Done
```

Forms:

```basic
do
do while condition
do until condition
loop
loop while condition
loop until condition
continue do
exit do
```

### Goto / Labels

```basic
MainLoop:
  wait
  goto MainLoop
```

`label Name:` was removed; use `Name:` directly.

### On … Goto / Gosub (indexed dispatch)

```basic
on Choice goto Title, Game, Credits
on Action gosub Init, Update, Draw
```

Selector is 1-based. Out-of-range or `0` falls through.

Amy compiles the target list into a fixed ROM address table and performs one bounded indexed dispatch. `goto` ends in `jp (hl)`; `gosub` uses a small indirect-call trampoline so the selected routine returns normally. There is no writable function pointer, target lookup runtime, or bounds-check helper.

For a state machine shared with `on vblank`, prefer a `u8` selector. An 8-bit state change is atomic on Z80, unlike replacing a writable 16-bit routine address while NMI may read it:

```basic
u8 VBlankState = 1
on vblank DispatchVBlank

sub DispatchVBlank:
  on VBlankState goto TitleVBlank, GameVBlank, GameOverVBlank
  return

TitleVBlank:
  ' Keep every NMI state short and non-blocking.
  return
GameVBlank:
  return
GameOverVBlank:
  return
end sub
```

These remain intentional low-level dispatch tools for predictable 8-bit game-state code. Unlike plain `gosub`, indexed `on Expr gosub` is part of the supported language surface.

### Typed State Machines

A typed state machine gives names to state constants and binds each state to
an existing subroutine:

```basic
state machine BossBehavior:
  Sleeping calls BossSleep
  Walking calls BossWalk
  Charging calls BossCharge
  Attacking calls BossAttack
end state machine

u8 BossState = BossBehavior.Sleeping

dispatch BossState using BossBehavior
```

`BossBehavior.Sleeping` through `BossBehavior.Attacking` are compile-time constants
numbered `1` through `4`. This matches Amy's established one-based indexed dispatch;
value `0` means no active state. The machine consumes no RAM. `dispatch` compiles through the
same bounded ROM-table mechanism as `on ... gosub`: an out-of-range selector performs
no call and execution continues after the dispatch.

Every `calls` target must name an existing subroutine. Handlers change the state by
assigning another qualified constant, for example:

```basic
sub BossSleep:
  BossState = BossBehavior.Walking
  return
end sub
```

State-machine declarations are global, must contain at least one uniquely named state,
and do not create timers, NMI hooks, mutable function pointers, or hidden state RAM.
Use ordinary Amy variables and named timers when those are required. This deliberately
small surface keeps state dispatch predictable on Z80.

For one through eight states, Amy emits a linear `DEC A` / `JP Z` dispatch and pushes
one synthetic return address so the selected handler returns normally. Larger machines
use a word-address table and the same pushed-return technique with `JP (HL)`. The older
general-purpose `on ... goto/gosub` codegen remains unchanged for compatibility.

### Loop Forever

```basic
loop forever
```

---

## Arithmetic and Assignment

### Set / Inc / Dec / Clear

```basic
Score = 0
PlayerX = StartX
Flag = true
Flag = false
Stars[I] = 1
dec Lives
clear Score
clear Counter32
toggle Ready
```

`toggle` flips a boolean or `u8` flag: `0 → 1`, non-zero → `0`.

### Add / Sub

```basic
Lives -= 1
Score += 10
Score -= 5
inc Score
dec Score
Coins += Bonus
Coins -= Delta
```

Works on `u8`, `u16`, `i8`, `i16`, `bcd`, `u32`, `i32`, `fixed`, `ufixed`,
`fixed32`, and `fp5` where the operator is listed in the coverage table below.
Dispatch is by destination type.

BCD notes:
- `bcd digits 4 Timer = StartTimer` accepts non-negative decimal literals or named `const` values that fit the digit count
- `Score = 0` clears a BCD value canonically
- `Score += 25` and `Score -= 5` accept decimal literals or named `const` values

### Swap

```basic
swap PlayerX with EnemyX
swap State.Game.Bytes[I] with State.Game.Bytes[J]
swap State.Game.Words[0] with State.Game.Words[1]
```

`swap A with B` exchanges two byte or two word RAM values of the same type. Targets may
be scalars, indexed arrays, record fields, or overlay-qualified fields. Dynamic address
calculations are safe even when they use `BC`. Whole records, BCD, 32-bit, fixed-point,
and floating-point values are not currently accepted.
- `Score = StartScore` accepts a named `const` value (encoded as BCD at compile time)
- `if Score > StartScore goto Label` accepts a named `const` on the right side
- `Score += Bonus` and `Score -= Delta` accept `u8` or `i8` sources
- `Score += OtherScore` and `Score -= OtherScore` accept same-size BCD sources
- `bcd digits 5 Credits` stores 5 displayed decimal digits in packed BCD
- `bcd digits 8 Score8` gives an 8-digit BCD value
- current implementation range is `bcd digits 1` .. `bcd digits 12`
- BCD is a packed decimal score/timer type, not a general integer expression type
- BCD subtraction underflow clamps to zero
- BCD addition overflow is currently stored modulo the declared packed byte count; treat this as wrap/truncate behavior and choose enough digits for the maximum score
- storage and ASCII formatting are ROM-tested for odd and even widths from 1 through 12 digits, including zero, maximum values, underflow, and overflow, in all five optimization profiles

BCD canonical surface:

```basic
bcd digits 4 Score = 0
bcd digits 4 Timer = StartTimer
bcd digits 6 PlayerScores[4] = 0

Score = 0
Score = StartScore
Score = OtherScore
Score += 100
Score -= 5

if Score > 0 goto HasScore
if Score >= StartScore goto Bonus
if Score > BestScore goto NewBest

print Score at 0,0
print at 0,0, "SCORE:", Score
format Score into ScoreText
PlayerScores[Player] += 100
format PlayerScores[Player] into ScoreText
```

BCD current limits:
- `inc` and `dec` adjust BCD values by decimal one and preserve packed-decimal normalization
- no `bcd *=`, `bcd /=`, or `bcd %=`
- fixed-length BCD arrays are supported globally and locally; each element uses
  `ceil(digits/2)` packed bytes and accepts constant, variable, or expression indexes
- scalar BCD fields are supported in records and overlays; BCD array fields inside records remain unsupported
- BCD-to-BCD assignment and copy require identical declared digit counts
- local BCD declarations accept non-negative compile-time initializers that fit their declared digit count
- no implicit assignment from `u16`, `u32`, fixed, or fp5 runtime values
- `Score += WordValue` and `Score -= WordValue` accept unsigned `u16` values through a
  bounded five-digit conversion; the operation performs at most five divisions and 45
  packed-decimal additions, wraps at the target's declared digit count on addition, and
  saturates at zero on subtraction
- no general BCD expressions such as `Score = Score + 10`
- indexed byte reads such as `Score[0]` are for debugging/inspection only


The old `u32 zero/copy/add/inc/sub` prefix commands were removed. Use `clear`,
assignment, `+=`, `-=`, `inc`, and `dec` instead.

### Shift

```basic
Value <<= 3
Score >>= 2
```

`u8`/`i8` expressions accept fixed or unsigned byte counts; counts of 8 or
more produce zero for left/logical-right shifts or all sign bits for arithmetic
right shift. `u16`/`i16` expressions
and compound assignments accept fixed or unsigned byte counts; counts of 16 or
more produce zero for left/logical-right shifts or all sign bits for arithmetic
right shift.
`u32`/`i32` expressions and compound assignments accept fixed or unsigned byte
shift counts. Counts of 32 or more produce zero for left/logical-right shifts;
arithmetic `i32 >>` produces all sign bits. Right shift is logical for unsigned
types and arithmetic for signed types.

Wide integer bitwise forms are supported consistently:

```basic
u16 WordFlags = $FF0F
WordFlags &= $0F0F
u32 Flags = 4278255360
u32 Mask = 252645135
u32 Result = Flags & Mask
Result |= $00FF0000
Result ^= $0000FFFF
Result = ~Flags
Result <<= 4
Result = Flags >> ShiftCount
```

Use the canonical symbols `&`, `|`, `^`, and `~` in value expressions. For
compatibility with traditional BASIC listings, `and`, `or`, and `xor` are accepted as
bitwise aliases when the surrounding assignment is numeric. In `if`, `while`,
and related control flow, the words keep their short-circuit boolean meaning.

The same operations accept `u32`/`i32` globals, array elements, record fields,
and qualified overlay fields. Bitwise operations preserve raw two's-complement
bits; only signed right shift treats the high bit specially.
Targets may be plain variables, record fields, indexed record fields, or
overlay-qualified fields.

Byte targets also accept compound masks:

```basic
Actor.Flags &= $0F
SceneRam.Game.Flags |= $80
```

Legacy shift aliases are removed from the active language surface. Use `<<=` and `>>=`.

### Bounce / Rebound

```basic
bounce PlayerX by DeltaX between 0 and MaxX
```

Moves an 8-bit position using a signed byte delta and reverses the delta at bounds.
If the next step would skip past a bound, `bounce` clamps the position to that
bound and reverses the delta; an exact hit on the bound is kept as-is until the
next `bounce`.
Common deltas are `1`/`$FF`, `2`/`$FE`, `3`/`$FD`, etc.
`PlayerX` and `DeltaX` may be byte variables or indexed byte-array elements such
as `CloudX[C]` and `CloudDX[C]`.

### Min / Max / Clamp

```basic
Counter = min(Counter, 0)
Counter = max(Counter, 255)
clamp PlayerX between 0 and 31
```

`clamp`, `set bit`, and `clear bit` accept scalar variables, record fields, overlay-qualified
fields, and indexed byte-array fields. Direct scalar forms retain compact in-place bit code;
qualified or indexed forms use the normal typed address resolver.

`min(A, B)` returns the smaller value. `max(A, B)` returns the larger value.
They use signed comparison when either operand is `i8`, `i16`, or a negative
literal; otherwise they use unsigned comparison. Nested calls preserve the same
rule, including `max(-20, min(120 - X, 20))` for signed `X`.
The old `min Var with Value` / `max Var with Value` statements were removed.

### Fill / Copy arrays

```basic
fill array Board with 0
fill record array Ghosts field Vulnerable with 0
fill array Tiles repeating Pattern
fill array Tiles repeating Pattern count 32
copy Board to Backup
copy Board count 8 to Backup
shift array SnakeX down 1
shift array SnakeX up 1
reverse array Board
reverse array Board from 2 count 6
```

`fill array` accepts `u8`/`i8` byte arrays and `u16`/`i16` word arrays. For word arrays, the value is written little-endian and `count` is a number of elements, not bytes. Counts and slice values must be compile-time constants; word fills accept 0 to 256 elements, with zero compiling as a no-op. A fixed fill uses a compact Z80 `DJNZ` loop. `fill record array ... field ...` fills one byte-sized `u8`, `i8`, or `bool` field across a fixed record array with a constant or byte value, advancing directly by the record size.
The record array may be global or a record-array field qualified through a record or overlay.

Single-line `if ... then` accepts the same qualified RAM buffers as normal statements
for `get char`, `get count`, `get frame`, `put char`, `put ... count`, `put ... frame`,
`fill`, `vpoke`, and sprite statements. Sound playback and backdrop changes are also
valid guarded statements.
It also accepts qualified scalar and indexed targets for `inc` and `dec`, including
record fields, overlay fields, and packed BCD values. `toggle` accepts qualified byte
fields and packed booleans in the same single-line form while preserving neighboring bits.
Inline `print ... digits/width N` accepts the same numeric compile-time constants as
the normal multi-line form.
The old `copy array Dst from Src` spelling was removed; use `copy Src to Dst`.

### Multiply / Divide / Sqrt

```basic
Counter *= 3
Counter /= 3
Remainder = Counter % 3
Counter %= 3
Root = sqrt(625)
Root32 = sqrt(Position32)
```

`Counter *= N`: supported by the destination type table below.
Dynamic `u16` and `i16` multiplication uses a fixed 16-step shift/add sequence.
Negative multipliers therefore take the same bounded time as positive values, and
the result wraps modulo 65536 as ordinary two's-complement word arithmetic.
Compile-time constant factors use shorter shift/add/subtract chains when available.
`Counter /= N`: integer division truncates toward zero for signed targets. A divisor that is
provably zero is rejected at compile time. A runtime divisor whose value becomes zero stores
`0`, without adding a trap or diagnostic code to the ROM.
`A % B` / `A mod B`: integer remainder for `u8`, `i8`, `u16`, and `i16`.
`Var %= B` is the in-place form. A provably-zero divisor is rejected; a runtime zero divisor
stores `0`. Signed modulo uses
truncation-toward-zero division and keeps the sign of the dividend:
`-7 % 3 = -1`, `7 % -3 = 1`, `-7 % -3 = -1`.
Intermediate arithmetic is preserved before the remainder is taken: `(A * B) mod 50`
does not truncate the product merely because the destination is a `u8`.
`sqrt`: either unsigned `u16`-sized input with `u16` result, or `fixed32` / `fp5`-capable source into a matching target. `A = sqrt(B)` is the canonical form.
Prefer `<<=` / `>>=` for powers of two.

`multiply`/`mul`/`divide`/`div` statement forms were removed; use `*=` and `/=`.

### Random

```basic
Pick = random(49) + 1
Die = random(1, 6)
Tile = random(2) + 16
Noise = random()
FloatNoise = random(10, 20)
```

Preferred current direction:
- use expression-style `random(N)` when you want a bounded integer in an assignment or formula
- `random(N)` returns `0..N-1`
- On ColecoVision OS7, back-to-back bounded draws can be strongly correlated.
  For example, consecutive `random(3)` calls can omit some pairs entirely.
  Avoid relying on independent draws when generating several choices in one loop.
- `random(A, B)` returns an inclusive integer value in `A..B` for byte-style integer targets
- equal bounds are valid and return that value directly (`random(3, 3)` is always `3`)
- constant reversed bounds are rejected; the lower bound must not exceed the upper bound
- zero-argument `random()` is valid only for `fp5` and `fixed32` targets; integer code must supply one or two arguments
- integer random values use the Coleco BIOS LFSR, with an Amy zero-seed guard before calling it; the refresh register diversifies only a zero fallback seed, so identical seeds produce the same full-byte sequence with NMI either on or off
- `Fp5Var = random(A, B)` returns an `fp5` value in `A..B` using `A + random() * (B-A)`
- `random between A and B into Var` was removed; write `Var = random(A, B)`
- use `Fp5Var = random()` for an `fp5` fractional sample in `0.0 .. <1.0`
- use `Fixed32Var = random()` for a `fixed32` fractional sample

### U32 operations

```basic
clear Counter32
Counter32 = Seed32
Counter32 += Addend32
inc Counter32
Counter32 -= Addend32
Total32 = Counter32 + Addend32
Difference32 = Counter32 - Addend32
Product32 = Counter32 * Addend32
Quotient32 = Counter32 / Addend32
Remainder32 = Counter32 % Addend32
Next32 = Counter32 + 5
if unsigned Left32 > Right32 goto Win
```

Simple `+`, `-`, and `*` binary expressions are supported for operands and destinations
of the same `u32` or `i32` type. A fitting integer literal is also accepted as
either operand. The compiler stages both operands, so destination
aliasing such as `Counter32 = Counter32 + Addend32` is safe. Operands may be
`u32`/`i32` variables or elements of matching wide arrays. Scalar `u16` values are not
implicitly widened into this arithmetic. Multiplication keeps the low 32 bits;
overflow wraps modulo 2^32 for both signed and unsigned values.
Binary `/` and in-place `/=` are available for both `u32` and `i32`. A constant zero divisor
is rejected at compile time; a runtime divisor whose value is zero stores `0`. Signed division
truncates toward zero. The overflow case
`-2147483648 / -1` wraps to `-2147483648`, matching 32-bit two's-complement arithmetic.
Both `u32` and `i32` also support the equivalent in-place multiplication `*=`.
Binary `%` and in-place `%=` are available for both types with the same constant/runtime-zero
policy. Signed remainder follows the dividend sign, consistent with
division that truncates toward zero (`-100 % 7` is `-2`).

Fixed-size `u32` and `i32` arrays use four little-endian bytes per element and accept
constant, `u8` variable, and supported `u8` expression indexes:

```basic
u32 Scores[4] = 0
u8 Player = 1
Scores[Player] = Scores[0] + 50000
Scores[Player + 1] = Scores[Player] - 10
```

Constant indexes are bounds-checked while transpiling. Runtime indexes remain the
programmer's responsibility and must stay within the declared array.

`fixed`/`ufixed` arrays support declaration, whole-array initialization, element reads,
indexed assignment, and compound arithmetic. This includes global and local arrays plus
fixed-array fields in records and RAM overlays.

`Amy Math Demo` is ROM-tested under all five optimization profiles. Its `u32` chain,
integer square roots, and packed-BCD result are verified directly in emulated RAM.

---

## Screen / Graphics / VDP

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `text screen`, `tile screen`, `bitmap screen`, `show picture`, `screen on`, `screen off`, `backdrop`, `cls` | sets the mode, loads the font and colours, switches picture and frame interrupt together |
> | Game | `display off` ... uploads ... `display on` (hide while loading, music keeps playing); `define chars`, `define colors`, `decompress ... to vram.*`, `copy ... to vram.*` | protects each bulk upload from the frame interrupt (503 cycles each) |
> | Machine | `nmi off` ... uploads ... `nmi on` (one protection for the whole batch), `mode 2 screen`, `picture screen`, `vpoke`, `vpeek`, `on vblank Sub`, `screen on no nmi`; `vdp register N = Value` (any register; add `direct` for two bare port writes), `poll vdp status`, `on nmi Sub raw`, `startup skip video` | inside `nmi off` the uploads call the BIOS directly; `vpoke` keeps its lock; `vdp register` is guarded where the interrupt may be on and keeps the stored register copies in step, `direct` is not guarded |
>
> See [Raw statement forms](#raw-statement-forms) for unguarded VRAM operations. Owning the frame interrupt and writing any video register are in [Machine-Level Control](#machine-level-control). Costs: [What Amy does behind your back](amy-behind-your-back.md#writing-to-video-memory).


```basic
screen off
screen on
screen on no nmi
display off
display on
nmi off
nmi on
```

`screen off/on` is the normal combined path (display + interrupt).  
`display off/on` changes only the visible display bit.  
`nmi off/on` changes only the VDP interrupt-enable bit.

`screen off` already disables NMI. A directly following `nmi off` is redundant
and is omitted from release ASM; debug builds retain explicitly marked commands
as breakpoint locations.
In normal Amy code, prefer `screen on/off`.

Amy guards supported VDP register writes and VRAM statements where VBlank NMI
can be enabled. Change graphics modes in start-up code or with NMI disabled.
A statement is compiled without its guard (no `AMY_VRAM_BEGIN` / `AMY_VRAM_END`
wrapper, no `$701F` marker, plain OS7 register write) when the compiler knows
NMI is off at that line, which is the case in three situations: (1) inside a
programmer-owned batch, from `nmi off`, `screen off` or `screen on no nmi` to
the next `nmi on` or `screen on` in the same routine; (2) in start-up code,
from the first line of the program until the first line that could turn NMI on
or leave straight-line code (`screen on`, `nmi on`, a label, a call, inline
ASM); (3) where the straight-line VDP register 1 state after a mode statement
shows the interrupt bit clear. Everywhere else every statement is guarded:
bulk uploads by the wrapper, single cells, text and register writes by the
`$701F` marker, and a screen mode statement by turning the interrupt off with
one guarded write before its own register writes (every mode statement leaves
the interrupt off). A `vdp register 1 = Value` that can set the interrupt bit
ends a batch, like `nmi on`. The
batch is lexical: it follows the order of the lines, not the calls. It ends at
`end sub`, so it never carries into the next routine in the file, and a `sub`
called from inside a batch is compiled on its own and keeps its guards unless
it opens its own batch. This is an optimization contract, not weaker default
safety. A batch must not contain `wait`, a blocking menu, or code that depends
on VBlank music, timers, controller refresh, or callbacks.

When a VBlank hook or the 120-color effect can access the VDP, guarded
straight-line VRAM statements keep NMI disabled for the whole transfer.
Place inline conditionals that perform bulk VRAM work in a multiline
conditional or an explicit NMI-off batch.

When calling the low-level wrappers from inline assembly, always use paired
`call AMY_VRAM_BEGIN` and `call AMY_VRAM_END` instructions. `AMY_VRAM_BEGIN`
stores the previous VDP register-1 state on the stack and `AMY_VRAM_END`
consumes it. Tail-jumping with `jp AMY_VRAM_END` therefore treats the caller's
return address as saved VDP state and corrupts control flow.

VBlanks that occur while NMI is disabled are not counted. The TMS9918A status
register records only that at least one VBlank is pending, so `nmi on` cannot
reconstruct how many frames elapsed. During a long `nmi off` calculation,
`frame`, Tiny Sound, OS7 sounds, timers, controller refresh, and `on vblank`
callbacks therefore pause rather than catching up afterward. Keep such regions
short, split long rendering across frames, or explicitly poll and count VBlank
status in a documented hardware-specific ASM engine.

If at least one VBlank is pending when `nmi on`, `screen on`, or a managed VRAM
batch restores interrupts, Amy leaves the status latch intact. The VDP can then
deliver one immediate NMI. Amy never reads the status register after enabling
the VDP interrupt because that race could silently discard the pending frame.

```basic
nmi off
copy PatternData count 768 to vram.pattern
copy ColorData count 768 to vram.color
nmi on
```

Z80 `DI/EI` is not a substitute because the ColecoVision VDP is connected to
the non-maskable interrupt input.

Per-VBlank Amy hook:

```basic
on vblank GameTick

sub GameTick:
  ' Keep this short: controller state, counters, music-safe game ticks.
  return
```

`on vblank SubName` is a top-level declaration. The target must be a parameterless
`sub`, not a function and not a hardware `sub Nmi`. Amy keeps the real `Nmi:`
label generated by the runtime, preserves the main Z80 register sets around the
hook, and uses `NO_NMI` as a reentrancy guard while the hook runs. Keep hook code
short; large VRAM updates still belong in the main loop after `wait` unless you
know the VDP timing contract you are using. At top level, use `on vblank`; `on frame`
is reserved for the handler binding inside a `scene` declaration.

Named Amy timers:

```basic
timer EnemyTimer every 5 ticks
timer DoorTimer after 120 ticks stopped

main_loop:
  wait
  if timer EnemyTimer then MoveEnemies
  if timer DoorTimer then CloseDoor
  goto main_loop

start_game:
  start timer DoorTimer
  goto main_loop
```

Amy timers are static and named. `N` is a compile-time constant from 1 to 65535;
use `start timer Name` to restart a timer at runtime rather than trying to change
its declared interval. Each timer reserves fixed RAM and is updated by
the generated NMI only when the program declares at least one timer. `every N`
repeats after each timeout; `after N` fires once and then becomes inactive.
Adding `stopped` or `inactive` keeps the timer reserved but disabled until
`start timer Name`. `stop timer Name` disables it and clears any pending signal.
`if timer Name then ...` tests and consumes the signal explicitly, so timers do
not call game code from NMI and do not create a hidden scheduler. This keeps game
state decisions in the main loop and avoids the dangerous dynamic allocation and
`FREE_SIGNAL` timing issues of the ColecoVision BIOS timer routines.

A `tick` is one processed VBlank update: normally 60 per second on NTSC and 50
per second on PAL. Timers pause while NMI is disabled or while Amy deliberately
guards a critical section, just as BIOS timers stop advancing when a cartridge
does not call `RunTimers`. `start timer Name` safely resets an active timer before
rearming it; `stop timer Name` first makes it inactive and then clears its count
and pending signal, so an NMI cannot leave a partial count or ghost expiration.

Additional forms:

```basic
screen off no nmi
screen on no nmi
```

`enable nmi` and `disable nmi` were removed; use `nmi on` and `nmi off`.

VDP side-effect contract:

| Command | Display bit | NMI bit | Mode/registers | VRAM |
|---|---|---|---|---|
| `screen on/off` | changes | changes | R1 shadow/write | no upload |
| `display on/off` | changes | unchanged | R1 shadow/write | no upload |
| `nmi on/off` | unchanged | changes | R1 shadow/write; pending VBlank is preserved | no upload |
| `graphics mode ...` | usually blanks | mode default | mode registers/table shadows | mode-specific setup |
| `text screen` | blanks until `screen on` | mode default | standard 32x24 text setup | font, 32 color groups, cls |
| `show picture Name` | blanks, then shows | unchanged unless mode helper changes it | bitmap setup | uploads picture |
| `upload picture Name` | unchanged | protected around VRAM upload | no display policy | uploads picture |
| `upload picture Name with nmi` | unchanged | preserves NMI state | benchmark/special-case policy | uploads picture |

Use `display off` / `display on` when you only want to hide VRAM changes from
the player. Use `screen on` when you also want the normal NMI-enabled frame loop.
These commands preserve every unrelated R1 bit: `display` changes only bit 6,
`nmi` changes only bit 5, and `screen` changes only bits 5 and 6. On OS7 the
authoritative shadow is `$73C4`; the equivalent target-owned shadow is used on
other firmware targets. `wait` does not rewrite R1.

Use `display off quiet` for a scene switch that must also stop all PSG output.
It performs the same display-only blanking as `display off`, but first calls
`AMY_MUTE_ALL`. Ordinary `display off` deliberately leaves music and effects
running. `quiet` terminates the active OS7 sound areas; `display on` does not
restart them, so issue `play sound` or `play song` again when playback should resume.

### Raw statement forms

Every VDP statement above protects the programmer: a managed wrapper, a `$701F`
marker, BIOS loops slow enough for the active display, pacing pads. `raw` in
front of a statement removes all of it. The statement becomes the bare
operation: no guard, no marker, no VDP register toggling, no BIOS detour, and
no pacing beyond what the line asks for.

```basic
wait
raw copy Row count 32 to vram.name + 320          ' fastest loop: in the blank, NMI not due
raw copy Row count 32 to vram.name + 352 paced    ' unguarded, safe while the picture is drawn
raw copy Strip count 256 to vram.pattern + 1024 paced after Budget
```

| Spelling | Guard | Data bytes | What the programmer guarantees |
|---|---|---|---|
| `copy ...` (default) | wrapper or marker | OS7 loop, 39 cycles a byte | nothing |
| `raw <statement> paced` | none | 31 cycles a byte (`OUTI` + `JR NZ`) | no VBlank NMI inside the statement |
| `raw <statement>` | none | 23 cycles a byte (`OTIR`); 18.8 from 64 bytes up (sixteen `OUTI`s per pass) | no VBlank NMI inside the statement, **and** the vertical blank or a blanked display for every data byte |
| `raw copy ... paced after N` | none | unpaced for the first N bytes, 31 cycles a byte after | as `raw` for the first N bytes |

`raw` is not a reserved word. It counts only in front of a statement that has
a raw form; `Raw = 1`, a label `raw:` and the literal prefix in
`ufixed Lsb = raw $0001` keep their meaning. The literal prefix means "these
exact bits, no interpretation"; the statement prefix means "this exact
operation, no protection".

**The two contracts, and what happens when they are broken.**

1. *No VBlank NMI inside the statement.* A VRAM access starts with two address
   bytes on the control port. The generated NMI handler reads the VDP status,
   and that read resets the two-byte latch. If the interrupt lands between the
   two bytes, the data goes to another address (measured: text meant for the
   NAME table written into the pattern table at `$0158`). Ways to keep the
   contract: write the statement right after `wait` or `halt` when it fits in
   what is left of the frame; write it inside the `on vblank` routine, where
   the NMI cannot recur; or keep NMI off (`nmi off`, `screen off`).
2. *Vertical blank or blanked display for an unpaced loop.* While the VDP draws
   the picture it serves a CPU access at most every 8 µs, about 29 CPU cycles
   (TMS9918A data manual figure, not re-measured here). Bytes sent faster are
   lost, and every byte after a lost one lands one address too low. Measured
   in the GearColeco timing model: an unpaced 17-byte sprite upload 100
   scanlines into the picture loses bytes at 29 of 40 consecutive raster
   positions; the paced forms lose none at the ten positions the tests sweep
   (a full scanline in 30-cycle steps). In the vertical blank (15,960 cycles
   after the NMI on NTSC) and with the display off (`display off`,
   `screen off`) the data manual gives about 3.1 µs (12 cycles), and every raw
   loop is slower than that: no loss was seen there in any test.
   `paced` asks for 31 cycles a byte and is safe anywhere.

Nothing checks either contract at run time, and no diagnostic is printed:
that is the point of the form.

Every cycle figure in this section is counted by the GearColeco core. A
scanline is about 228 cycles in the emulator; real hardware measured between
227 and 228, calibration in progress. The 15,960 cycles given for the vertical
blank are 70 lines at 228: treat that figure, and any budget sized from it, as
approximate until the calibration is settled, and keep a margin of a few
hundred cycles at the end of the blank.

**Forms.**

| Raw form | What it emits | Notes |
|---|---|---|
| `raw copy Src count N to vram.*` | two address bytes, then the loop, in line when N is a constant | N from 1 to 16,384. A run-time count of 0 sends 65,536 bytes: the zero test of the guarded form is gone |
| `raw copy vram.* count N to Buffer` | address, `INIR` (or `INI` + `JR NZ` when paced) | |
| `raw fill Value count N to vram.*` | address, `OUT` + `DJNZ` (26 cycles a byte; paced: 31) | no range check on a run-time target or count |
| `raw vpoke Addr, Value` | 11 to 14 bytes in line | the value is computed before the address is sent |
| `raw vpeek Addr into Var` | address, `IN` | `paced` adds an 18-cycle pad before the read |
| `raw put char Tile at X,Y` | in line for constant X,Y; else `AMY_RAW_PUT_CHAR_AT` | X 0–31 and Y 0–23 are not checked at run time. The NAME table base comes from the OS7 pointer (`$73F6`), so page flipping keeps working |
| `raw print at X,Y, ...` | a literal at a constant cell is sent in line; values are formatted as usual and sent with `AMY_RAW_PUT_AT` | BCD values use one raw cell write per digit |
| `raw put Name count N at X,Y`, `raw fill Tile count N at X,Y`, `raw fill row ...`, `raw cls` | the same routines | a count of 0 means 256 |
| `raw update sprites` | the sprite table as it stands: count × 4 bytes, then `$D0` unless the count is 32 | the colour byte is not masked. Refused with `sprites flicker on` |
| `raw update sprites from A count N` | N entries | no `$D0` after a partial upload |
| `raw define chars / define colors` | the three Graphics II thirds through the raw loop | |
| `raw decompress [codec] Name to vram.*` | the decoder call alone, no wrapper | every codec. The decoders do not pace their writes: run them in the blank or with the display off. `paced` has no effect on a decoder |
| `raw flush vram` | scroll strips with no wrapper, unpaced | see Scrolling strips |
| `raw draw columns ...` | the raycast renderer without status read or wait | see Raycast views |
| `raw vdp register N = Value` | two control-port writes, no BIOS call | the same form as `vdp register N = Value direct` (see Machine-Level Control); the stored copies of registers 0 and 1 are kept. Takes no `paced` clause |

A statement with no raw form is refused: `raw has no unguarded form for this
statement` (M307; for example `put ... frame`, which is built on an OS7 routine).

**Messages.** A program with a raw statement or a `guard off` region gets one
note, M207, that lists the lines and states what the programmer now
guarantees; `pcm manual` gets M208. Refusals carry M307 to M312 (no raw form,
operand out of range, `raw update sprites` with flicker, a `paced` clause with
no meaning, both `draw columns` forms, `pcm manual` / `pump pcm`). The
beginner hint B211 is given when a raw line or a `guard off` region stands in
a program with no `wait`, hook, `nmi off` or `display off` anywhere: there the
protection is off and nothing makes a safe moment. All of them are silenced
like any other coded message (`docs/amy-diagnostics.md`).

**`paced after N`** is for an upload that starts in the vertical blank and
may run past its end. N is a constant, or a `u16` variable used as a running
budget: each statement sends unpaced what the budget still covers, subtracts
it, and sends the rest paced.

```basic
u16 Budget = 0
sub VBlankUploads:
  Budget = 400                         ' bytes that fit before the picture starts
  raw update sprites
  raw copy Sky count 256 to vram.pattern + 1024 paced after Budget
  raw copy Ground count 128 to vram.pattern + 1536 paced after Budget
end sub
```

The budget is counted in bytes, and the blank is a length of time. Size it
from a measurement and leave room for the code between the copies: UNDERFOOT's
hand-written flush fits 600 bytes, the same flush written with raw statements
fits 352, because the expressions between the copies take time that no byte
count shows. A raw statement after `then` cannot take `paced after`; write it
on its own line.

**`guard off` ... `guard on`** marks a run of statements as unguarded. It is a
compile-time region and emits no code. Inside it every statement that has a
raw form is compiled as `raw ... paced` (protection removed, pacing kept), and
VDP register statements use the plain write. An explicit `raw` inside the
region still selects the unpaced loop. The region also covers what the guard
repairs added: a mode statement (`mode 2 screen`, `text screen`, ...) inside
it is not preceded by the guarded interrupt-off write, `vdp register N = V` is
compiled as the direct form, and a program whose only VDP work is raw or in
such regions links no marker, no release routine and no guarded register
writer (`tools/test-raw-forms-stage-one-guards.mjs`: 423 bytes against 524 for
the test program).

```basic
sub UploadLevel:
  guard off                 ' the caller has NMI off; ends with the routine
  copy Patterns count 2048 to vram.pattern
  decompress Colours to vram.color
end sub
```

Inside a routine the region ends at `guard on` or at the end of the routine.
Outside any routine, `guard off` is the default for everything below it in the
file, routines included, until `guard on`. The region is lexical: a routine
called from inside it keeps its own guards unless it says `guard off` itself.
The unguarded helpers preserve `get char at` readback, bitmap and multicolor
drawing, and the stable and rotating sprite priorities of `update sprites`.
Calls inside the region use plain register writes even when code elsewhere in
the same ROM needs guarded writes.

#### Pro pattern: one NMI window for a batch of VDP calls

Put the synchronization and NMI transitions at the boundary of the batch.
In this example the main loop normally runs with VBlank NMI enabled. Each
iteration waits for a frame, disables NMI once, copies three rows with paced
transfers, then enables NMI once after the final write.

```basic
data TopRow bytes 65,77,89
data MiddleRow bytes 86,68,80
data BottomRow bytes 79,75,33

text screen
screen on

DrawNext:
  wait
  nmi off
  guard off
  copy TopRow count 3 to vram.name
  copy MiddleRow count 3 to vram.name + 32
  copy BottomRow count 3 to vram.name + 64
  guard on
  nmi on
  goto DrawNext
```

- Keep `nmi off` before `guard off` so the compiler can protect the transition
  if NMI is still enabled. `guard on` restores compiler protection for later
  statements. The explicit `nmi on` resumes the hardware interrupt.
- Do frame waits and other work that relies on the frame service outside
  the batch. Keep the batch short enough for the controller, music, and
  VBlank services your program relies on. Arrange every exit to reach the
  appropriate NMI restore point. If NMI was already disabled on entry, keep
  it disabled on exit unless this is the point where you intend to start it.
- For long startup or scene uploads, use `screen off` before the batch and
  `screen on` after it if you want to blank the display and then resume both
  display and NMI. With the display on, keep the default paced transfers.
  Use explicit unpaced `raw` only when the entire transfer fits a safe
  VDP window and the interrupt cannot split the operation.

In a region the compiler can prove has both display and NMI off, three or more
eligible constant copies of up to 256 bytes can share a paced writer. The
writer is linked only when sharing saves ROM space. Explicit raw copies keep
their existing instruction sequence, including when you budget their cycles.

**Cost** (GearColeco test core, real OS7, NTSC; bytes at the statement / cycles;
`tools/test-raw-vram-forms.mjs --table` prints the full table):

| Statement | Guarded | `raw` | `raw ... paced` | Hand-written ASM |
|---|---:|---:|---:|---:|
| `copy Row32 count 32 to vram.name + 64` | 18 / 1,978 | 16 / 793 | 18 / 1,049 | 16 / 793 |
| `copy Big count 300 to vram.name + 64` | 18 / 12,504 | 17 / 6,137 | 23 / 9,391 | 18 / 6,952 (two `OTIR`s) |
| `fill $41 count 32 to vram.name + 64` | 17 / 2,170 | 16 / 883 | 17 / 1,043 | 16 / 883 |
| `vpoke vram.name + 5, V` | 9 / 195 | 14 / 73 | 14 / 73 | 13 / 66 |
| `put char 65 at 3,2` | 8 / 443 | 15 / 74 | 15 / 74 | 12 / 60 |
| `print at 1,1, "HI"` | 17 / 350 | 19 / 117 | 21 / 133 | 16 / 103 |
| `update sprites` (32) | 3 / 4,982 | 3 / 3,084 | 3 / 4,108 | 15 / 2,998 |
| `cls` | 11 / 36,304 | 11 / 20,147 | 11 / 23,987 | 21 / 20,066 |

A program made only of raw forms links no guard code: no `$701F` test in the
NMI handler, no `AMY_VRAM_BEGIN`. The raw routines (`AMY_RAW_*`) are linked
only when a statement or an inline ASM line names them; they keep the register
contracts of the routines they replace (`AMY_RAW_WRITE`: HL source, DE VRAM
address, BC byte count; `AMY_RAW_OUT`: HL source, BC count, address already
set; `AMY_RAW_OUTI16`: HL source, B count, C = `$BE`).

To see what protects each line of a program and what its raw form is, build
with `--guard-report` (see the compiler CLI reference).

Tests: `tools/test-raw-vram-forms.mjs`, `tools/test-raw-guard-region.mjs`,
`tools/test-raw-decompress-codecs.mjs`. Example: `studio/examples-src/pro-raw-vblank-upload.alexis`.

### Known display-off windows

The loading idiom "display off, load everything, display on" needs no `raw`:
where the compiler can prove that the display is blanked **and** the VBlank NMI
is off, ordinary `copy`, `fill`, `print`, `put ... count`, `define chars`,
`define colors`, `cls` and `copy vram ... to` statements use fast twins of
the OS7 transfers (`AMY_FAST_WRITE`, `AMY_FAST_FILL`, `AMY_FAST_READ`,
`AMY_FAST_PUT_AT`, ...): `OTIR`, `INIR` and `OUT` + `DJNZ` instead of the OS7
loops (23 and 26 cycles a byte instead of 39 and 47).

```basic
screen off                      ' display blanked, NMI off: the window opens
cls
define chars TitleTiles at 128 count 64
copy TitleNames count 768 to vram.name
print at 12,20, "PRESS FIRE"
screen on                       ' the window closes
```

Nothing but the spacing of the bytes changes. The twins send the same control
bytes and the same data bytes in the same order, keep the OS7 count
conventions, and `AMY_FAST_FILL` ends with the status read that OS7
`FILL_VRAM` ends with. `tools/test-display-off-window.mjs` compares the full
list of VDP port accesses of a window (2,965 of them: control writes, data
writes, data reads, status reads) with the list of the same program compiled
with the OS7 calls: identical, as are VRAM, the VDP registers and the bytes
read back. That window takes 76,351 cycles instead of 132,889.

The proof is deliberately narrow:

- *Display off* is known after a mode statement (`text screen`, `tile screen`,
  ... leave the display blanked) until the display is turned on, and from a
  `screen off` or `display off` written at the top level of a routine (not
  under `if`, not in a loop) until a line that could turn the display on or
  move control: `screen on`, `display on`, a mode statement, a label, a call,
  inline ASM, the end of the routine. A loop keeps the window only if every
  line of its body is safe.
- *NMI off* is known by the usual rule (start-up code, `nmi off` / `screen off`
  batch).
- `display off` alone, with NMI still running, is not a window: the
  statements keep their guard and the OS7 loop.
- A routine called from a window is compiled the ordinary way. Mark it
  `guard off`, or use `raw`, when it is only ever called with the display off.
- `put char`, `fill ... at`, `update sprites`, `vpoke`, pictures and
  decompression are unchanged: their fast forms are not exact twins (address
  arithmetic for off-screen cells, the sprite colour mask), or they never
  used the OS7 loops.

Each twin is linked once when used (15 to 25 bytes). Measured on UNDERFOOT
v0.3b: the blank screen before the title lasts 883,587 cycles instead of
963,913 (14 frames instead of 16) and the ROM grows by 17 bytes.

### Scrolling strips and shifted tiles

On ColecoVision, `tile screen shared` maps all three Graphics II screen
thirds to the first 2 KB pattern table and to the shared color table. Use
`tile screen` for programs that need independent pattern thirds.

Declare scroll art at top level. Provide one `data … bytes` tile per cell,
eight pattern bytes each, in column-major order. For a two-row picture,
store the first column's upper and lower tiles before the second column.
The compiler prepares eight horizontal pixel phases. A strip's width is a
power of two in tiles. Use one, two or four tile rows, with up to 32 tiles
per strip or shifted set. Each declaration reserves a distinct range of
pattern slots. Set up NAME cells and colors once. A strip should use the
same foreground/background color pair on each pixel line across its width.

```basic
u16 Camera = 0
u8 Column = 0
strip Far from FarArt columns 1 rows 1 at 128
strip Near from NearArt columns 2 rows 1 at 129
on vblank UploadScroll

tile screen shared
screen off
fill 128 count 32 at 0,4
for Column = 0 to 31
  put char 129 + (Column & 1) at Column,8
next
scroll strip Far to 0
scroll strip Near to 0
flush vram
screen on

ScrollAgain:
Camera = Camera + 2
scroll strip Far to Camera >> 2
scroll strip Near to Camera >> 1
wait
goto ScrollAgain

sub UploadScroll:
  flush vram
end sub

data FarArt bytes
  0, 0, 8, 28, 62, 127, 255, 255
end data
data NearArt bytes
  0, 0, 0, 16, 56, 124, 255, 255
  0, 0, 0, 0, 2, 7, 255, 255
end data
```

`scroll strip` takes a pixel position and wraps it to the strip width.
`flush vram` uploads changed patterns in declaration order. Declare
higher screen bands first and flush near the start of vertical blank,
typically in an `on vblank` routine. The uploader spaces VRAM writes for
active display too, but later scanlines only show the new patterns if
their writes finish before the raster reaches them. Heavy hooks or several
large updates can miss that deadline. Amy warns when all declared uploads
could exceed 768 bytes. Divide those workloads across frames.

`flush vram` in the hook above is wrapped in the managed VRAM guard (two
BIOS register writes, about 520 cycles) although the NMI cannot recur inside
its own handler, and always uses the 31-cycle loop. The raw forms let the
programmer decide:

```basic
sub UploadScroll:
  raw flush vram                 ' no wrapper, unpaced: the hook starts in the blank
end sub
```

| Hook of the example above | Hook cycles, worst / mean | ROM |
|---|---:|---:|
| `flush vram` | 2,202 / 1,843 | 1,035 |
| `raw flush vram paced` | 1,682 / 1,323 | 976 |
| `raw flush vram` | 1,490 / 1,163 | 1,129 (974 when the load-time flush is raw too) |

`raw flush vram` has its own send chain, so a program that uses both forms
carries both. `raw flush vram paced after N` sends the first N bytes of the
flush unpaced and the rest paced (2 bytes of RAM); it pays on large flushes
(one 256-byte strip: 9,004 cycles guarded, 7,854 with `paced after 128`,
5,661 raw) and costs about 110 cycles of bookkeeping per run on small ones.
Contract: as for every raw form. Test: `tools/test-raw-flush-vram.mjs`.

`shifted tiles Dome from DomeArt size 16,16 at 208` uses the same
column-major input format. It reserves an extra tile column so
`shift tiles Dome to Offset` can move the pattern 0–7 pixels right without
clipping its final column. Queue the phase before flushing. Use
`put shifted Dome at 5,17` to draw the NAME cells at a fully visible
position. That statement writes the NAME table immediately. For moving
objects, update those cells near blanking and restore the previous
background cells when the object changes tile column or row.

Each declaration reserves two bytes of user RAM and eight prepared
pattern phases in fixed ROM. The input art table also remains available
to the program. The `scroll strip` and `shift tiles` commands skip positions
that would produce identical phases. Use these statements in a stock
ColecoVision cartridge or the fixed source of a MegaCart project.

The [runtime regression](../tools/test-scroll-parallax-runtime.mjs)
measures a four-plane scene using UNDERFOOT's strip geometry plus a
shifted 16×16 object. When every plane changes, it sends 688 pattern
bytes. With optimization Off, the largest measured upload was 23,717
cycles. Total active work, from the VBlank interrupt to the next
`wait`, peaked at 26,018 cycles. That is 43.6% of an NTSC frame and
36.5% of a PAL frame. Both runs showed zero torn frames and zero
dropped VRAM writes over 640 frames. The measurement uses a dedicated
scrolling scene. Account for any game logic, audio and sprite writes
when budgeting a full game.

### Raycast views

`raycast view` casts 32 rays and stores a height and wall variant for each
column in a named compiler-managed buffer. `draw columns` renders the
buffer as 32 eight-pixel strips with pixel-height walls in Graphics Mode II.
It draws the upper 20 tile rows on a hidden NAME page and presents them
at the next vertical blank. The bottom four rows show the floor pattern.

```amy
u16 CameraX = $0180, CameraY = $0180
u8 Heading = 0
mode 2 screen
screen on
nmi off
LookAround:
raycast view map Room at CameraX, CameraY heading Heading into View
draw columns View with variants WallColors
inc Heading
goto LookAround

data Room bytes
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0
  1,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,1
  2,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,2
  3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,4,4,4,4,4,4,4,4,4,4,4,4,4,4,4,4
end data
data WallColors bytes
  9,8,8,6,6,1, 7,5,5,4,4,1, 3,2,2,12,12,1
  11,10,10,8,10,1, 15,14,14,14,14,1
end data
```

Declare `Room` with `data Room bytes` followed by 32 bytes per row for
3–32 rows. Tiles 0–4 are wall materials, and 255 is open space. Enclose
the boundary with wall tiles. Position values are unsigned 8.8 tile
coordinates, so `$0180` is tile 1 plus half a tile. Heading is an
unsigned byte with east, south, west and north at 0, 64, 128 and 192.
A camera inside a wall or outside the map produces an empty view.

Declare `WallColors` as 30 palette nibbles in data bytes. In material
order, supply the two alternating scanline colors for each of its three
brightness variants, starting with the brightest. The renderer installs
the variants on the first draw. It uses one column buffer and one wall
palette per cartridge, with separate named maps allowed. Map and
projection tables occupy fixed ROM space on MegaCart.

Keep VDP NMI disabled while drawing. The renderer owns NAME pages
`$1800` and `$1C00`, and the pattern and color tiles for the view.
The first draw installs the wall patterns and restores the caller's
display state when the completed page is ready.

`draw columns` refuses to compile unless `nmi off` precedes it in the same
routine, reads the VDP status, and waits for a fresh vertical blank before
each page flip. `raw draw columns View with variants WallColors` compiles
wherever it is written (in a routine called with NMI off, for example),
never touches the status port, and flips as soon as the hidden page is
complete: eight views of the test scene take 30 frames instead of 37. The
programmer guarantees that no VBlank NMI arrives during the statement and
accepts that a flip can land in the picture (one torn frame). A cartridge
uses one of the two forms, not both. Test: `tools/test-raw-draw-columns.mjs`.

### Graphics modes

```basic
text screen
tile screen
mode 2 screen
bitmap screen
bitmap screen color $F0
picture screen
multicolor screen
backdrop sky blue
```

Canonical forms:
- `text screen`
- `tile screen`
- `mode 2 screen`
- `bitmap screen` / `bitmap screen color $F0`
- `picture screen`
- `multicolor screen`

The old `graphics mode 1/2/3 ...` spellings were removed when an exact modern
equivalent exists. `graphics mode 1 text` remains as a raw Mode 1 setup primitive:
unlike `text screen`, it does not also upload the BIOS font and initialize colors.

`bitmap screen` is the normal drawable bitmap surface for `pset`, `preset`,
`line`, and `circle`; its default color byte is `$F0`, so the color clause is
optional.

The `3-D Super Plotter` example is an advanced use of this documented surface.
Its perspective projection, mesh traversal, custom fast pixel routine, and
hidden-line horizon are program code, not a built-in `plot 3d` command. The Amy
language features it relies on are the ordinary supported forms `tile screen`,
`bitmap screen color C`, `define chars`, `fill mode 2 text color with C`,
`fill Char count N at X,Y`, `copy ... count N to vram.*`, `print at`,
`digits$()`, `nmi on/off`, and the sound-table commands documented below.
See `studio/examples-src/3d-super-plotter.alexis` for the complete implementation.

`picture screen` is the raw Graphics II picture/table surface used before
uploading or decompressing full-screen pattern/color assets.

`mode 2 screen` is the raw Graphics II / TMS9918A Mode 2 table surface for
hybrid screens driven by the NAME table while the program manages PATTERN and
COLOR thirds itself. It only sets the VDP mode/table registers. It does not load
ASCII, duplicate pattern thirds, duplicate color thirds, fill colors, or clear
the name table. Use this for Dacman-style screens where tiles are placed through
the NAME table, but different screen thirds may need independent color tables
(for example bronze/silver/gold medal colors sharing the same patterns).

For a slow custom Mode 2 setup, stop frame service and keep the display blank
immediately after selecting the mode, before uploading or drawing tables:

```basic
mode 2 screen
nmi off
display off
' upload PATTERN, COLOR, NAME, and sprite tables here
nmi on
display on
```

Do not arm title/menu input before a multi-frame setup is complete. Input read
during a long draw can be consumed before the finished screen becomes usable.

### Temporal 120-color pictures

```basic
picture screen
' Upload the two prepared 6 KB banks before enabling the effect.
120 colors on
screen on

' Later, before displaying an ordinary Graphics II picture:
120 colors off
```

`120 colors on` enables the historical 120C temporal display technique. Once per
VBlank, Amy alternates the TMS9918A table registers between these two phases:

| Phase | R3 COLOR table | R4 PATTERN table |
|---|---:|---:|
| A | `$7F` (`$0000`) | `$04` (`$2000`) |
| B | `$FF` (`$2000`) | `$00` (`$0000`) |

The two 6 KB VRAM banks are therefore dual-purpose: each bank is interpreted as
pattern bytes in one frame and color bytes in the other. This is frame-temporal
alternation, not a scanline raster effect. On NTSC each phase is visible at 30
Hz; on PAL each phase is visible at 25 Hz.

To see the mixed colours in Amy Studio's emulator, set **Persistence** to
**Two-frame average** in the emulator's quick settings: each frame is shown
mixed half and half with the one before it, as a CRT television and the eye
do. With it off (the default) a flat monitor shows the two phases flickering.
It changes the display only: see "CRT persistence" in
`docs/TMS9918A-CRT-OVERSCAN.md`.

`120 colors off` stops the alternation and restores standard Graphics II tables
(R3=`$FF`, R4=`$03`). The generated NMI preserves registers and remains compatible
with scene frame handlers, top-level `on vblank`, controllers, music, and sound. Projects that never use either
command include no 120C runtime and reserve no 120C RAM.
Using either command reserves the two 120C state bytes before controller and user
variables and links the update routine; `120 colors off` is therefore valid even
when the same source never executes `120 colors on`.

The commands do not convert an ordinary picture into 120C data. The uploaded
banks must have been authored or converted specifically for the dual pattern/color
interpretation; enabling the effect over unrelated VRAM data produces an invalid
image.
`text 40 screen` is intentionally not enabled yet. The VDP has a real 40-column
text mode, but Amy's current text I/O helpers calculate `y * 32 + x`; enabling
the screen setup before 40-column `print at` / `put` address math exists would
compile misleading programs.

`graphics bitmap` and `graphics mode1` were removed; use `picture screen` for
raw picture-table setup and `bitmap screen` for drawable bitmap graphics.

`backdrop Color` writes VDP register 7, the TMS9918A backdrop/border color.
`Color` may be a Coleco color name, a constant from `0` to `15`, or a byte
expression. Runtime values are masked to the low color nibble, so alarms and
screen flashes can use `backdrop FlashColor` without inline assembly.
This is separate from Mode 2 text color-table commands such as
`fill mode 2 text color with $F0`, and from character backgrounds in
`set text colors ... on ...`.

`set text colors Foreground [on Background] [at N] [count M]` writes the
standard text color table. If `on Background` is omitted, the background nibble
is `transparent` (`0`), so `set text colors cyan at 6 count 2` writes `$70`.

`text screen` expands to the standard 32x24 ColecoVision text bootstrap:
- `graphics mode 1 text`
- `load default ascii`
- fill the 32-byte text color table with `$F0`
- `cls`

The expanded form is a compiler/library contract, not the style to write in
new Amy code. Use `text screen` unless you are deliberately testing the low
level VDP surface. Mode setup routines blank the display by default,
so `screen off` is normally redundant immediately before `text screen`,
`bitmap screen`, `picture screen`, `mode 2 screen`, or `multicolor screen`.

`load default ascii` also accepts legacy style flags:
- `load default ascii normal`
- `load default ascii bold`
- `load default ascii italic`
- `load default ascii bold italic`

When using a styled default ASCII font in Mode 2, follow it with
`duplicate mode 2 patterns` if you want the styled glyphs copied to all three
pattern thirds.

`tile screen` expands to the Mode 2 text-style tile surface:
- configure the low-level Graphics II text-style tables
- `load default ascii`
- `duplicate mode 2 patterns`
- fill the first 2KB color third with `$F0` (8 color bytes per tile/char)
- `cls`

Use `tile screen` when you want Graphics II pattern thirds with tile-style
8-byte-per-character colors and ordinary text/tile setup. PATTERN data is
duplicated across the three screen thirds; COLOR is initialized for the first
256-tile third ($0800 bytes). Its compact text-oriented setup uses VDP R3=`$9F`,
so all three screen thirds share that same 2 KB COLOR table. Writes to
`vram.color + 2048` and above are not displayed in this mode. Use
`mode 2 screen` (R3=`$FF`) when the program must control
which PATTERN and COLOR thirds are duplicated or left independent.

Explicit Mode 2 table helpers:

```basic
duplicate mode 2 patterns
duplicate mode 2 colors
```

`duplicate mode 2 patterns` copies the first PATTERN third into the second and
third thirds. `duplicate mode 2 colors` does the same for COLOR data. Do not use
`duplicate mode 2 colors` when each third intentionally has distinct colors.

### Name table / screen pages

```basic
cls
set default name table vram $1C00
set screen pages vram.name and vram $1C00
swap screens
```

`set screen pages Display and Write` is the Amy form of the old devkit
`screen(display, write)` helper. `Display` is the name table currently shown by
the VDP; `Write` is the name table used by normal tile/text drawing commands.
`swap screens` exchanges those two pages, which is the classic two-buffer name-table trick used by old getput/lib4ksa projects such as Santa's Gift Run.

When screen pages are split, prefer current-page drawing commands (`print`,
`put char`, `put frame`, `cls`, `fill row`) for the hidden/write page. Direct
VRAM commands such as `fill V count N to vram.name + Offset` always target the physical
address named in the command; they do not automatically follow the current write
page.

Legacy porting signal: old C code that alternates calls like
`screen(name_table1, name_table2)` and `screen(name_table2, name_table1)` should
be ported with `set screen pages ...` plus `swap screens`, not with direct redraw
to `vram.name`.

The table names are also constant 16-bit values in numeric expressions. For
example, `Address = vram.spr_pat + 64` assigns `$3840` to a `u16`; the same
rule applies to `vram.pattern`, `vram.color`, `vram.name`, and
`vram.spr_attr`.

### VRAM direct access

```basic
vpoke vram.name + $0000, $41
vpeek vram.name + $0000 into Value
fill Value count N to vram.name + Offset
fill $20 count 8 to vram.name + $00EC
fill Value count N to vram.pattern
fill Value count N to vram.color
fill Value count N to vram.name
merge PatternBytes count 8 to vram.pattern mask $F0 xor $0F
fill row 10 from 0 count 32 with $20
fill vram.name with sequence $00..$FF repeat 3
fill mode 2 text color with $F0
fill full mode 2 text color with $F0
load mode 2 text colors LegacyColorTable
ByteVar = vdp.status
```

`vdp.status` reads Amy/OS7's RAM status shadow, not the TMS9918A status port directly.
With NMI disabled that shadow does not update, so it must not be used to pace frames in
an NMI-disabled loop. Use `wait` with NMI enabled or a documented inline-ASM port read
when direct hardware status is required.

The `vpeek` destination may be a byte variable, array element, record field,
local-record field, or overlay-qualified byte field. Wider destinations are rejected.

A `fill ... count N to vram.*` or RAM-to-VRAM `copy ... count N` with a runtime
count of zero performs no transfer. This prevents the Coleco BIOS zero-count convention
from turning an empty operation into a 65,536-byte transfer.
The count may be a `u8` or `u16` expression. Amy preserves the independently computed
source and destination addresses while loading a 16-bit runtime count.

In multicolor mode, `Target = pget X,Y` and `Target = pget multicolor X,Y`
accept the same byte destinations, including indexed and overlay-qualified fields.

`fill mode 2 text color with X` fills the first 2KB Mode 2 color third, then duplicates it into the second and third thirds.  
`fill full mode 2 text color with X` fills the full 6144-byte color table directly as one contiguous reset.  
`load mode 2 text colors Source` uploads a legacy compact 32-byte color table by repeating each byte 64 times into the active 2KB Mode 2 text color table, matching old-devkit `load_color`. Use this for ports that have a 32-byte `COLOR` table instead of an already-expanded VRAM color table.  
Both fill commands produce the same final bytes on the standard Amy Mode 2 layout; the non-full form matches the historical duplicated-thirds text setup path, while `full` is the direct total-reset form.

### Copy / Decompress / Show

```basic
copy Charset to vram.pattern
copy PixelBitmaps + StarOffset count 8 to vram.pattern + 128
copy Source count 32 to vram $0800
copy Source count 32 to vram $1C00 + RowOffset
copy RowBuffer count RowSize to Board + DestinationOffset
copy vram.name count 64 to Buffer
copy vram.name to Buffer count 64
merge PatternBytes count 8 to vram.pattern mask $F0 xor $0F
decompress Asset to vram.pattern        ' asset codec inferred when declared with codec metadata
decompress zx0   Table   to vram.pattern ' explicit codec for raw/data labels
decompress zx1   Table   to vram.pattern ' official ZX1 stream, direct to VRAM
decompress zx2   Table   to vram.pattern ' official ZX2 stream, compact direct-to-VRAM decoder
decompress aplib Table   to vram.pattern ' aPPack-compatible stream, direct to VRAM
decompress exomizer Table to vram.pattern ' Exomizer 2 stream, direct to VRAM
decompress msc1 Table to vram.pattern ' MSC1 four-byte sequence stream, direct to VRAM
decompress amyz Table to vram.pattern ' standalone AMYZ stream: embedded 15-byte table
decompress amyzt Table to vram.pattern ' AMYZ tiny stream: fixed buckets, no table
decompress amyzshared Packed with table Widths to vram.pattern ' shared 15-byte table
decompress amyzfast Packed with table Expanded to vram.pattern ' shared 45-byte table
decompress rle   Table   to vram.color
decompress mdkrle Table  to vram.name
decompress pletter Asset  to vram.name
decompress dan1  Asset   to vram.pattern
decompress dan2  Asset   to vram.pattern
decompress dan3  Asset   to vram.pattern
decompress zx7   Asset   to vram.pattern
decompress lzf   Asset   to vram.pattern
decompress bitbuster Asset to vram.pattern
decompress Level to vram.spr_attr + 128  ' unpack at $1B80
copy vram.spr_attr + SourceOffset count 19 to vram.name + TargetOffset
```

Source and destination address expressions use 16-bit arithmetic. For example,
`copy Big + Row * 32 count 32 to vram.name + Row * 32` reaches rows beyond 7
without wrapping the computed offset at 255; no temporary `u16` is required.
The same rule applies to declared RAM arrays: `copy RowBuffer count RowSize to
Board + DestinationOffset` adds the byte offset to `Board` with 16-bit arithmetic.

Amy checks a constant count and constant source offset against the declared source
extent. `copy Tiles + 8 count 8 ...` is valid for a 16-byte table; a count that
continues past byte 16 is rejected. A scalar source also requires a constant count
that fits its declared width. Use an array, record, or DATA block when the count is
runtime-dependent.

When adjacent declarations intentionally form one raw binary stream, make that
low-level contract explicit with `copy bytes`:

```basic
copy bytes Frame0 count 192 to vram.pattern
```

This form permits a transfer to continue beyond `Frame0` into immediately following
ROM data. It does not add padding or bounds checking, so reserve it for generated or
verified layouts. It is distinct from `copy bytes of Value to Buffer`, which exposes
the in-memory bytes of one numeric scalar for debugging.

`decompress` accepts an offset VRAM destination when a codec must unpack into a hidden workspace. `copy VRAM count N to VRAM` accepts a constant count from 1 to 32 and uses Amy's internal 32-byte scratch buffer. This supports row-sized transfers such as placing a compact level rectangle in a larger NAME table without overwriting its HUD.

For declared project assets, prefer `decompress AssetName to vram.*`; Amy uses the codec from the `asset ... codec ...` declaration. Use the explicit `decompress codec TableName to vram.*` form for old ROM data labels, generated tables, or cases where there is no asset metadata.

`exomizer` reserves a 256-byte-aligned, 156-byte work table in RAM only when the project uses that codec. Its direct-VRAM decoder is 226 bytes. The generated `AMY_EXOMIZER_TABLE` address depends on the other runtime services: the reserved range is `AMY_EXOMIZER_TABLE` through `AMY_EXOMIZER_TABLE + $009B`. Never hard-code that address or overlap the range with globals, overlays, or scratch RAM; verify it in the generated ASM/RAM report. The picture compressor compares payload and decoder cost with RAW and the other codecs rather than assuming Exomizer is smaller.

`msc1` uses literal packets and references to four-byte sequences in its compressed ROM/RAM stream. Its 72-byte direct-to-VRAM decoder never reads VRAM, making it simple and fast, but its compression is specialized and usually weaker than ZX0. Let the picture compressor compare payload plus decoder cost for each asset instead of selecting MSC1 globally.

`amyz` reads the standalone `.amyz` form produced by Amy Studio's compression
tools: a 15-byte fitted bucket table followed by the token stream. Its compact
direct-to-VRAM decoder preserves IX. `amyzt` uses fixed buckets and therefore
needs no table; it is useful when the decoder/table overhead matters more than
the last few compressed bytes. `amyzshared` takes a raw AMYZ token stream and a
shared 15-byte table; `amyzfast` takes the same token stream and its expanded
45-byte table. Both explicit forms store the table pointer in Amy's scratch
buffer for the duration of the call, so they do not reserve user RAM. They are
intended for generated projects and are not inferred from standalone `.amyz`
files. Do not substitute one representation for another.

`upkr` uses a 221-byte arithmetic decoder and reserves a 256-byte-aligned,
322-byte probability/work area only when the project needs it. The generated
`AMY_UPKR_PROBS` range must not be hard-coded or overlapped. Amy accepts both
`.upkr` and `.upk` assets and supports the ordinary `decompress upkr ... to
vram.*`, declared-asset, picture and MegaCart bank forms. UPKR is much slower
than the LZ codecs, so use it for loading screens or blanked transitions rather
than frame-time animation. Amy's managed decompression wrapper disables NMI for
the call and restores the previous VDP register-1 state afterward.

`merge Source count N to Target mask M xor X` is the safe Amy form of the old
lib4ksa masked VRAM upload helper. Each byte written is `(source_byte & M) xor X`.
Use it for legacy mask/xor graphics effects. Use ordinary `copy ... to vram.*`
when no mask is needed.

Coleco picture assets are grouped with codec metadata per VDP component, not a
legacy RLE-only table:

```basic
picture TitleScreen:
  pattern from "title.pattern.zx0" codec zx0
  color from "title.color.zx0" codec zx0
  name from "title.name.zx0" codec zx0
end picture

show picture TitleScreen
```

`show picture Name` is the simple all-in-one form: it blanks the display,
selects bitmap graphics mode, uploads/decompresses the picture components,
prepares the name table, then turns the screen on.

`upload picture Name` is the controlled form for programs that want to manage
the video mode, display timing, sprites, fades, or other VRAM work manually. It
only copies/decompresses the picture data. It still prepares the name table: if
a `name` component is declared, that data is loaded into `vram.name`; otherwise
Amy loads the standard `$00..$ff` sequence repeated three times for a full
bitmap screen.

A raw combined `.pc` file can be declared with `pattern_color`; compressed
combined `.pc` files can be previewed in Studio, but source-level `show picture`
should use separate compressed `pattern` and `color` components until a
split-buffer runtime exists.

Studio's Files tab previews ready-to-display picture components (`.pc`,
`.pattern`, `.color`, optional `.name`, including compressed component files
such as `title.pattern.zx0`) using the same codec metadata.

### Pattern definition helpers

```basic
define chars Name at Pos
define chars Digits at 48 count 10
define chars Charset + 128 at 128 count 16
define colors NameColors at Pos
define colors NameColors at 48 count 10
fill mode 2 color thirds at 175 count 1 with $41
set sprite pattern table vram.pattern
set sprite pattern table vram.spr_pat
reflect pattern 0 to 16 count 1 vertical
reflect pattern 16 to 17 count 1 horizontal
rotate pattern 17 to 18 count 1 90
enlarge pattern 18 to 32 count 1
```

`define chars ... at N` copies 8-byte character patterns into all three Mode 2 pattern thirds automatically. A source may use a constant byte offset (`Source + Offset`) when an explicit `count` is supplied.
`define colors ... at N` copies 8-byte color rows into all three Mode 2 color thirds automatically. `fill mode 2 color thirds` fills the same tile range in all three COLOR thirds without repeating three VRAM commands.

`reflect pattern`, `rotate pattern`, and `enlarge pattern` use Coleco BIOS
pattern transforms.
Source and destination are pattern indexes, not byte addresses. `vertical`
flips top to bottom; `horizontal` flips left to right. Amy intentionally
does not expose the old BIOS numeric table-code parameter here.

Parameter reference:

| Parameter | Meaning |
| --- | --- |
| `Src` | Index of the first 8x8 source pattern in the selected Graphics II third. It is not a VRAM byte address. |
| `Dst` | Index of the first destination pattern. Reflect and rotate consume one destination per source; enlarge consumes four. |
| `count N` | Number of consecutive 8x8 source patterns to process. Each source is transformed independently. |
| `vertical` | Flip every 8x8 source top-to-bottom, including reversal of its eight Graphics II COLOR rows. |
| `horizontal` | Flip every 8x8 source left-to-right. COLOR rows remain in the same order and their foreground/background nibbles are not exchanged. |
| `90` | Rotate every 8x8 PATTERN clockwise. OS7 copies the original eight COLOR rows because arbitrary rotated Graphics II colors cannot always be represented with only one foreground/background pair per row. |

`count` does not describe an image width, height, or number of pixels. For
example, `count 4` may refer to four unrelated tiles, a 32x8 strip, or the four
tiles of a 16x16 picture. The BIOS transforms their internal 8x8 pixels but
does not rearrange their positions in the NAME table. A complete multi-tile
flip or rotation must therefore also reorder the tile indexes in the picture.

```basic
' Four independent 8x8 results at patterns 64..67.
reflect pattern 32 to 64 count 4 horizontal

' Four source patterns each become a separate 16x16 result.
' Destination groups are 64..67, 68..71, 72..75, and 76..79.
enlarge pattern 32 to 64 count 4
```

Stock OS7 contains a defect in its Graphics II top-bottom color path: it
reverses the eight COLOR bytes into `WORK_BUFFER+8`, then `PUT_COLOR` uploads
the unchanged bytes at `WORK_BUFFER`. Amy corrects this by applying the same
BIOS flip directly to table code 4 after transforming the pattern. A
top-bottom flip therefore reverses both PATTERN rows and COLOR rows; a
left-right flip keeps the row colors in their original order.

`enlarge pattern` converts each 8x8 source into four consecutive patterns for
a 16x16 result. In Graphics II it also expands the corresponding color rows.
The BIOS output order is top-left, bottom-left, top-right, bottom-right. This
means each source color row is repeated twice vertically, then copied to both
output columns. For example, `$F1,$E1,...,$81` becomes
`$F1,$F1,$E1,$E1,...,$81,$81` in both left and right tiles. The OS7 Pattern
Transform Lab displays eight distinct row colors and verifies all 32 generated
COLOR bytes at runtime.

Larger results are compositions rather than a larger BIOS primitive. Enlarging
the four tiles of a 16x16 picture provides enough transformed tiles for a
32x32 picture, but Amy currently leaves their NAME-table placement to the
program. For each source, place `Dst` and `Dst+2` on the upper row and `Dst+1`
and `Dst+3` on the lower row. Repeat that mapping for every source tile in its
proper enlarged position.

The operation reserves the BIOS 40-byte work area at `$7000-$7027`; it is currently
rejected in OS7 projects that also use the fixed sound pointer at `$7020`.
Graphics II keeps independent PATTERN and COLOR storage for each vertical screen
third. Transform index `N`, `N + 256`, and `N + 512` when the same generated
tile must be visible in all three thirds. The OS7 Pattern Transform Lab shows
this explicitly.

### Bitmap mode drawing (Graphics Mode 1)

```basic
pset 10,10
pset 10,10 color 15
preset 10,10
line 20,20 to 220,170
line 20,20 to 220,170 color 15
circle 80,100 radius 20
circle 80,100 radius 20 color 15
pset multicolor 2,2 color 5
PixelColor = pget multicolor 2,2
wipe screen up
wipe screen down
wipe bitmap up
wipe bitmap down
```

`wipe screen up/down` blanks name table rows one per frame (text mode).  
`wipe bitmap up/down` clears bitmap color rows one pixel-row per frame (mode 1/2 bitmap).

`pset multicolor` / `pget multicolor` access the two-pixels-per-byte pattern
bytes used by Graphics Mode 3. The color is a 4-bit nibble. `mode3` is accepted
as a technical alias, but `multicolor` is the clearer Amy spelling.

To clear a multicolor screen, clear the visible pattern bytes:

```basic
multicolor screen
cls
```

`cls` preserves the active mode. In multicolor mode it clears the visible
pattern bytes; bitmap modes clear their pixels and restore the default color.
Text mode fills the NAME table with `$20`, while `tile screen` fills it with
tile `$00`. Use `cls with Tile` to fill the current NAME table with an explicit
byte value, for example `cls with $20` or `cls with EmptyTile`.

Inside a subroutine, Amy conservatively propagates screen modes through direct
call chains. If every proven caller uses the same mode, plain `cls` receives
that mode-specific implementation without runtime state. Callers proven to use
incompatible modes produce an error and should use `cls with Tile` or separate
routines. Control-flow paths that cannot yet be proven preserve the historical
text-compatible `$20` fallback rather than silently specializing the routine.

`plot` was removed; use `pset`.

---

## Text Output

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `print at X,Y, "TEXT"`, `print at X,Y, "SCORE ", Score`, `print centered at Y, "TEXT"`, `cls` | computes the screen address; no protection is added, so draw after `wait` |
> | Game | `put Name at X,Y` (text kept in a `data ... chars` block), `put ... frame`, `fill row`, `format ... into`, `bcd` scores | the same |
> | Machine | `put char V at X,Y`, `fill ... count N to vram.name + Offset`, `vpoke vram.name + Offset, V` | `put char` and `vpoke` take a lock (85 to 90 cycles) that `nmi off` does not remove |
>
> See [Raw statement forms](#raw-statement-forms) for `raw print` and `raw put char`. Column first, then row; 32 columns (0 to 31) and 24 rows (0 to 23). Keep words out of columns 0, 1 and 31: many TVs hide them.


```basic
print at X,Y, "TEXT"
print at X,Y "TEXT"        ' BASIC shorthand: comma before the first string is optional
print Counter at X,Y digits 3      ' type inferred
print Counter at X,Y width 3       ' right-aligned with pad tiles instead of leading zeroes
print Score at X,Y digits 5
print Delta at X,Y digits 11
print Coins at X,Y
print Speed at X,Y
print centered at Y, "READY"
print at X,Y, "SCORE:", Coins
```

Canonical defaults:

```basic
print Counter at X,Y digits 3          ' u8 defaults to 3 digits
print Score   at X,Y digits 5          ' u16 defaults to 5 digits
print Delta     at X,Y digits 4        ' i8
print Delta16   at X,Y digits 6        ' i16
print Counter32 at X,Y                 ' u32
print Delta32   at X,Y digits 11       ' i32
print Speed     at X,Y                 ' fixed
print ScreenX   at X,Y                 ' ufixed
```

Legacy prefixed forms like `print byte ...` and `print word ...` are retired from the active AMY surface.

Canonical `digits N` and `width N` clauses accept numeric literals or named numeric
constants. They are folded at compile time and retain the bounds required by the value type.

`print centered at Y, "TEXT"` is a compile-time convenience for string literals.
It centers on the 32-column ColecoVision text line and rejects literals longer
than 32 characters. When the padding is odd, the extra column stays on the left
so 31-character titles start at column 1 instead of the CRT-riskier column 0.
Explicit-position `print` uses `X,Y`; centered `print` takes only `Y` because
Amy computes `X`. A constant-position literal that reaches the final NAME-table cell
is clipped there; it never continues into the sprite attribute table.

`put Source + Offset count N at X,Y` writes a runtime-selected slice of a ROM DATA block or byte array. Use fixed-width `data ... chars` rows plus an offset table for compact menus, status messages, and tilemap rows without one print routine per choice.

With an explicit count, a bare 16-bit scalar is a pointer: after
`MsgPtr = @ClearTxt`, `put MsgPtr count MsgLen at X,Y` reads from the
address stored in `MsgPtr`. The caller must ensure that `MsgLen` bytes are
readable there and fit the intended screen region. A zero count writes nothing.

Dense `print at X,Y, ...` note:
- When the first printed item is a string, Amy also accepts the natural BASIC form `print at X,Y "TEXT"`; following items still use commas.
- Amy treats mixed-item `print at` as a source-level convenience and lowering feature
- it is not meant to imply a heavy runtime `printf` interpreter
- the intended implementation model is compile-time expansion into the ordinary underlying text and numeric print helpers

### Format into buffer

```basic
format Score into Buffer digits 5       ' type inferred
format Score into Buffer width 5        ' right-aligned with pad tiles instead of leading zeroes
format Counter32 into Buffer
format Delta32 into Buffer digits 11
format Coins into Buffer

format Score   into Buffer digits 5
format Delta     into Buffer digits 4  ' i8
format Delta16   into Buffer digits 6  ' i16
format Counter32 into Buffer           ' u32
format Delta32   into Buffer digits 11 ' i32
format Speed     into Buffer           ' fixed
format ScreenX   into Buffer           ' ufixed
format Score   into Buffer              ' BCD: buffer length must match digit count
```

Amy infers the numeric format from the source declaration; do not repeat the type
between `print`/`format` and the value. Historical typed spellings were removed.
Declare four-byte numeric values as `u32` rather than as raw `u8[4]` arrays.

BCD values additionally accept `print Score at X,Y tiles Offset` when their digits
must use a non-ASCII tile range.

`u32` destination buffer: 10 bytes.
`fixed` destination buffer: 7 bytes.
`ufixed` destination buffer: 6 bytes.
BCD destination buffer: matches BCD digit count.
`format ... into Buffer` can target a global or local `u8` buffer, including a
fixed-array field qualified through a record or RAM overlay. The destination must be
large enough for the selected numeric format; `format hex` separates multi-byte values
with spaces and preserves their little-endian memory order.

Numeric text expressions are the lightweight runtime string surface for current Amy:

```basic
print at 0,0, "SCORE " + str$(Score)
print at 0,0, "X:" + str$(PlayerX)
print at 0,1, "SCORE " + str$(Score, digits 5)
print at 0,2, "SCORE " + str$(Score, width 5)
print at 0,3, "SCORE " + digits$(Score, 5)
print at 0,4, "SCORE " + width$(Score, 5)
Line = "SCORE:" + str$(Score)    ' only when you need a reusable u8 buffer
```

`str$(Value)` accepts the current numeric families: `bool`, `u8`, `i8`, `u16`,
`i16`, `u32`, `i32`, `fixed`, `ufixed`, `fixed32`, `fp5`, and `bcd`.
The result is compiled directly into a fixed `u8` buffer or immediate screen
output. It does not allocate a dynamic string and does not introduce a general
runtime string type.

Plain `str$(Value)` emits only the sign and significant decimal characters:
`str$(20)` is `20`, not `00020`, and `"A" + str$(20) + "B"` is `A20B`.
When assigned into a fixed buffer, unused trailing cells are filled with spaces.

For scoreboard-style fields, use explicit padding:

- `str$(Value, digits N)` or `digits$(Value, N)` writes a zero-padded field
- `str$(Value, width N)` or `width$(Value, N)` writes a right-aligned field using the configured pad tile
- `N` is currently a literal field width from 1 to 16; runtime-variable field widths are rejected explicitly
- this is Amy's readable equivalent of CVBasic's compact `<N>` / `<.N>` print prefixes

Numeric glyph output can be customized globally:

```basic
set number digits to $30
set number pad to $20
```

- `set number digits to TileValue` selects the tile base used for digits `0..9`
- `set number pad to TileValue` selects the tile used for left padding in `width` formatting
- `digits N` keeps the existing zero-padded behavior
- `width N` right-aligns using the configured pad tile instead of leading zeroes

Current note:
- this configurable digit/pad remap applies to the core `print` / `format` numeric paths
- BCD output still has its own explicit tile-offset behavior

### Char / tile output

```basic
put char $41 at X,Y
put TitleLine count 9 at 8,8
put TitleLine at 8,8
put TitleLine centered at 20
Var = get char at X,Y
return get char at X,Y  ' inside a function returning u8/i8
fill Char count N at X,Y
```

`get char at X,Y` is a byte-valued input. It may be returned directly from a byte
function, compared directly in an `if`, and passed directly to a one-parameter byte routine. Assign it to a
temporary first when a larger argument list would make its coordinate comma ambiguous.

For `put Name at X,Y` and `put Name centered at Y`, `Name` must be a known-length
`u8[]` buffer or ROM `data` block. The compiler infers the count; centered uses
`ceil((32 - length) / 2)`.

Historical syntax is catalogued separately in [amy-removed-forms.md](amy-removed-forms.md).

---

## Sprites

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `sprites 16x16`, `copy Shape to vram.spr_pat`, `set sprite count N`, `set sprite I to Y,X,Pattern,Color`, `update sprites` | keeps a table of sprites in RAM and uploads it when you say `update sprites` |
> | Game | `sprites flicker on` (more than 4 on a row), `sprites stable A to B`, metasprites, `animation`, `draw object`, collisions with `hitbox` | rotates the sprite order each frame; draws several sprites as one actor |
> | Machine | `update sprites from First count Count`, `copy Table count N to vram.spr_attr` (your own table) | a bulk upload like any other |
>
> See [Raw statement forms](#raw-statement-forms) for `raw update sprites`. Row (Y) first, then column (X), in dots. Only 4 sprites show on one row of the screen; the compiler cannot see a fifth, so use `sprites flicker on` when it can happen.


```basic
sprites 8x8
sprites 16x16
sprites simple
sprites double
sprites stable 0 to 2
sprites flicker on
sprites flicker off
set sprite count N
set sprite I to Y,X,Pattern,Color
set sprite I + 1 to SpriteY - 1,SpriteX - 8,Pattern,Color
set sprite I tile TileX,TileY pattern Pattern color Color
set sprite I tile TileX,TileY pattern Pattern color Color offset DX,DY
set sprite I y to Y
set sprite I x to X
set sprites 0,1,2,3 x to X
set sprite I pattern to Pattern
set sprite I color to Color
Var = sprite I y
Var = sprite I x
Var = sprite I pattern
Var = sprite I color
hide sprite I
clear sprites
clear sprites from 4 count 4
update sprites
update sprites from 4 count 4
```

One logical actor may use up to four consecutive hardware sprites without
duplicating its renderer:

```basic
data PlayerMeta metasprite layers 3
  frame 0,15, 4,11, 8,1
  frame 12,15, 16,11, 20,1
end data

set metasprite PlayerMeta frame AnimationFrame to PlayerY,PlayerX using sprite 0
update sprites
```

For a compact cooperative animation, declare a named animation at top level after
its metasprite data and call it once per intended update, normally after `wait`:

```basic
animation PlayerWalk using PlayerMeta every 8 updates

MainLoop:
  wait
  update animation PlayerWalk to PlayerY,PlayerX using sprite 0
  update sprites
  goto MainLoop
```

Each animation reserves exactly two RAM bytes: its update counter and current
frame. The declaration accepts a constant interval from 1 to 255. `update
animation` is synchronous and nonblocking: it advances the counter, wraps the
metasprite frame, and writes the selected frame to the sprite shadow table. It
does not install an NMI hook, read the clock, or upload the SAT. Calling it more
or less than once per video frame intentionally changes its speed; use `update
sprites` separately when the shadow table is ready. Programs that need unrelated
timing or start/stop control should continue using explicit variables or named
timers.

Each frame contains one `Pattern,Color` pair per layer. Layers are written in
source order to consecutive SAT entries, so the first layer has the highest
TMS9918 priority. The layer count and first sprite are compile-time constants;
the frame and coordinates are byte expressions. Constant frames and sprite
ranges are checked at compile time. Rendering is synchronous, allocates no RAM,
does not update VRAM, and performs no hidden NMI work. Call `update sprites`
normally after changing the shadow table. Keep every layer inside a protected
`sprites stable` range when sprite flicker is enabled.

### Game objects (tiles and sprites drawn together)

A game object is one logical actor or piece of scenery built from a NAME-table
tile frame, hardware sprite layers, or both. Declaring it once keeps the tiles
and the sprites aligned, so game code places a single thing instead of
repeating coordinate arithmetic for every part.

```basic
data Knight object size 2,2 sprites 2
  frame tiles 128,129,160,161 sprites 4,15,0,0, 8,6,0,-8
  frame tiles 130,131,162,163 sprites 12,15,0,0, 8,6,4,-8
end data

draw object Knight frame Pose at TileX,TileY using sprite 4
update sprites
```

- `size W,H` is the tile frame size in characters. `sprites N` is the number of
  sprite layers, 1 to 8. Either part may be omitted, but not both.
- Each `frame` lists `W*H` tile numbers in row order, then one
  `pattern,color,dx,dy` group per sprite layer. `dx,dy` are constant pixel
  offsets from the object's top-left corner, from -128 to 127.
- `draw object Name frame F at TileX,TileY using sprite N` writes the tile frame
  to the NAME table and sets sprite layers `N`, `N+1`, ... in the sprite shadow
  table at the same position. Layers are written in source order, so the first
  layer has the highest TMS9918 priority. `frame F` may be omitted for frame 0.
- An object declared without `size` has no tiles and is placed in pixels, in the
  same `Y,X` order as `set sprite`: `draw object Spark frame F to Y,X using sprite 6`.
- `erase object Name at TileX,TileY with Tile using sprite N` fills the tile
  area with `Tile` and hides the sprite layers. A sprite-only object uses
  `erase object Name using sprite N`.

The first sprite is a compile-time constant; the frame is a constant or a plain
variable; coordinates are byte expressions and are read once per layer and per
erased row, so keep them free of side effects. Constant frames are range-checked.

Objects are lowered at compile time to `put ... frame size`, `fill ... count`,
`set sprite ... tile ... offset`, `set sprite ... to`, and `hide sprite`. They add
no runtime routine and no RAM. ROM cost is the tile frames, a word table when
there are several tile frames, and one byte table for each sprite field that
actually changes between frames; fields that stay constant become literals.
As with every sprite statement, call `update sprites` afterwards, and upload the
tile and sprite patterns yourself (`copy ... to vram.pattern`, `define sprites`).
The Object Composer (Studio menu: **Graphics > Object Composer**) draws these
objects and writes this data for you.

Literal sprite indexes must be in `0..31`; an out-of-range literal is a compile error. The full setter, single-field setters/getters, `hide sprite`, and named-hitbox collision operands accept byte-sized runtime index expressions. Constant forms still fold to direct shadow-table addresses. Multi-sprite field lists and partial clear/update ranges remain constant-only compile-time operations.

After changing shadow entries, call `update sprites`.  
Sprite shadow writes are not visible until `update sprites`.
This is an intentional machine contract:
- `set sprite ...`, `set sprite I y/x/pattern/color to ...`, `hide sprite`, and `clear sprites` modify shadow state only
- `clear sprites from First count Count` hides a constant range without changing sprite count
- `update sprites` uploads the active shadow entries to the VDP
- `update sprites from First count Count` uploads only a constant range and writes the sprite terminator after that range
- AMY keeps that boundary explicit to protect predictable ColecoVision rendering behavior

The optional `sprites flicker on` mode prevents the same fifth sprite from
remaining invisible whenever more than four sprites occupy one scanline. Amy
uses the VDP overflow flag captured by the NMI and changes only the physical SAT
upload order for the following frame. When no overflow is reported, the current
order stays unchanged. Logical sprite numbers used by setters, collision tests,
symbols, and the debugger never change.

Declare one constant stable range when a player or another object is composed of
layered sprites:

```basic
sprites stable 0 to 2
sprites flicker on
```

The stable range is uploaded first in its original relative order, ahead of
every non-stable sprite. It must be one contiguous range in `0..31`; omit it
when every active sprite may rotate. After a reported overflow, the runtime
advances the starting index for the non-stable sprites. It rotates the whole
non-stable list, not just the sprites competing on a particular scanline, so
it does not guarantee a minimum visibility rate or prevent consecutive
dropped frames. `sprites flicker off`
returns the next full update to ordinary logical-index order. A project using
flicker cannot use `update sprites from ... count ...`, because a partial upload
cannot preserve the complete priority order and terminator safely.

The two stable endpoints may be literals or named numeric constants. Both must
resolve at compile time to an ordered range within `0..31`.

Flicker is the visible compromise, not the objective: alternating priority lets
all conflicting objects appear over successive frames. Stable layered sprites
remain intact while less important enemies or objects share the remaining four-
sprites-per-scanline capacity.

The TMS9918 resolves overlapping opaque sprite pixels by sprite-table order:
the lower sprite index appears in front of every higher index. For example,
smoke in sprites 0-2 is drawn in front of a train in sprite 3. This priority
does not bypass the hardware limit of four visible sprites on one scanline;
the fifth and later sprites on that line are not rendered.

In Graphics I/II, sprite Y value `$D0` is not merely off-screen: it terminates
the sprite attribute list, so every following sprite is ignored. When an
inactive lower-index sprite must precede active higher-index sprites, use a
transparent pattern at an off-screen non-terminator Y such as `$CF` (207).

`set sprite I to Y,X,Pattern,Color` is the native pixel-coordinate form and
keeps the ColecoVision sprite Y convention visible. `set sprite I tile X,Y
pattern P color C` is the tile-map convenience form: it lowers to pixel
coordinates `X * 8` and `Y * 8 - 1`, so a sprite whose top-left visual pixel is
on tile `(X,Y)` lands where a game programmer expects.

Add `offset DX,DY` when the gameplay point is not the sprite's top-left corner.
Offsets are signed pixel adjustments after tile-to-pixel conversion. For
example, `offset -4,-8` places an 8x8 sprite around a center/feet-style anchor
instead of directly at the tile's top-left visual pixel.

`sprite I y`, `sprite I x`, `sprite I pattern`, and `sprite I color` read from
the Amy sprite shadow table, not directly from VRAM. `I` accepts a constant, byte variable, or byte expression;
constant indexes are checked in `0..31`. These getters are useful for animation routines that
move or inspect shadow entries before the next `update sprites`. Sprite fields can also be used in byte expressions with ROM byte tables, for example `set sprite 4 x to sprite 0 x + StarDX[I]`.

---

## Input

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `joypad(1).left` / `.right` / `.up` / `.down` / `.fire`, `wait fire` | reads and decodes both controllers every frame |
> | Game | `joypad(1).fire.pressed` (once per push), `choose menu`, `pause until press`, `sleep after`, `keypad(1)` | remembers the previous frame to find new presses; needs `wait` in the loop |
> | Machine | `joypad(1)` as a raw byte, `spinner(1)`, `vdp.status`; `controllers manual` with `poll controllers` (the poll runs when you say, not in the frame interrupt) | the same frame poll; with the frame interrupt off the value stops changing (hint B210 when nothing in the program turns it on); with `controllers manual` nothing is polled until `poll controllers` runs |
>
> The poll you call yourself is described under [Controllers on demand](#controllers-on-demand).


Inline input expressions are the canonical default style for common controller/status reads:

```basic
if joypad(1).up then
  dec PlayerY
end if

if joypad(1).fire then goto Fire
if joypad(1).fire.pressed then goto FireOnce
if joypad(1).fire.released then goto FireReleased
RawPad = joypad(1)
AnyStandardFire = joypad(1).fire
AnyActionButton = joypad(1).action
Key = keypad(1)
Spin = spinner(1)
FrameCount = frame
print vdp.status at 0,0
```

Preferred modern forms:

```basic
Pad1 = joypad(1)
Key1 = keypad(1)
X += spinner(1)
Y += spinner(2)
FrameVar = frame
print vdp.status at 0,0
```

Joypad direction and button properties are normalized byte values: they return
exactly `0` or `1`. Combine both controller ports directly when either player may
control the same action:

```basic
Up  = joypad(1).up    | joypad(2).up
Dn  = joypad(1).down  | joypad(2).down
Lf  = joypad(1).left  | joypad(2).left
Rt  = joypad(1).right | joypad(2).right
Btn = joypad(1).fire  | joypad(2).fire
```

`|` is bitwise OR, which is also a logical OR for these normalized operands. No
`? 1 : 0` conversion is needed, and Amy does not currently define either the
`?:` conditional operator or `:` as a general statement separator. Unlike a
sequence containing only `if joypad(...).property then Value = 1`, each direct
assignment also clears `Value` when neither controller holds the input. This
makes it the preferred concise form for current-state input.

Do not assume the concise source is smaller yet. In the October 24, 2026
compiler, the five assignments above occupy 554 bytes in a minimal Balanced ROM;
the equivalent implementation with five explicit zero assignments followed by
ten `if` statements occupies 536 bytes. The 18-byte difference is a known code
generation opportunity in combined normalized-input expressions, not a reason
to use the incorrect latching form without the zero assignments.

Append `.pressed` or `.released` to a joypad direction or button property to
detect one edge. The result stays stable for repeated reads during the same
program frame and does not repeat while the input remains unchanged:

```basic
if joypad(1).button1.pressed then Jump
if joypad(1).fire.pressed then Confirm
if joypad(Port).action.pressed then AnyAction
if joypad(1).button1.released then Land
if joypad(Port).action.released then ActionsReleased
```

Edge state is allocated only when this syntax is used. One edge kind on a
constant port costs two runtime RAM bytes; using both kinds costs three because
they share the previous-input byte. A variable port reserves the corresponding
state for both ports. A frame loop using either suffix must contain `wait`; Amy
rejects unsynchronized busy polling instead of emitting an unreliable edge test.

`spinner(N)` is a signed, consumable movement delta. Each read atomically returns
and clears the ticks accumulated since the previous read. No movement therefore returns
zero and cannot create residual acceleration. Positive `spinner(1)` moves right; positive
`spinner(2)` moves down. Use `reset spinner N` only to discard queued movement without
using it.

The controller selector may be an `int8` expression for `joypad`, `keypad`, and
`spinner`, for example `Port = 1`, `Spin = spinner(Port)`, or
`OtherSpin = spinner(3 - Port)`. At runtime selector `1` chooses port 1; every
other value chooses port 2. A dynamic spinner read remains atomic and consumable.

Controller and keypad state is refreshed by the NMI handler. Read the latest stable
decoded value with an expression:

```basic
Pad1 = joypad(1)
Pad2 = joypad(2)
Key1 = keypad(1)
Key2 = keypad(2)
VdpByte = vdp.status
FrameCount = frame
```

`keypad(N)` returns `0` through `9` for the digit keys, `10` for `*`, `11` for
`#`, and `255` (`$FF`) when no key is pressed. Therefore test
`keypad(N) <> 255` for any keypad press; `keypad(N) <> 0` is incorrect because
it rejects the physical `0` key and treats the idle value as a press.

These expressions may be assigned to variables, array elements, record fields, or
overlay-qualified fields. The `read` statement is reserved for `DATA` cursor reads
and explicit transfers such as `read vram`.

### Joypad conditions

```basic
if button 1 on Pad1 goto Label
if button 2 on Pad1 then ...
if left  on Pad1 goto Label
if right on Pad1 goto Label
if up    on Pad1 goto Label
if down  on Pad1 goto Label
```

### Wait helpers

```basic
pause until press
pause until press on joypad 1
pause until press and release
sleep after 5 seconds
sleep after 5 seconds on joypad 1
pause until press and release sleep after 5 seconds
pause until press and release on joypad 1 sleep after 5 seconds
wait fire
wait no fire
wait fire on joypad 2
wait no fire on joypad 2
wait
wait 1 frame
wait 5 frames
wait 180 frames or press
wait 180 frames or press on joypad 1
wait key1
wait key7 on keypad 2
wait key release on keypad 2
halt
```

`pause until press` waits until all action buttons are released, then waits for a new
action-button press. Both side buttons of a standard controller are accepted; all four
Super Action Controller buttons are accepted. Without `on joypad N`, either controller
can resume. When VDP NMI is explicitly disabled, the plain pause form polls the BIOS
controller bytes directly instead of relying on the NMI-updated Amy controller shadows.
Use it for menu pauses and "press to continue" screens. `pause until press and release`
adds a final release wait, preventing the accepted button from becoming an immediate
gameplay action. `wait fire` and `wait no fire` are lower-level action waits;
unqualified forms watch both controllers, while `on joypad N` limits them to one port.
`sleep after N seconds` is a nonblocking menu inactivity service. Call it once per
frame: it returns immediately while the screen is awake. Directions, keypad keys,
and action buttons reset its timer. After the timeout it blanks the screen, waits
for any selected control, restores the display, consumes that control's release,
resets its timer, and returns without selecting a menu item. It reserves two bytes
of runtime RAM. Combine the timeout with `pause until press and release` when a
blocking confirmation screen must require a second, fresh press after waking:

`N` may be a numeric literal or named numeric constant from 1 to 1092. The timeout is
folded at compile time, so a named constant has no ROM or runtime cost.

```basic
pause until press and release sleep after 10 seconds
```

`N` must be a literal from 1 to 1092. Amy precomputes `N*60` and `N*50` and
selects the count at runtime from the official BIOS `AMERICA` byte (`60` NTSC,
`50` PAL; unknown values fall back to NTSC). For the nonblocking service, the timeout
counts calls made with no selected input. The current screen and backdrop remain visible
until the timeout expires. On expiry, Amy sets VDP R7 to black and clears only VDP R1
display bit 6: NMI, controller scanning, sound, music, timers, and `on vblank` continue.
After blanking, the first fresh action immediately restores the tracked backdrop and the
original display-enable bit without overwriting current NMI or sprite-size bits.
For `sleep after`, any wake control restores the display, its release is consumed,
and execution returns so menu control resumes. In the combined pause
form, the wake action is consumed and a second fresh press and release is required
to complete the pause. An action pressed before blanking still completes the combined
pause normally after its release. Every
`backdrop COLOR` command updates that tracked R7 value. This form requires NMI enabled;
compilation fails when Amy can prove NMI is off at that point.
`wait` is the canonical one-frame wait. It uses the safe frame-delay runtime:
when NMI is enabled it waits through `NMI_FLAG`, and when NMI is disabled it
polls the VDP status register directly instead of hanging on `halt`.
`wait N frame(s)` is the same safe wait for explicit 16-bit frame counts;
constant `0` waits are ignored.
Native EOS programs use a separate polling backend through the stable EOS
`$FD23` VDP-status service. It keeps NMI disabled and accepts constant or
calculated 16-bit counts on DSK and DDP. This polled wait does not run an
`on vblank` hook or other NMI-owned background work.
`wait N frame(s) or press` waits up to a 16-bit frame count but exits early
when any action button is pressed. Without `on joypad N`, either controller can interrupt.
Native EOS also supports `wait fire`, `wait no fire`, and this timed action-button
wait. They poll frames through EOS `$FD23` and controller state through `$FD3E`;
they do not enable NMI. Native EOS also supports `choose menu`, `choose keypad`,
keypad waits, and their CRT-sleep forms through the same cooperative services.
Timeout blanking preserves the entry display state, restores the tracked backdrop,
and consumes the wake input before returning to the menu. Stock ADAM uses the
60 Hz timeout count because its video timing is NTSC.

### Coleco BIOS option screen

```basic
u8 Choice = 1

show coleco options
choose menu 1 to 8 into Choice cursor $3E at 3,6 step 2 gap 1 after 4
```

`show coleco options` calls the public OS7 `GAME_OPT` service to display the
fixed blue ColecoVision screen containing skill 1-4 for one or two players.
The BIOS operation clears all 16 KiB of VRAM and replaces the current screen,
font, table layout, and colors. Amy then restores display and NMI service so a
following `choose menu`, frame wait, sound update, or VBlank hook can operate.

The command only presents the historical screen; it does not read a controller
or select an option. Initialize the choice to `1`, then use the ordinary Amy
menu command as shown above. The stock entries begin at tile `(2,6)` with a
two-row step. This command is available only for OS7-compatible cartridge and
hybrid targets. Native EOS projects must draw their own menu.

### Choose (menu selection)

```basic
choose keypad 1 to 3 into Speed
choose keypad KeyReplay to KeyMenu into Choice sleep after 5 seconds
choose menu 1 to 4 into Choice cursor $3E at 6,9 step 2 sleep after 10 seconds
choose menu 1 to 4 into Choice cursor sprite 0 at 48,71 step 16
choose menu 1 to 3 into Choice cursor $3E at list MenuSpots sleep after 10 seconds
```

Waits for a keypad digit in the given range and stores it.

Computed bounds are also accepted. An optional `on keypad N` restricts input to one controller. `sleep after N seconds` uses the same CRT protection and consumes the selected key release. OS7 preserves its active NMI service and uses PAL/NTSC-aware timing. Native EOS instead polls `$FD23` cooperatively with NMI disabled and uses stock ADAM's 60 Hz timing:

```basic
const KeyReplay = 10  ' *
const KeyMenu = 11    ' #
u8 Choice = 0
choose keypad KeyReplay to KeyMenu into Choice sleep after 5 seconds
```

Computed bounds are also accepted:

```basic
choose keypad MinChoice() to MaxChoice() into Speed
```

`choose menu` handles a complete menu: it draws the cursor, wraps through the choices,
accepts FIRE or a keypad value in range, consumes the release, and returns the
selection in the target. `at X,Y` is the first cursor position and `step` is the
vertical distance between entries. The default erased tile is `$20` and the
default controller is 1; use `clear Tile` or `on joypad 2` to override them.
The optional `sleep after` timeout provides the same PAL/NTSC-aware CRT protection.
Use `gap Rows after Choice` when a later group starts farther down the screen.
The added distance applies in both directions. For example, `gap 1 after 4`
matches the blank row between BIOS options 4 and 5. With a sprite cursor, the
gap and step are pixel distances instead of tile rows.

For horizontal, irregular, or artistic menus, `at list DataName` reads one X,Y
byte pair per choice from ROM. LEFT and UP select the preceding entry; RIGHT and
DOWN select the following entry. Navigation wraps, while FIRE and in-range keypad
digits retain the ordinary menu behavior. The compiler verifies that the table
contains exactly two bytes per choice, including when the data is declared later
in the source. Because this is still `choose menu`, `clear`, `on joypad`, and
`sleep after` work without a hand-written input loop:

```basic
u8 Choice = 1

data MenuSpots bytes 4,21, 12,21, 21,21
choose menu 1 to 3 into Choice cursor $3E at list MenuSpots sleep after 10 seconds

' Sprite cursor positions use pixels rather than tiles.
data MenuSpotsPx bytes 32,168, 96,168, 168,168
choose menu 1 to 3 into Choice cursor sprite 0 at list MenuSpotsPx
```

The browser example **421** uses the tile-list form for an irregular four-item
menu whose choices are numbered `0` through `3`. It replaces a manual keypad
polling loop while also adding directional navigation, FIRE confirmation,
input-release handling, and CRT sleep behavior.

The sprite form moves an already configured sprite in pixel coordinates. Set its
pattern, color, active sprite count, and initial position before `choose menu`.
The menu changes only X/Y and uploads the sprite table when the selection moves;
it does not animate the sprite or allocate background animation state.

The choice destination may be a byte variable, array element, record field,
local-record field, or overlay-qualified byte field. The same rule applies to
`choose keypad`.

```basic
choose menu 1 to 4 into Choice cursor $3E at 6,9 step 2
on Choice goto GameOne, GameTwo, GameThree, GameFour
```

### Collision

```basic
if any collision goto Hit
if not any collision goto Safe

hitbox PlayerHitbox = 3,5 size 10,9
hitbox EnemyHitbox = 2,2 size 12,12
if sprite 0 hitbox PlayerHitbox collides with sprite I + 1 hitbox EnemyHitbox goto Hit
if box PlayerX,PlayerY size 16,16 collides with box BossX,BossY size 56,24 goto Hit

tile type solid = $20,$21,$22
tile type coin = $30
tile type hazard = $40,$41

if tile under PlayerX + 4,PlayerY + 15 is solid goto OnGround
if tiles under box PlayerX,PlayerY size 16,16 contain hazard goto Hurt
find tile coin under box PlayerX,PlayerY size 16,16 into HitTileX,HitTileY
if chars in box TileX - 1,TileY - 1 size 3,3 contain solid goto Blocked
if chars in box TileX - 1,TileY - 1 size 3,3 contain $20 goto Blocked

```

`if any collision` checks the VDP coincidence bit captured in `VDP_STATUS` by
the NMI handler. It therefore requires NMI to be enabled and a completed frame;
it is not a valid collision query inside a programmer-owned `nmi off` batch.
Use sprite hitboxes or logical box collision when collision checks must continue
while NMI is disabled.
`hitbox Name = X,Y size W,H` declares a local rectangle inside a sprite.  
`if sprite A hitbox HitA collides with sprite B hitbox HitB` is the preferred
gameplay collision form because each object can have its own logical hitbox.  
The older `if sprite A collides with sprite B box W,H` and
`box X,Y size W,H` forms still work as shortcuts when both sprites intentionally
share the same local box. All sprite collision forms operate on shadow sprite
state, not VDP-filtered visible sprites. Sprite indexes, offsets, and dimensions
accept byte-sized runtime expressions, including record and overlay-qualified fields.
`if box X1,Y1 size W1,H1 collides with box X2,Y2 size W2,H2` tests two logical pixel-space rectangles directly from Amy values. It performs a short-circuited AABB test without reading VRAM or consuming a sprite slot, making it appropriate for tile-rendered bosses, doors, platforms, and other logical objects.

#### Box-list collision in world coordinates

```amy
u16 PlayerX = 396, PlayerY = 125
u16 DomeX[2]
u8 DomeY[2]
u8 Blocked = 0
DomeX[0] = 400
DomeY[0] = 128
DomeX[1] = 704
DomeY[1] = 144
if box PlayerX + 3,PlayerY + 9 size 10,7 overlaps boxes DomeX,DomeY size 16,16 count 2 then Blocked = 1
loop forever
```

Each index in the two coordinate arrays supplies the upper-left corner of
one box. Use named `u8` or `u16` arrays. Coordinates and sizes are unsigned
world pixels, and all boxes in the list use the same width and height.
Collision needs a shared pixel area. Boxes that only touch at an edge or
have a zero dimension do not overlap. Checks near 65535 keep their world
coordinates when a box extends past that boundary.

The condition checks up to 255 pairs and stops on the first hit. A constant
count beyond the shorter array is a compile error. A runtime count is
capped at the shorter array and 255. A count of zero always misses.
Use the same coordinates regardless of the camera position. The test
reads the coordinate arrays in CPU memory.

#### Tile collision

Tile gameplay collision uses pixel coordinates, not name-table coordinates:
- `get char at TileX,TileY` reads the visible name table at tile coordinates
  `0..31,0..23` into any byte destination, including indexed arrays, local
  arrays, and overlay-qualified fields. A byte function may return the read
  tile directly with `return get char at TileX,TileY`.
- `tile under PixelX,PixelY` converts visible pixel coordinates to tile
  coordinates with `>> 3`, reads the tile there, and tests it against a
  declared `tile type`.
- `tiles under box PixelX,PixelY size W,H contain Type` tests every visible
  tile touched by the pixel-space box and branches on the first match.
- `find tile Type under box PixelX,PixelY size W,H into TileX,TileY` searches
  the touched tiles and stores the first matching tile coordinates, or
  `255,255` when no match is found. Both outputs accept byte variables, indexed
  elements, record fields, local-record fields, and overlay-qualified byte fields.
- `chars in box TileX,TileY size W,H contain TypeOrValue` scans directly in
  name-table tile coordinates. Constant rectangles up to 32 cells are fetched once
  with `GET_BKGRND` and scanned in RAM; larger or dynamic rectangles use tile reads.

`tile type` is compile-time only. It creates named property groups for existing
tile values and may reuse earlier groups:

```basic
tile type solid = $20,$21,$22
tile type lava = $30,$31
tile type hazard = lava,$32
```

Frame buffers can be edited in RAM before writing them back to VRAM:

```basic
Area = get frame size 5,5 at TileX,TileY
replace solid with EmptyTile in Area frame size 5,5 into Replaced
put Area frame size 5,5 at TileX,TileY
```

Frame writes accept byte arrays from global, local, record, and overlay-qualified storage.
Explicit row writes (`put Source count N at X,Y`) accept the same qualified byte arrays.
For a fixed-length byte array, `put Buffer at X,Y` and `put Buffer centered at Y`
infer the count, including for local, record, and overlay-qualified arrays.
The buffer edited by `replace ... in Buffer frame ...` accepts the same qualified
byte-array forms.
`fill array Buffer with Value` also accepts global, local, record, and
overlay-qualified byte arrays.
The source and destination of `fill array ... repeating ...`, and the target of
`reverse array`, accept the same qualified byte-array forms.
`shift array Buffer up|down Count` accepts global, local, record, and
overlay-qualified primitive arrays while preserving their element stride.

The left side of `replace` may be a single tile value or a declared `tile type`.
This is useful for explosions, destructible terrain, and temporary map edits:
read one rectangle, rewrite the buffer in RAM, then put the frame back once.
The optional `into Count` stores how many bytes were changed, useful for scoring
collected tiles, detecting whether anything changed, or triggering effects only
when replacements happened. `Count` may be any byte destination, including an
indexed field or an overlay-qualified field.

---

## Sound and Music

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `beep`, `beep hz 440`, `beep hz 880 for 20 frames` | one statement, no table; the program waits for the length of the beep |
> | Game | `set sound table Sounds`, `play sound N`, `play song Tune`, Tiny Sound scores, `play pcm`, `say` | the OS7 sound engine runs every frame and plays music and effects while the game goes on |
> | Machine | `psg tone Channel, Period`, `psg volume Channel, Attenuation`, `psg noise Mode, Rate`, `sound runtime off`, `set sound table T areas N`, `timed asm quantum` | writes the sound chip directly; nothing runs per frame |
>
> `beep` and the OS7 sound engine do not mix: the engine silences every channel it is not playing. A program with a sound table uses `play sound` for its effects.


```basic
set sound table SoundTable
play sound 1
play sounds 5, 6, 7
play song SongTable
play song SongTable once
stop song
mute all
sound runtime on
sound runtime off
enable spinner
disable spinner
```

DSOUND (4-bit PCM via the ColecoVision SN76489 PSG):

```basic
play dsound SoundData
play dsound SoundData step 2
play tripcm SpeechData
```

`play tripcm` plays blocking three-channel digital audio and restores the
previous display/NMI state when it returns.

See [ColecoVision frame, VRAM, and PSG timing](colecovision-frame-and-audio-timing.md)
for OS7 channel ownership and measured DSound playback rates.

### A first sound: `beep`

```basic
beep                          ' a short note: 880 Hz for 6 frames
beep hz 440                   ' the note A, same length
beep hz 660 for 30 frames     ' half a second (60 frames are one second on NTSC)
beep Pitch for 2 frames       ' a tone period from a variable: 1 is the highest, 1023 the lowest
if joypad(1).fire.pressed then beep
```

`beep` needs no sound table, no data and no inline ASM. `hz` takes a constant from 110 to 20000
and is converted when the program is compiled (period = 111861 / frequency). The pitch may instead
be a tone period, constant or variable; the length may be a variable too.

What it does, exactly: `psg tone 0, Period`, `psg volume 0, 2`, `wait N frames`,
`psg volume 0, 15`. It uses the first tone channel, **waits for its own length** (the game pauses
for those frames, as in a BASIC listing), then silences the channel. It links no runtime routine
of its own and does not bring in the OS7 sound engine.

`beep` and the OS7 sound engine cannot share a program. The engine silences every channel it is
not playing, 60 times a second; a tone written to the chip directly lasts two frames (measured in
`tools/test-beep-statement.mjs`). So when the source also has `set sound table`, `play sound` or
`play song`, `beep` is a compile error that names both lines (hint B134). Use `play sound N` for
effects next to music.

`play sound N` in a program with no `set sound table` compiles to a silent ROM; the compiler says
so (hint B201).

`beep` is not a reserved word: a program that already has a sub, a label or a variable called
`beep` keeps its own meaning.

### Direct sound chip control: `psg`

*Machine rung.* Three statements write the SN76489 directly, with no engine and nothing per frame.

```basic
psg tone 0, 254          ' channel 0..2, 10-bit period: frequency = 111861 / period
psg volume 0, 2          ' channel 0..3 (3 is noise), attenuation: 0 loudest, 15 silent
psg noise 1, 2           ' mode: 0 periodic, anything else white; rate 0..3
psg volume 3, 4
```

| Statement | Effect |
|---|---|
| `psg tone Channel, Period` | Tone period 1 to 1023 on channel 0, 1 or 2. A lower period is a higher note |
| `psg volume Channel, Attenuation` | 0 is loudest, 15 is silent. Unlike `ay volume`, a higher number is quieter |
| `psg noise Mode, Rate` | Mode 0 is periodic noise (a buzz, used for bass), non-zero is white noise. Rate 0 to 2 are fixed, 3 takes its pitch from tone channel 2 |

Arguments are byte expressions (the period is 16-bit), so they may be variables. A tone keeps
sounding until you change its volume. Each statement is a call to a small runtime routine
(`psg tone 0, 300`: 8 bytes at the call, 27 one-time, 266 cycles). In a program that uses the OS7
sound engine, switch it off first with `sound runtime off`, or it will silence your channels.

### Sound tables as data blocks

A sound table does not need `asm { }`. It is a `data ... words` block with one line per sound:
the address of the sound's bytes (`@Name`) and the OS7 sound area it plays in.

```basic
set sound table GameSounds
play sound 1

data GameSounds words
  @Ping, $702B
  @Bass, $7035
end data

data Ping bytes $40,$FE,$00,$20,$50
data Bass bytes $80,$56,$23,$10,$90
```

This builds the same bytes as the older form (`asm { GameSounds: dw Ping,$702B ... db ... }`):
converting a shipped example from one to the other leaves its ROM identical
(`tools/test-sound-table-data-blocks.mjs`). `play song`, `decompress`, `put ... frame` and the
other statements that take a ROM address accept data blocks in the same way.
`node tools/asm-data-to-amy.mjs file.alexis` converts a data-only `asm { }` block.

### Tiny Sound text scores

Use the score encoder based on UNDERFOOT's music tool to turn a text
arrangement into an Amy sound table and song schedule. It uses the
existing OS7 Tiny Sound runtime and needs Python 3.

```text
table StageMusic
inst soft atn=5 step=1 vals=3 per=2 first=2
tiny First ch=1 tempo=4 bar=4
  @soft C4:2 -:2 |
echo Second ch=2 of=First delay=1
song StageTune barframes=16
  row 1b First Second
  stop
```

```powershell
python tools/audio/tinymusic.py score.txt -o music.alexis --report score-report.txt
Get-Content main.alexis,music.alexis | Set-Content combined.alexis -Encoding utf8
node tools/amyc.mjs combined.alexis --output combined.rom
```

Put the playback commands in `main.alexis`. The generated source
defines the table, the schedule and `SndAreas` for your arrangement.

```basic
set sound table StageMusic areas SndAreas
screen on
play song StageTune
wait 24 frames
```

A Tiny pattern uses channel 1 or 2. `tempo` is frames per step. A note
such as `C4:2` lasts two steps. `-` is a rest, `.` holds the
previous note, and `|` checks the bar length. `@instrument` selects an
envelope. The tool also accepts two-note arpeggios, vibrato, delayed
vibrato, portamento, falls and frame chords. Run `python tools/audio/tinymusic.py --help`
for the command options. The encoder source lists the full score syntax.
[Tiny Sound text score encoder](../tools/audio/tinymusic.py)

Use `pitch` for muted tone 3 and `noise` for periodic bass and drums.
A row can use up to four distinct lanes and must contain a whole number
of repeats of each selected pattern. Use `mark` before a row to set
the restart point of a `loop` schedule. End a finite schedule with
`stop`. An optional `effects` section uses the existing
`os7music.py` effect syntax. The encoder reserves higher-priority OS7
areas for effects and rejects tables beyond 61 sound entries.

`--model model.json` emits the predicted frame state and schedule
for testing, and `--report` records frames, areas and encoded byte
counts. The score's timing follows the console's video frame rate.

### Typed speech in Audio/Voice

Open **Audio/Voice → Typed speech**, enter a line, and choose a mood.
**Convert speech** generates and previews the converted game audio.
**Add speech to Amy** saves the audio in the project and inserts its playback
statement. Choose DSOUND, TriPCM, or VoxPCM under **Advanced conversion
options**. Conversion runs locally in the browser.

English mode uses a small game vocabulary and accepts bracketed phonemes
for other words, for example `[HH AX L OW1] PLAYER`. A vowel followed by
`1` is stressed. Romanized syllables let you make up speech, for example
`ka 'zuu-zuu`. Double a vowel to lengthen it. The apostrophe stresses the
next vowel, and `^7` after a vowel raises it by seven semitones.
Each clip can contain up to 160 characters and six seconds of speech.

Choose **Generate for EVE / Lundy** to turn the line into SP0256-AL2
allophones. **Insert voice routine** adds the generated data and a
subroutine that detects either module and calls `voice speak`. Call the
subroutine named in the status message from your game. The module supplies
its own voice. Mood, stress and pitch settings affect the PCM conversion.
To audition the generated program, choose EVE or Lundy under **Voice
module** in ROM Test & Debug.

### Sequenced sampled speech

```amy
voice bank Bellowese from "@project/bellowese_bank_8k.inc" lines "@project/bellowese_lines.inc"
say Line_V15 stage 2
WaitForVoice:
wait
if voice playing then goto WaitForVoice
```

`voice bank` declares one packed 4-bit sample bank per cartridge.
The bank include defines `VoiceTable` with four words per clip:
sample address, packed byte count, onset byte offset and vowel-end byte
offset. Use `table CustomLabel` after the file options to select another
table. Line labels can be in the bank or in a separate `lines` include.
Each line consists of clip-index, pitch and gap byte triples ending in
`$FF`. Pitch uses values 0–14 with optional glide flags in bits 6 and 7.
Gap uses the low six bits for frames and the high bits for stutter and join
flags. Attach these files to the project or pass `--project-dir` in the CLI.

`say` starts a line and returns immediately. The optional stage accepts
a byte expression. Stage 0 uses pitch and glides, 1 flattens pitch, 2 trims
onsets, 3 adds stutters and pauses, and 4 speeds up and trims the samples.
An omitted stage or a runtime value outside 0–4 uses stage 0. A new
`say` or `play pcm` replaces the active line. `stop pcm` cancels it.
`voice playing` stays true through gaps between syllables.

Speech advances during frame waits. It uses PSG tone 3 while sending
samples, and the other music channels continue running. Referenced clips
and their descriptors must fit in the fixed ROM window of a MegaCart.

### Non-blocking PCM during frame waits

```basic
asset Roar from "@project/roar.pcm4" codec raw
play pcm Roar
wait
if pcm playing then wait
stop pcm
```

`play pcm` starts or replaces a clip and returns immediately. The asset
contains two unsigned SN76489 attenuation nibbles per byte, high nibble
first. Zero is loudest and 15 is silent. For an inline data table or a
shorter clip, supply the packed byte count with `play pcm Roar count N`.
The compiler accepts this feature on standalone ColecoVision cartridges.
Start and stop PCM in the main program or a subroutine it calls.

The player, based on UNDERFOOT's PCM prototype, uses tone 3 and advances
during `wait` and `wait N frames` with NMI enabled. Game logic and
NMI-off waits pause the stream. The console reports a warning when PCM
is used with input, pause, or menu waits that may pause playback.
`wait 0` still returns immediately. `stop pcm` silences an active clip.

By default the pump runs inside every `wait`, which costs 140 to 180
cycles per wait even when no clip is playing, and nothing else can feed the
DAC. Two statements hand that decision to the programmer:

```basic
pcm manual              ' top level: wait keeps its plain form and stops pumping
...
wait
raw update sprites
pump pcm 24             ' 24 byte pairs (48 samples) now
```

`pcm manual` is a declaration. `pump pcm N` plays up to N byte pairs of the
current clip (N from 1 to 255, a constant or a byte expression): 894 cycles a
pair plus 324 cycles for the statement. It returns early at the end of the
clip or when a VBlank NMI is served, and does nothing when no clip is
playing. It has no `NO_NMI` test, so it also works inside the `on vblank`
routine and with NMI off; `NMI_FLAG` is cleared for the burst and merged
back, so a later `wait` is not confused. The programmer keeps the bursts
short enough for the frame: 96 pairs are longer than an NTSC frame. Pumping
"until the next frame" is what `wait` does without `pcm manual`. `pump pcm`
advances a `play pcm` clip; with sampled voice lines (`say`) it was not tested.

`play pcm` and `stop pcm` test `NO_NMI` and return without doing anything
when it is set. The only place a program reaches that state is the
`on vblank` routine and what it calls, and the compiler refuses the two
statements there (`PCM playback commands must run outside on vblank`).
Test: `tools/test-pump-pcm.mjs`.

OS7 music and effects can continue on tone 1, tone 2, and independent
noise. During playback, tone 3 output is reserved for PCM. Noise clocked
from tone 3 will follow the PCM carrier period. In Gearcoleco the
uninterrupted pump emits one sample every 447 cycles, about 8 kHz.
Game logic and VBlank work stretch the clip's wall-clock duration.

Coleco BIOS sound indexes are `1..61`. The BIOS reserves index `62` for its
special-effect state and index `63` for its free-area sentinel. The compiler
rejects out-of-range constants and skips out-of-range indexes evaluated at runtime.

`set sound table Name areas N` accepts a constant `N` from 1 to 8. Sound work
areas begin at `$702B` and advance by ten bytes through `$7071`; every numeric
area address in an inline ASM table must use one of those eight starts. `N`
counts table entries initialized by OS7, not necessarily contiguous area numbers.
Addresses at `$707B` or above are not sound areas and can overwrite Amy's NMI,
controller, and runtime state, so the compiler rejects them.

On OS7, `play song Name` starts the first row immediately and guards the
whole update from the frame handler. A vertical blank during setup is
acknowledged, and the next sound update sees all of the row's voices together.

`play song Name once` is the one-shot form for Tiny Sound songs. Each active
Tiny Sound channel stops when it reaches its `$FF` terminator instead of returning
to the beginning of its stream. A later ordinary `play song Name` restores looping.
Projects that never use `once` retain the original smaller Tiny Sound runtime byte
for byte; the stop-mode state and code are linked only when the source requests them.

---

## Timing

```basic
wait
wait 1 frame
wait 5 frames
wait 180 frames or press
halt
```

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `wait`, `wait 30 frames`, `wait fire` | waits for the next picture (60 a second on NTSC); cannot hang, even with the frame interrupt off |
> | Game | `timer Name every N ticks`, `if timer Name then ...`, `frame`, `wait N frames or press` | counts in the frame interrupt |
> | Machine | `halt` (1 byte, the bare instruction), `on vblank Sub` (your code in the frame interrupt), `on vblank Sub saving af, hl` (only the registers you list), `on nmi Sub raw` (your sub is the handler), `service vblank` / `service sound` (the frame services when you say) | `halt` never returns if the frame interrupt is off; with `on nmi ... raw` nothing is generated around your handler |
>
> Put `wait` first in every loop that draws: the compiler points at drawing loops with no wait (hint B205). It does not give that hint to a program that uses a machine-level form: see [Machine-Level Control](#machine-level-control).


---

## Data and ROM Assets

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | `data Name bytes 1,2,3`, `data Name chars "TEXT"`, `data Name sprite16` / `bitmap8` drawn with X and dots | stores it in the ROM; `Name[Index]` reads one byte |
> | Game | `data Name words @Other, $702B` (tables of addresses, sound tables), `asset Name from "file" codec zx0`, `picture` | resolves the addresses, decompresses on request |
> | Machine | `data ... in fixed`, `data ... align 256`, `include`, data inside `asm { }` | places it where you say |
>
> No data needs `asm { }`: a sound table is a `data ... words` block (see [Sound tables as data blocks](#sound-tables-as-data-blocks)).


### Inline data
Use `in fixed` between the table name and its format to keep a table in the
always-mapped ColecoVision window at `$8000–$BFFF`.

```amy
data TileFlags in fixed bytes $01,$00,$04
data TilePointers in fixed words @TileFlags
```

Read a fixed table with normal indexing, such as `TileFlags[Index]`. It remains
visible when program code or a vblank handler runs with a different bank selected.
In a hand-managed project that compiles the same source for several banks, declare
the shared table in the common source. The compiler emits it before the program's
inline `org` blocks and checks the fixed-window limit. Ordinary data declarations
keep their existing placement. ADAM and switchable-bank Amy modules reject
`in fixed`. A separately compiled module still needs a way to import the table's
address from the fixed output.


```basic
data TextLine1 bytes 1,2,3,4,5
data TextLine2 bytes = 1,2,3,4,5

data ShortText chars "READY{0}"

data MazeMap chars
  "################################"
  "#                              #"
  "#     ##############           #"
  "#                     {CoinTile}        #"
  "#                 {$16}{200}           #"
  "################################"
end data

data DemoCharset bytes
  $00,$00,$00,$00,$00,$00,$00,$00
  $18,$24,$42,$7E,$42,$42,$42,$00
end data

data SmileChar bitmap8
  "..XXXX.."
  ".X....X."
  "X.X..X.X"
  "X......X"
  "X.X..X.X"
  "X..XX..X"
  ".X....X."
  "..XXXX.."
end data

data HappyFace sprite16
  ".....XXXXXX....."
  "...XX......XX..."
  "..X..........X.."
  ".X...XX..XX...X."
  ".X...XX..XX...X."
  "X..............X"
  "X..X........X..X"
  "X...XXXXXXXX...X"
  "X..............X"
  "X.X..........X.X"
  "X..X........X..X"
  ".X..XXXXXXXX..X."
  "..XX........XX.."
  "...XXXXXXXXXX..."
  ".....XXXXXX....."
  "................"
end data
```

`data Name bytes ...` and `data Name bytes = ...` are equivalent. Do not use
`data Name bytes: ...`; `:` is reserved for labels.

Prefix a compile-time word value with `#` to emit exactly two bytes, low
byte first, inside a byte stream. For example,
`data FeatureData bytes 5,6,#$0123` emits `05 06 23 01`.
`#NamedConstant` works the same way, even if the constant fits in a byte.
Marked values must fit in -32768 to 65535. Byte indexing still uses byte
offsets; use `data ... words` for uniformly word-indexed tables. Bare wide
values still expand for compatibility; prefer the explicit marker.

Prefer the one-line form for short `bytes`, `words`, or `chars` tables. It needs
no `end data` and is also
understood by Amy Studio's graphics editors. Use `end data` when values span
multiple lines or use a visual layout such as `bitmap8` or `sprite16`.

Byte data supports repeated literals with `Value count N`, either inline or inside a block:

```basic
data BlankNameTable bytes $20 count 768

data BlankRows bytes
  $20 count 32
  $00 count 16
end data
```

Comma-delimited byte entries may be compile-time integer expressions. This is useful for
small related tables while keeping their base value in one named constant:

```basic
const TBase = 16
data TileKinds bytes = TBase + 8, TBase + 9
```

Use commas between expression entries. Whitespace-separated lists retain their historical
literal/constant-only interpretation.

`chars` converts each quoted text row to byte character/tile codes in ROM.

`data ... bytes` can also be used as a ROM lookup table:

```basic
data MinimumDiamonds bytes
  85,75,60,45,35
end data

DiamondsNeeded = MinimumDiamonds[Mountain]
```

`data ... bytes` always stores unsigned bytes. A negative literal is encoded modulo
256 (`-4` becomes 252), and reading it into `i16` still zero-extends to 252. Use a
separate sign convention, explicit conversion, or a word table when signed values are
required; Amy does not currently provide a signed-byte ROM table declaration.

The indexed form reads one byte from ROM. The table name must be a known
`data ... bytes` block, the index may be an 8- or 16-bit expression, and the
result is `u8`. Assigning it to `u16` or `i16` zero-extends the ROM byte, just
like assigning an element of a RAM `u8[]` array to a word variable.
Constant indexes are checked; calculated indexes deliberately have no runtime bounds check.
Use `{Name}`, `{$16}`, `{200}`, or `{byte:$16}` inside a row to insert a
single non-printable/custom tile byte. Use `{{` or `}}` for literal braces.
This is useful with `put MazeMap frame size W,H at X,Y` for visible tile maps.
`bitmap8` converts each 8-pixel row to one byte (ROM order).  
`sprite16` converts 16-row groups to 32 sprite bytes: 16 left-column bytes then 16 right-column bytes.
Each visual row may be written either as `"...."` or `bitmap "...."`. The `bitmap` keyword is optional.
Graphics Editors preserve inline `bitmap8` and `sprite16` blocks when saving edited graphics; plain `bytes` blocks are saved as hex byte rows.

### Word tables (indexable ROM address tables)

`data Name words` builds a ROM table of 16-bit entries — typically addresses of
other blocks via `@Label` — and `Name[Index]` picks one at runtime. This is the
Amy equivalent of C's `const byte* levels[]`.

```basic
data Level1 bytes $01,$02,$03
data Level2 bytes $04,$05

data Levels words
  @Level1, @Level2, @Level2 + 1
end data

data Extras words = @Level2, $8000   ' inline form; raw word values allowed

decompress mdkrle Levels[LevelNum] to vram.name
put Frames[Type] frame size 4,4 at X,Y
```

Rules:
- the instruction sequences shown here are representative codegen details, not stable language contracts
- entries are `@Label` (a data block, asset, or label), `@Label + constant`,
  `@Label - constant`, `$xxxx`, or a decimal word; label offsets are calculated
  by the assembler and do not add runtime code
- a **constant index folds to the entry label directly** (`Levels[1]` → `ld hl,Level2_label`, no table walk)
- a variable index reads the `dw` entry at runtime with the minimal sequence
  (`add a,a` / `add hl,de` / fetch low+high / `ex de,hl`) — no runtime helper
- word tables may contain more than 256 entries when addressed directly, by a
  constant, from ASM, or with a `u16` index; a `u8` index naturally reaches only
  entries 0..255; tables above 128 entries preserve the high carry from the
  doubled byte offset, while smaller tables retain the minimal sequence;
  out-of-range constant
  indexes and non-`@` bare identifiers are compile errors, including assignments
  such as `P = Levels[9]`; variable indexes deliberately have no runtime bounds check
- consumers taking a ROM source address accept `Table[Index]`: `decompress`,
  `put ... frame`, and everything routed through the shared source-address path

### Pointer reads: `P = Table[Index]` + `peek(P)`

A word-table entry can also be stored into a `u16` variable and walked byte by
byte — the Amy equivalent of C's `code = *p++` decoder loop:

```basic
u16 P = 0
u8 Code = 0

P = Levels[LevelNum]     ' dereferenced ROM address into a u16 "pointer"
Code = peek(P)           ' ld hl,(P) / ld a,(hl)
P += 1
```

`peek(Addr)` is a `u8` expression reading one byte from the address held in any
`u16` expression (`peek(P + 1)` works). It composes in larger expressions and
conditions (`if peek(P) == $FF then`). No runtime helper is emitted, and there
is no bounds checking — it is the deliberate low-level escape hatch for ROM
decoders and memory-mapped reads.

`poke(Addr, Value)` is the matching byte-write statement. `Addr` may be any
`u16` expression and `Value` any byte expression. It emits a direct Z80 memory
write with no runtime helper or bounds check:

```basic
poke(P + 1, Code)
```

### Asset (compressed ROM)

```basic
asset WarriorPattern from "assets/warrior/pattern.zx0" codec zx0
asset BgColor from "assets/bg/color.pletter" codec pletter
```

### Include ASM/data files

```basic
include "@project/chateau_sounds.inc"
include "assets/sounds.inc"
```

`include` copies an external ASM/data file into the generated assembly at that
point. It is useful for hand-authored ColecoVision sound tables, lookup tables,
or other low-level data that is already written in assembler syntax.

Use `asset` when the file should be managed by Amy Studio as a named ROM asset
or previewable picture/sound file. Use `include` when the file itself already
contains labels and `.db`/`.dw`/`include`-style assembler content. The included
file is not parsed as Amy source and does not declare Amy variables.

### DATA cursor reads

```basic
restore Lookup
read Value
read X, Y, Tile, Flags
```

`restore` resets the internal DATA cursor to a named block.  
`read` consumes the next item(s) and advances the cursor.  
Multiple comma-separated targets on one `read` line are supported.

---

## Machine-Level Control

Everything in this section is opt-in. A program that uses none of these forms
compiles to the same bytes as before, and a beginner never needs them: `screen
on`, `wait`, `joypad()` and `play sound` keep doing all the work.

These forms are for a programmer who decides personally when the VDP
interrupt runs, which registers are saved, when the controllers are read and
when the music advances. The rule is the same in each: **you say what you take
over, the compiler stops emitting it, and it tells you at compile time what
you now owe.** That statement is printed as a `NOTE` line by the command-line
compiler, is appended under "Notes" to the transpiler log, and is recorded
with severity `note` in the JSON build report. Each note has a stable code,
M201 to M206, and is silenced like any other coded message (`' quiet M202` on
the line, `quiet M202`, `notes off`, `--quiet`, `--no-notes`); see
[Compiler messages](amy-diagnostics.md). Combinations that cannot work are
compile errors with codes M301 to M306.

The beginner hints about frame timing (B205, a drawing loop with no `wait`;
B202, a screen that is never switched on) are not given to a program that
uses one of these forms.

All cycle figures below were measured with the Gearcoleco core, real OS7, NTSC,
`balanced` profile, on the fixtures in `tools/test-*.mjs` named in each part.
They include the emulator's one extra cycle per opcode fetch. PAL and real
hardware were not measured.

### Owning the NMI

```basic
on nmi OnVbl raw

sub OnVbl:
  asm {
    push af
    in a,(VDP_CTRL_PORT)    ; acknowledge, or no further NMI arrives
    pop af
  }
end sub
```

The cartridge NMI vector jumps straight to the sub. No `Nmi:` routine is
generated: no register saving, no status read, no service.

What the compiler still does: the cartridge header and vector, start-up (see
below), `screen on` / `nmi on` / `nmi off` (they only change VDP register 1),
and the sub's own `ret`. Amy NMI routines end with `ret`, not `retn`.

What you now do, in the handler:

1. Save and restore every register it changes. Compiled Amy statements use
   AF, BC, DE and HL; the service statements use more (see above).
2. Read the VDP status once (`poll vdp status` or `in a,(VDP_CTRL_PORT)`).
   Without the read the VDP never raises the interrupt again.
3. Run whatever the program still needs: `service vblank`, `service sound`,
   `poll controllers`.

What is thereby off, and what the compiler does about it:

| Feature in the program | Without the generated handler | Compiler |
|---|---|---|
| `joypad()`, `keypad()` | never refreshed | error unless the program contains `poll controllers` or `service vblank` |
| `.pressed` / `.released` | never latched | latched by the poll; `wait` is no longer required for them |
| `wait fire`, `wait key`, `pause until press`, `choose menu`, `choose keypad`, `sleep after`, `wait N frames or press` | would wait for ever | error unless the handler itself (or a sub it calls) polls |
| `play sound`, `play song`, `set sound table` | silent | error unless the program contains `service sound` or `service vblank` |
| timers, `frame`, Tiny Sound, sprite flicker, 120 colours, voice queue | frozen | error unless the program contains `service vblank` |
| `wait`, `wait N frames` | `NMI_FLAG` never set, so the wait would time out and poll the VDP against your handler | error unless the source stores into `NMI_FLAG` (`ld (NMI_FLAG),a` after the status read); `halt` needs nothing and resumes when the handler returns |
| `vdp.status`, `if any collision` | read the `VDP_STATUS` cell, which only your handler can fill | note |
| `print`, `put`, `fill`, `cls`, register statements, `vdp register` | guarded with the `$701F` marker in other programs; your handler is the only possible reader | if nothing in the source reads the marker (`$701F`, `VDP_GUARD_PENDING`, no `include asm`), they are compiled in their plain OS7 form and no guard is linked; the note says so. If the source does read it, they stay guarded |
| `put char`, `vpoke`, `vpeek`, `update sprites` | they always set the marker; a status read in your handler can split their VRAM address | note; do them right after the frame starts, or honour the marker (below) |
| spinner | needs `ei` before the handler returns | note |
| `play pcm`, `say` | driven by the generated handler together with `wait` | error |
| `on vblank`, scenes | called from the generated handler | error |

Honouring the marker in your own handler: when `$701F` holds `$A5`, a
statement of the main program is between two control-port bytes. Do not touch
the VDP: store 1 in `VDP_GUARD_PENDING` and return. The statement reads the
status itself when it has finished (and stores it in `NMI_FLAG` and
`VDP_STATUS`); your handler's own work for that frame is skipped.
`VDP_GUARD_PENDING` is defined only in a program that has at least one guarded
statement.

```asm
    push af
    ld a,($701F)
    cp $A5
    jr nz,MineRead
    ld a,1
    ld (VDP_GUARD_PENDING),a
    pop af
    ret
MineRead:
    in a,(VDP_CTRL_PORT)
    ; ... your frame work ...
    pop af
```

The handler must be a parameterless `sub` in the fixed part of the cartridge,
without local variables (their set-up code would run before your register
saving). Only one handler can own the vector.

Edges and `wait`: with an owned handler the poll latches `.pressed` and
`.released`, and `wait` does not.

Start-up code for the `NO_NMI`, `VDP_STATUS` and `NMI_FLAG` cells is left out
when nothing in the program uses them.

| Same work: acknowledge and count one byte | Cycles per frame | ROM bytes |
|---|---:|---:|
| `on vblank` hook through the generated wrapper | 478 | 264 |
| `on nmi ... raw` | 79 | 188 |

An owned handler that saves six register pairs and calls `service vblank`
(sound, one timer, one pad) measured 2,023 cycles per frame.

A program that never turns the interrupt on can declare a one-instruction
handler (`sub Unused:` / `end sub`) to drop the generated one from the ROM.

Test: `tools/test-raw-nmi-handler.mjs`. Example: `pro-own-nmi`.

### `on vblank` with a register list

```basic
on vblank Raster                    ' default: full save, re-entry guard (unchanged)
on vblank Raster saving af, hl      ' the handler saves only what is listed
```

Names: `af`, `bc`, `de`, `hl`, `ix`, `iy`, and `alt` for the alternate set
(AF', BC', DE', HL'). `af` is always saved, listed or not, because the handler
reads the VDP status through A.

Contract of the `saving` form:

- Around the hook the handler saves the listed registers **plus those its own
  services need**, and nothing else. Controllers need BC, DE, HL (and IX, AF'
  with the general decoder); sound and music need BC, DE, HL, IX, IY; timers
  DE, HL; the frame counter HL. The exact set is written as a comment above
  `Nmi:` in the listing.
- The hook, and everything it calls, must change no other register. The
  compiler does not check this: compiled Amy statements use AF, BC, DE and HL
  freely, so a short list suits a hook written in `asm { }` or one whose
  listing you have read.
- No re-entry guard: the hook must return before the next VBlank.
- Without `alt` the hook runs in the normal register set. With `alt` it is
  entered with the sets exchanged, like the default hook.
- If the program has no other frame service, the handler does not test
  `NO_NMI` at all. With services, `NO_NMI` still suspends the whole handler
  (that protects `play song` and the voice queue).
- The `$701F` VDP marker is still honoured when the program uses a statement
  that sets it. A VBlank that arrives while the marker is set is acknowledged
  when the statement ends, and the hook does not run for that frame (with a
  hook the handler may write to the VDP, and the release point of a guarded
  write lies between its address bytes and its data).

| Hook-only program | Cycles from `Nmi` to the hook | Handler cycles per frame | ROM bytes |
|---|---:|---:|---:|
| `on vblank Raster` | 251 | 445 | 275 |
| `on vblank Raster saving af, hl` | 54 | 121 | 226 |
| `... saving af, bc, de, hl, ix, iy, alt` | 170 | 345 | 250 |

With sound and one pad in the same program: 2,633 cycles per frame by
default, 2,453 with `saving af, hl`.

The default form still enters the hook after `exx`, with the alternate set
selected. That is harmless (both sets are saved and restored) and it is what
every existing ROM does, so the code was kept and the NMI contract note, which
said otherwise, was corrected.

Test: `tools/test-vblank-hook-saving.mjs`. Example: `pro-lean-vblank-hook`.

### Controllers on demand

```basic
controllers manual      ' top level: the frame handler stops reading the controllers
poll controllers        ' statement: read and decode them now
```

`poll controllers` runs the same OS7 poll and Amy decode as the frame handler
and refreshes `joypad(N)` and `keypad(N)`. It works with the interrupt off, in
a main loop, in an `on vblank` hook and in an owned handler.

`controllers manual` removes the controller work from the generated handler.
`controllers automatic` is the default and may be written for clarity.

| Program (one pad direction read every frame) | Handler cycles per frame | ROM bytes |
|---|---:|---:|
| default | 466 | 345 |
| `controllers manual` + `poll controllers` in the loop | 60 (+ 378 for the poll, when you run it) | 320 |

`poll controllers` costs 378 cycles when the program reads one controller
segment (directions and left button of one pad), and 1,015 cycles with the
general decoder (both pads, keypads, `fire`). It changes AF, BC, DE, HL, and
with the general decoder also IX and AF'. Inside a `sub` that has local
variables the call site saves IX and IY itself.

Edges: with the generated handler and automatic controllers, `.pressed` and
`.released` are latched by `wait`, as before. With `controllers manual` (or an
owned NMI handler) they are latched by the poll, so they describe the change
between two polls, and a program may use them without `wait`.

What the compiler says and refuses:

- `controllers manual` with controller reads and no `poll controllers`
  anywhere: error.
- `controllers manual` with `wait fire`, `wait key`, `pause until press`,
  `choose menu`, `choose keypad`, `sleep after` or `wait N frames or press`:
  error, unless an `on vblank` hook polls. Those statements wait inside one
  statement and nothing else could refresh the controllers.
- A program that reads `joypad()` or `keypad()` and contains no statement that
  can turn the interrupt on (`screen on`, `nmi on`), and no poll: warning with
  the line. Before, this compiled silently and the read never changed.
- `poll controllers` in a routine where an earlier statement turned the
  interrupt on: note, because the handler may poll in the middle of yours.

Not detected: a loop that keeps the interrupt off after it had been on.
The compiler cannot tell that from the common pattern where a called `sub`
turns the interrupt on for one frame. `joypad()` there still returns what the
last handler run or the last poll stored.

Test: `tools/test-controllers-manual-poll.mjs`. Example: `pro-manual-controllers`.

### Frame services on demand

```basic
service vblank    ' everything the generated handler would run this frame
service sound     ' only the music and sound update
```

For a program that keeps the interrupt off through a long timed section, or
that owns the NMI handler, and wants the standard services at a moment it
chooses.

`service vblank` runs, in the handler's order and only for what the program
uses: the 120-colour effect, the controller poll (unless `controllers
manual`), the frame counter, named timers, the voice queue, then the music
scheduler and the OS7 sound update. `service sound` runs the last two. Each
call is one tick: call it once per frame to keep tempo, timers and `frame`
true to time.

It does not read the VDP status, does not call an `on vblank` hook and saves
no register. `service vblank` changes AF, BC, DE, HL and, when sound or the
general controller decoder is present, IX and IY (and AF' for the decoder);
`service sound` changes AF, BC, DE, HL, IX, IY. In a `sub` with local variables
the call site saves IX and IY. In an owned handler you save them.

Measured: `service vblank` 2,355 cycles (one pad segment, frame counter, one
timer, one playing tone); `service sound` 1,846 cycles with one tone playing.
With the interrupt never turned on, a loop of `wait` + `service vblank` played
the tone, advanced a 10-tick timer 10 times in 106 loops and saw the joystick;
the same loop without it was silent with a frozen timer.

The routines are separate from the generated handler: a program that has both
carries the service code twice. A program with an owned handler carries it
once.

Do not call them while the generated handler can run: it would run the same
OS7 service in the middle of yours. The compiler notes a call in a routine
where an earlier statement turned the interrupt on. Inside an owned handler,
both routines return at once while the main program is publishing a song row
or a voice command (the `NO_NMI` cell), exactly as the generated handler does.

Test: `tools/test-service-vblank.mjs`. Example: `pro-service-on-demand`.

### Start-up steps

```basic
startup minimal                 ' skip all four steps
startup skip sound, video       ' or name the steps: interrupts, sound, video, ram
```

Before the first statement Amy normally emits, in this order:

| Step | Code | Bytes | Cycles | Emitted when |
|---|---|---:|---:|---|
| `interrupts` | `im 1` / `ei` | 3 | 15 | the program has a frame handler |
| `sound` | `call TURN_OFF_SOUND` | 3 | 248 | always |
| `video` | `call MODE_1` | 3 | 4,308 | always |
| `ram` | clear every program variable (`ldir`) | 13 | about 21,100 | the program has variables |

Then, not skippable because they belong to services the program asked for:
clearing Amy's own runtime cells (the sprite count and the 32-entry sprite
shadow table included: `update sprites` must never upload power-on RAM), the
dummy sound table, the random seed, declared initial values, and holding the
frame handler off (`NO_NMI`) until that is done.

On the test fixture the default sequence is 49 bytes and 25,939 cycles before
the first user instruction; with `startup minimal`, 27 bytes and 259 cycles.

What each skipped step leaves to you (the compiler prints the same list):

- `interrupts`: nothing, unless you use the maskable interrupt yourself. With
  the spinner it is refused.
- `sound`: OS7 enters a cartridge **without a title screen** 11 instructions
  after reset and has not touched the sound chip. Silence it before the first
  frame (`mute all` when a sound table is set, or four attenuation bytes). With
  a `cartridge "..."` title, OS7 has already called `TURN_OFF_SOUND`.
- `video`: `MODE_1` sets the eight VDP registers, their copies at
  `$73C3`/`$73C4`, and the five OS7 table pointers at `$73F2`-`$73FB`. Without
  a title screen, skipping it leaves the registers at zero and the copies and
  pointers holding whatever was in RAM. `text screen`, `tile screen` and `load
  default ascii` load through those pointers and are therefore **refused**
  with `startup skip video` in a cartridge without a title (measured: blank
  screen, scrambled registers). `mode 2 screen`, `bitmap screen` and `graphics
  mode 1 text` set their own registers and work; statements that use the
  pointers afterwards (`define chars`, `put ... frame`, ...) are yours to
  check. With a title screen OS7 leaves registers `00 80 06 80 00 36 07 00`
  (display and interrupt off), matching copies and valid pointers, and `text
  screen` works with every step skipped.
- `ram`: variables are not cleared. A declared non-zero initial value
  (`u8 Lives = 3`) is still applied. `u8 Score = 0` and `u8 Score` both meant
  "cleared at start-up" and now both mean "undefined": assign before reading.

These declarations must appear at top level before the first statement.

Test: `tools/test-startup-skip.mjs`. Example: `pro-startup-minimal`.

### VDP register write and direct status read

```basic
vdp register 7 = $F4            ' through OS7 WRITE_REGISTER
vdp register 1 = Mode           ' any byte expression
vdp register 7 = Colour direct  ' two port writes, no BIOS call
raw vdp register 7 = Colour     ' the same form, spelled as a raw statement
poll vdp status into Flags      ' read the status port now
poll vdp status                 ' read and discard (acknowledge)
```

The register number is a constant 0 to 7. The value is a byte expression.

| Form | Code | Bytes | Cycles |
|---|---|---:|---:|
| `call asm WRITE_REGISTER with b = 7, c = $F4` (the old bridge) | register shuffle + `call` | 13 | 191 |
| `vdp register 7 = $F4`, interrupt known off | `ld bc,$07F4` / `call WRITE_REGISTER` | 6 | 145 |
| `vdp register 7 = $F4`, interrupt possibly on | `ld bc,$07F4` / `call AMY_VDP_WRITE_REG` (guarded, 16 bytes once) | 6 | 156 |
| `vdp register 1 = $E2`, interrupt possibly on | tests the interrupt bit of the stored copy, then the guarded or the OS7 write | 22 (25 with a variable) | not timed alone |
| `vdp register 7 = $F4 direct` | `ld a,$F4` / `out` / `ld a,$87` / `out` | 8 | 40 |
| `vdp register 7 = V direct` | `ld a,(V)` / `out` / `ld a,$87` / `out` | 9 | 46 |
| `poll vdp status into Flags` | `in a,(VDP_CTRL_PORT)` / `ld (S),a` | 5 | 26 |
| `poll vdp status` | `in a,(VDP_CTRL_PORT)` | 2 | 12 |

Copies kept coherent:

- Registers 0 and 1: OS7 keeps copies at `$73C3` and `$73C4`, and `display`,
  `nmi`, `screen` and `sprites` statements start from the `$73C4` copy. Where
  the interrupt is known off the default form lets `WRITE_REGISTER` update
  them; where it goes through the guarded writer, and in the `direct` form, the
  statement stores the value itself (`ld (VDP_R1_SHADOW),a`, 3 more bytes)
  before the port writes.
- Register 7: Amy has a copy only in programs that use `backdrop` or `sleep
  after`. In those programs both forms also store it (3 bytes); in other
  programs nothing is stored.
- Registers 2 to 6 have no copy anywhere. The OS7 table pointers (`$73F2`
  onward) describe where the tables are; if you move a table with registers 2
  to 6, statements that use those pointers follow only after a screen-mode
  statement or your own update of the pointers.
- After `vdp register 1 = ...` the compiler forgets what it had deduced about
  the display and interrupt bits (a constant value is taken as the new known
  state).

**The default form is safe with the interrupt on.** Where the compiler does
not know the interrupt is off (the rule is the one stated under
"Screen / Graphics / VDP": start-up code, `nmi off` / `screen off` /
`screen on no nmi` batches, straight-line register 1 state), the two
control-port bytes are sent under the `$701F` marker by `AMY_VDP_WRITE_REG`,
like `backdrop` and `display off`. Measured with the statement moved one cycle
at a time across the VBlank: 25 of 420 offsets lost the write through
`WRITE_REGISTER`, 0 of 5,130 through the guarded writer.

Register 1 holds the interrupt enable bit, and turning the interrupt on must
not happen under the marker (a VBlank that is already pending has to fire
right after the write, with its frame service). So `vdp register 1 = Value`
where the interrupt may be on tests the stored copy at run time: interrupt
off, the plain OS7 write; interrupt on, the guarded one. A register 1 write
that can set the interrupt bit ends an `nmi off` batch for the lines that
follow.

**`direct` is never guarded: it is two bare port writes and the timing is
yours.** With the generated handler running, 20 of 780 cycle offsets across
`vdp register 7 = $F4 direct` lose the write and leave its second byte in the
latch for the next VDP access. Use `direct` right after `halt` or `wait`, with
the interrupt off, or inside a handler you own (the raster bars
demonstration does all three).

In a program with `on nmi ... raw` whose source never reads the marker, the
default form is the plain OS7 call everywhere: no handler would look at the
marker.

What `poll vdp status` does to the chip: one read returns and **clears** the
frame flag (bit 7), the fifth-sprite flag (bit 6) and the coincidence flag
(bit 5); bits 0 to 4 keep the number of the fifth sprite. It also resets the
two-byte address latch, so never place it between the two bytes of a VRAM
address. Measured on a line of six overlapping sprites: first read `$E4`, next
read `$04`.

Interaction with the generated frame handler: that handler reads the status
at every VBlank and stores it for `vdp.status`, `if any collision` and `wait`.
With the interrupt on, a direct read therefore sees only what has accumulated
since the last VBlank, and takes flags away from the next one; a read that
lands exactly on the VBlank can clear the frame flag before the interrupt is
raised, and that frame is then lost to the handler. Use `vdp.status` (the
stored copy) while the generated handler runs. Use `poll vdp status` with the
interrupt off, or inside a handler you own.

`vdp.status` is unchanged: it still reads the stored copy, never the port.

Tests: `tools/test-vdp-register-status.mjs`,
`tools/test-vdp-register-statement-nmi-race.mjs`. Example: `pro-vdp-status-flags`.

### A cycle-exact frame (in the emulator)

`pro-raster-bars` (Studio examples) combines the forms above: an owned
four-instruction handler, `halt` as the frame reference, a 228-cycle line loop
that changes the backdrop on each of 160 scanlines, then `service sound` and
`poll controllers` in the 32 lines that remain. Measured over 420 frames: 160
writes in every frame, each 228 cycles after the previous one, the first
always 15,848 cycles after the handler entry. The handler entry itself moves
by at most 8 cycles from frame to frame, the length of one HALT step. The same
bars under the generated handler, which runs the music first, start between
19,603 and 22,500 cycles after it: 2,897 cycles of jitter, more than twelve
scanlines.

These figures are emulator figures (Gearcoleco core, NTSC, 228 cycles per
scanline). **Exactness on real hardware is not claimed yet.** First tests on an
NTSC console show that a loop the emulator counts as 228 cycles per line is
slightly too long and one of 227 slightly too short, with four different
instruction mixes alike; calibration is in progress. Until it is done, treat
the demonstration as exact in the emulator and expect the bars to drift
slowly on a console.

The colour table of the example is written out in full. Its first version
used `rept ... endm`, which the assembler then read and ignored: the body was
assembled once and the example read past a 64-byte table. `rept N` ... `endm`
now repeats its body in an `asm` block (see "Inline ASM" for the directives
that are refused because the assembler would skip them).

Test: `tools/test-pro-raster-bars.mjs`.

## Inline ASM

> **Which form is for you?**
>
> | Rung | Use | What Amy does for you |
> |---|---|---|
> | Beginner | not needed: every statement on the first two rungs is plain Amy | - |
> | Game | `call asm Label with a = Value` to use a routine someone gave you | loads the registers and calls |
> | Machine | `asm { }`, `asm relax { }`, `include asm`, `timed asm quantum N` | leaves your bytes exactly as written; `timed asm` states the cost of every line in the listing |


```basic
sub wait_vblank:
  asm {
WaitVblank:
    ld a,(_nmi_flag)
    or a
    jr z,WaitVblank
    xor a
    ld (_nmi_flag),a
  }
end sub
```

Rules:
- Inline ASM is copied into generated output after labels are namespaced.
- Executable top-level blocks are emitted in source order at `Start:`. A block
  containing only labels with `db`/`dw` data, `equ` definitions, or callable
  routines is kept outside the fall-through path. Inside a `sub` or function,
  the block remains exactly at that point in the routine. Use an explicit
  `call asm` when intent would otherwise be ambiguous.
- `org` may move forward in ROM. A backward `org` is treated as entry into
  uninitialized RAM/BSS and may contain labels plus `ds` without a fill value;
  emitting instructions or initialized data there is rejected because a flat
  ROM cannot represent overlapping/backward output ranges.
- May reference generated labels, ColecoVision BIOS symbols, and Amy runtime symbols visible in the expanded ASM view.
- Must not reference reserved `AMY_SCENE_*` or `AMY_OVERLAY_*` aliases. Inline ASM and
  resolvable ASM includes containing those names are rejected because they could retain
  an address after another overlay part takes ownership of the same RAM.
- User variable names are rewritten through `rewriteUserSymbolsInExpression`.
- Document register and RAM side effects when used inside reusable procedures.
- Preserve `IX` inside routines that use locals or parameters.
- Preserve `SP` unless the whole block is a carefully documented stack routine.
- Treat `AF`, `BC`, `DE`, and `HL` as scratch registers only within the ASM
  block; do not assume Amy preserves values across arbitrary statements.
- Prefer putting inline ASM in a small `sub` with an explicit `return`, mirroring
  the Z80 rule that every callable block must end in `ret` or an intentional jump.
- Write macros as `macro Name parameters` ... `endm`. The alternate
  `Name macro parameters` spelling is rejected at its source line.
- Inside `asm { }`, `ifdef Name` and `ifndef Name` can test an assembler
  `EQU` name, including an unconditional definition later in the listing.
  The comparison ignores case and works even if the value requires a later
  assembly pass. Use `else` and `endif` for the branches. Amy compile-time
  flags are also available to these tests.
- Repeat blocks: `rept N` ... `endm` (or `endr`) and `repeat N` ... `endr`
  assemble their body N times and may be nested; N is a number or an
  expression the assembler can evaluate before the first pass. A label inside
  a repeated body is defined N times and stops the build with a
  duplicate-label error: put the label in front of the block. `times N db ...`
  repeats one line. (`rept` used to be read and ignored: the body was assembled
  once, with no message. `repeat`, `while` and a macro used twice used to stop
  with a duplicate-label error inside an `asm` block.)
- `cond` / `endc` and a bare `end` are refused in an `asm` block (M313): the
  assembler would skip them without a message, so a `cond 0` body would be
  assembled. Use `if <expression>` ... `endif`. `ds N` without a fill value is
  refused by the assembler outside a RAM section; write `ds N,0`.
- Conditional assembly accepts both Amy-style `ifdef Name` / `#else` /
  `end ifdef` and assembler-style `ifdef Name` / `else` / `endif` inside the
  ASM block. Symbols supplied with CLI `--define Name` select either form.

Assembler `EQU` expressions may refer forward to labels or other `EQU` symbols.
`$` means the address of that `EQU` line, not the final program counter. Numeric
literals such as `$FACE`, `&H20`, and `0FFh` are values, not dependencies on symbols
named `FACE`, `H20`, or `FF`. If an included legacy source defines the same `EQU`
name more than once, the last definition wins; avoid relying on that compatibility
rule in new code.

Use inline ASM only after checking:
1. Does a direct Amy statement already exist for this?
2. Does a `print`, `format`, `u32`, `bcd`, sprite, text, VRAM, decompression, or input helper cover it?
3. Is this genuinely hardware-timing-sensitive or a missing language feature?

### External ASM Bridge

Use `include asm` when an external project file contains Z80 labels, routines, or data that must be assembled with the program:

```basic
include asm "@project/my_engine.inc"
```

The optimizer preserves the instructions in external ASM includes and in files
they include. Relative branches still use the assembler's normal range checks.

Use `call asm` to call a raw Z80 label without wrapping it in `asm { ... }`:

```basic
call asm Bunny_StartNearOriginal
```

For routines that expect register parameters, specify the register loads explicitly:

```basic
call asm AMY_PLAY_SOUND with b = 6
call asm AMY_COPY_BYTES_TO_VRAM with hl = address of PictureData, de = vram.pattern, bc = 768
call asm AMY_PUT_CHAR_AT with a = Tile, d = Y, e = X
```

`AMY_PLAY_SOUND` expects the one-based sound-table slot in `B`. Install the
table first with the ordinary Amy `set sound table ...` statement; the wrapper
preserves IX/IY around the OS7 sound call. From a fully handwritten ASM routine,
the equivalent sequence is `ld b,slot` followed by `call AMY_PLAY_SOUND`.

`call asm` has an explicit register ABI rather than a fixed parameter order. A scalar expression
passes its value. A ROM data block, array, or asset name passes its address when a word register
is required. Prefer `address of` whenever an address is intended, including for scalars and local
variables:

```basic
u8 Lives = 3
u16 Score = 1200
u8 Buffer[32]

call asm ReadValues with a = Lives, hl = Score
call asm FillBuffer with hl = address of Buffer, de = address of Lives
```

An unsigned 16-bit Amy variable can also retain an address for a later bridge call:

```basic
u16 BufferAddress = 0
u8 Buffer[32]

BufferAddress = address of Buffer
call asm FillBuffer with hl = BufferAddress
```

An inline conditional accepts `if Condition then call asm Label` without
register arguments. When a bridge needs a `with` register list, use a block so
the register ABI remains unambiguous:

```basic
if Ready then
  call asm DrawObject with a = Kind, hl = address of Object
end if
```

The assignment form accepts addressable global data, arrays, records, and variables. Its target
must be `u16`; byte, signed, and fixed-point destinations are rejected rather than truncating or
reinterpreting the pointer.

For two or more register arguments, Amy evaluates every expression first and stages the results
before loading the requested registers. One argument therefore cannot destroy another while it is
being calculated, and argument order in the source does not affect the call.

#### Calling convention and results

- Supported argument registers are `a`, `b`, `c`, `d`, `e`, `h`, `l`, `hl`, `de`, and `bc`.
- `address of` requires `hl`, `de`, or `bc`.
- A raw ASM routine returns with `ret` and may destroy registers and flags unless its own contract
  says otherwise. In a routine with an active Amy stack frame, `call asm` saves and restores `IX`
  around the call. Preserve `IY` and `SP`, and preserve `IX` in inline ASM that is not reached through
  this bridge.
- `call asm` is a statement and does not capture a return register. Return a value by writing
  through an address argument or into a documented global. Use an Amy `function` when a typed
  expression result is required.
- Do not set both a register pair and one of its halves in one call, such as `hl` and `h`.
- An opaque `call asm` disables the private frameless ABI only for its containing Amy routine
  and Amy callers that can reach it. Unrelated routines remain eligible. Explicit ASM transfers
  to Amy routines still participate in recursion and NMI-safety analysis.

#### Amy symbols visible to ASM

Inline `asm {}` rewrites source-level global, constant, data, label, and routine names to their
generated assembler symbols. Parentheses still distinguish an address from the byte stored there:

```basic
u8 Lives = 3

asm {
  ld a,(Lives)       ; rewritten to ld a,(AMY_UVAR_Lives)
  ld hl,Lives        ; address of the global
}
```

Names that are also Z80 registers or condition codes must be explicit. Use
`amy(Name)` for the Amy symbol and the ordinary lowercase spelling for the Z80
register or condition:

```basic
u8 A = 3
u16 HL = 0

asm {
  ld a,(amy(A))      ; Amy variable A
  ld hl,amy(HL)      ; address of Amy variable HL
  inc a              ; Z80 register A
}
```

The compiler reports a bare ambiguous name at its `.alexis` source line instead
of allowing the assembler to guess. `amy(Name)` is valid only inside inline
`asm {}` and requires a known global, constant, data block, label, asset, or Amy
routine. Hexadecimal literals remain unambiguous: `$FACE` is a number, while bare
`FACE` may be an Amy symbol named `FACE`.

An external `include asm` file is already assembler source, so use the generated names shown in
the expanded ASM view:

| Amy declaration | Generated ASM symbol |
|---|---|
| global scalar, array, or record `Thing` | `AMY_UVAR_Thing` |
| `const Thing` | `AMY_UCONST_Thing` |
| `data Thing ...` | `AMY_UDATA_Thing` |
| source label `Thing:` | `AMY_ULBL_Thing` |
| `sub Thing` / `function Thing` | `AMY_UPROC_Thing` |

Global arrays and records are contiguous, byte-packed storage beginning at their `AMY_UVAR_*`
label. Do not couple external ASM to `AMY_SPARM_*`, `AMY_LVAR_*`, stack offsets, scene aliases, or
overlay aliases: those are compiler-managed implementation details and may change with recursion,
NMI reachability, optimization, or RAM-overlay ownership. Pass their value or address explicitly
through `call asm` instead.

Rules:
- `call asm` targets a raw assembler label; it does not apply Amy `sub` name mangling.
- Arguments are Z80 ABI registers, not typed Amy parameters; document what the routine destroys.
- `include asm` emits code at that source position. If the include contains executable routines, place it after a terminating jump/loop or call it through a forward `call asm` so normal program flow cannot fall into the included code accidentally.

#### Where inline ASM is emitted

Amy classifies a top-level `asm {}` block by what it contains:

- an executable block stays in source order; if it appears before the first Amy statement, Amy opens `Start:` first, so the block executes during startup;
- a block containing only labels plus `db`, `dw`, `ds`, `defb`, `defw`,
  `defs`, or `incbin` is ROM data and is detached from main-program flow;
- a mixed instruction/data block stays in source order. Its instructions run
  normally, so use an explicit jump around embedded data before execution can
  fall through into it;
- a block containing only `Name equ Value` definitions is also detached;
- a block inside a `sub` or `function` remains inside that routine, including a mixed instruction/data block.

Do not mix a callable top-level routine and its data merely to control placement. Put execution
behind a terminating jump or loop, or keep the data in a separate block:

```basic
asm {
DrawThing:
  ; executable routine
  ret
}

asm {
ThingData:
  db 1,2,3,4
}
```

The optimizer treats user ASM as an opaque timing and side-effect barrier, including blocks that
are detached with their data. It preserves the instruction forms you selected, such as `sub 1`,
`ld a,0`, and `jp nz,Loop`. The sole layout exception is mandatory expansion of an out-of-range
`jr` to `jp`, without which the final program could not assemble. Labels remain callable with
`call asm DrawThing`; detached data remains addressable by its raw assembler label.

Use `asm relax {` only when instruction timing is not part of the routine's contract. Its initial
whitelist permits an in-range `jp` to become `jr` at optimization levels that enable branch
shortening; no value, flag, register, stack, or dead-code peephole is enabled by this spelling.
Protect a cycle-sensitive subsection with `.timed` and `.endtimed`:

```basic
asm relax {
Dispatch:
  jp nz,Ready       ; may become JR NZ,Ready
.timed
VdpLoop:
  outi              ; preserved byte-for-byte
  jp nz,VdpLoop
.endtimed
Ready:
  ret
}
```

The markers cannot nest. In ordinary `asm { }`, they classify cycle-sensitive code in
`--report-jr-candidates` while the block retains its existing instruction choices.
Mark the full timing-sensitive region, including any task bodies outside its entry routine.
Timed jumps are reported as protected and excluded from the potential byte savings.

### Timed assembly quanta

`timed asm quantum N {` budgets 5–255 ColecoVision T-states for work
between sample slots. Use `timed asm quantum N using Label {` to select
the sample emitter. The default label is `Emit`.

```amy
timed asm quantum 93 using VoiceEmit {
RenderSlice:
  ld a,(NextColumn)
  inc a
  ld (NextColumn),a
  .quantum
  ret
}
```

`.quantum` pads the current path exactly to the budget, emits
`dec iyl / call z,VoiceEmit`, and starts the next work interval. A
nonempty fall-through interval also gets a slot at the closing brace.
Use `--asm` for the work count and padding inserted at each slot.
The slot takes 21 T-states when the emitter is idle. The emitter
controls its own cost when called.

Use local `jp` targets for branches and loops, and make each path into a
join arrive at the same count. The compiler rejects mismatched joins,
unsupported or variable-time instructions, live condition flags across
slots, and padding gaps it cannot fill exactly. Keep interrupt handlers
out of the timed loop and call it with VDP NMI disabled.

Initialize IYL to a nonzero countdown before entering. The emitter
reloads IYL, preserves carry and the renderer registers it shares, and
returns with a valid stack. Recompute other flags used after a slot.
Keep the renderer and emitter simultaneously mapped. This low-level
interface uses the caller's sample emitter. Frame-wait `say` playback
uses the separate PCM runtime.

---

## Optional Memory and Project Metadata

Code samples do not need either declaration. Amy Studio stores the project name and active
memory profile in the project itself, so the shortest programs can begin directly with an
executable statement.

```basic
project "Name"
memory "colecovision_legacy_sdcc"
```

`project "Name"` is an accepted source header for compatibility; the Studio Project field (or
the source filename in the CLI) controls the actual build name. `memory "profile"` overrides the
active memory profile when a source file deliberately needs a specific layout. Omit both from
ordinary snippets. Available memory profiles live in `tools/memory/*.json`.

---

## Quick Reference: All Statement Forms

### Declarations

| Statement | Meaning |
|---|---|
| `project "Name"` | Optional compatibility header; Studio owns the build name |
| `memory "profile"` | Optional memory-profile override |
| `const Name = value` | Compile-time constant |
| `enum Name:` ... `end enum` | Group compile-time constants |
| `u8 Name = value` | Global 8-bit unsigned RAM variable |
| `i8 Name = value` | Global 8-bit signed RAM variable |
| `u8 Name[N]` | Global 8-bit RAM array |
| `u8 Name[Rows,Columns]` | Row-major primitive 2D array, including direct record fields (1..255 total elements) |
| `u16 Name = value` | Global 16-bit unsigned RAM variable |
| `i16 Name = value` | Global 16-bit signed RAM variable |
| `bool Name = false` | Global boolean (bit-packed) |
| `bcd digits N Name = value` | Global packed BCD variable with N displayed digits |
| `bcd digits N Name[Count] = value` | Global or local packed BCD array; initializer repeats for every element |
| `fixed Name = 0.0` | Global signed 8.8 fixed-point variable |
| `ufixed Name = 0.0` | Global unsigned 8.8 fixed-point variable |
| `u32 Name` | Global 32-bit unsigned variable |
| `i32 Name` | Global 32-bit signed variable |
| `data Name bytes ...` | ROM u8 block |
| `Var = DataName[Index]` | Read one ROM byte with an 8- or 16-bit index; word targets zero-extend it |
| `data Name chars` | ROM character/tile map from quoted rows |
| `data Name bitmap8` | ROM 8-bit bitmap block |
| `data Name sprite16` | ROM 16×16 sprite block |
| `asset Name from "path"` | Raw ROM asset (`codec raw` implied) |
| `asset Name from "path" codec zx0` | Compressed ROM asset |
| `include "@project/file.inc"` | Include an ASM/data file verbatim |
| `define byte as u8` | Source-level type alias for the current file |
| `u8 Name at $7300` | Pin a global to a RAM address (machine rung; declare after aligned data) |
| `u8 Name[32] align 256` | Start a global on a power-of-two boundary |
| `quiet B206, M102` | Silence coded compiler messages for the whole program; emits no code |
| `hints off` / `notes off` | Silence every beginner hint / every machine note; emits no code |

### Assignment and arithmetic

| Statement | Meaning |
|---|---|
| `Var = expr` | Assign |
| `inc Var` / `dec Var` | Increment / decrement |
| `clear Var` | Zero any type |
| `Var += expr` | Add in place |
| `Var -= expr` | Subtract in place |
| `toggle Flag` | Flip `bool` or `u8` |
| `Var = min(A, B)` | Store the smaller value |
| `Var = max(A, B)` | Store the larger value |
| `Var = absdiff(A, B)` | Absolute scalar difference; compact for `u8`, safe for signed/word inputs |
| `Var = A % B` / `Var = A mod B` | Integer remainder for `u8`/`i8`/`u16`/`i16` |
| `clamp Var between min and max` | Clamp both bounds |
| `Var <<= N` | Shift left N bits |
| `Var >>= N` | Shift right N bits |
| `bounce Var by delta between min and max` | Bounce movement |
| `Var *= N` | Multiply in place (`u8`, unsigned `u16`) |
| `Var /= N` | Divide in place (`u8` only, truncating) |
| `Var = abs(Value)` | Absolute value (`fp5`, `fixed32`, and integer expressions) |
| `Var = sqrt(Value)` | Square-root assignment |
| `Var = random(min, max)` | Preferred bounded random form. Integer targets use inclusive integer range; `fp5` targets use an fp5 interval. |
| `Var = random()` | Fractional `fp5` or `fixed32` sample in `0.0 .. <1.0`, based on target type |
| `Var = random(N) + K` | `int8` expression with random range `0..N-1` |

Current expression engine notes:

- `int8` expressions now go through a shared parsed expression path instead of ad hoc string splitting
- supported `int8` expression forms currently include literals, variables, array `u8` reads, function-like `random(N)` and `random(A, B)`, parentheses, unary `+`/`-`, and binary `+`/`-`/`*`/`/`/`%`/`mod`; runtime `var * var` and `var / var` emit real Z80 helper code, not assembler-time address arithmetic
- `vpoke vram.name + I, random(2) + 16` and `Tile = random(2) + 16` are both intended modern forms
- `int16` expressions now share the same parser core, with current codegen focused on literals, variables, parentheses, and `+` / `-`
- this is the intended foundation for future expression growth; new arithmetic forms should extend the shared parser/codegen path, not add one-off statement parsers

### Control flow

| Statement | Meaning |
|---|---|
| `if cond then` ... `end if` | Structured branch |
| `elseif cond then` | Additional branch |
| `else` | Default branch |
| `if cond then stmt` | One-line guard |
| `select case Expr` ... `end select` | Multi-way branch |
| `select case (Expr1, Expr2)` ... `case (Value1, Value2)` | Multi-value branch with exact values or ranges |
| `case N` / `case N to M` / `case else` | Case arms |
| `for I = start to end` ... `next` | Counted loop |
| `for I = start downto end` | Descending counted loop |
| `for each Item in Array` ... `next` | Iterate a fixed array through a mutable element alias |
| `for each Item, I in Array` ... `next` | Same iteration with an explicit u8 index when its position is needed |
| `for ... step N` / `for ... step -N` | Stepped loop |
| `continue for` / `exit for` | Loop control |
| `while cond` ... `end while` | Conditional loop |
| `continue while` / `exit while` | Loop control |
| `do` ... `loop` | Infinite or conditional loop |
| `do while cond` / `do until cond` | Pre-test variant |
| `loop while cond` / `loop until cond` | Post-test variant |
| `continue do` / `exit do` | Loop control |
| `loop forever` | Infinite loop |
| `goto Label` | Unconditional jump |
| `Name:` | Label definition |
| `on Var goto L1,L2,...` | 1-based indexed dispatch |
| `on Var gosub L1,L2,...` | 1-based indexed call |
| `state machine Name:` ... `State calls Sub` ... `end state machine` | Declare one-based typed state constants and their handlers; zero means inactive |
| `dispatch StateVar using Name` | Bounded call through the named machine's shared ROM table |

`while`, `do while`, and `loop while` accept the same boolean expressions as
`if`, including parenthesized `and`, `or`, and `not`. Evaluation is
short-circuited: the right side of `and` is skipped when the left side is
false, and the right side of `or` is skipped when the left side is true.

### Sub / function

| Statement | Meaning |
|---|---|
| `sub Name:` ... `return` / `end sub` | Void subroutine; terminate explicitly unless intentional fall-through is documented |
| `sub Name(Type p, ...):` | Parameterized subroutine |
| `return` / `exit sub` | Early return from sub |
| `function Name as Type` ... `return Value` | Value-returning function |
| `function Name(Type p, ...) as Type` | Parameterized function |
| `return Value` | Return from function |
| `return lowbyte(Value)` / `return highbyte(Value)` | Return one byte selected from a 16-bit value |
| `Name(...)` / `Name` | Preferred subroutine call |

### Screen / graphics

| Statement | Meaning |
|---|---|
| `screen off` / `screen on` | VDP display + interrupt |
| `display off` / `display on` | Display bit only |
| `nmi off` / `nmi on` | Interrupt bit only |
| `on vblank SubName` | Register one parameterless Amy sub called by the generated VBlank NMI wrapper |
| `timer Name every N ticks` | Declare a repeating named timer; N is a constant from 1 to 65535 |
| `timer Name after N ticks [stopped]` | Declare a one-shot named timer; N is a constant from 1 to 65535 |
| `start timer Name` / `stop timer Name` | Enable/reset or disable a named timer |
| `if timer Name then Statement` | Test and consume a timer signal in normal code |
| `animation Name using Meta every N updates` | Declare a cooperative metasprite animation with two bytes of state |
| `update animation Name to Y,X using sprite I` | Advance and render that animation; call `update sprites` separately |
| `data Name object size W,H sprites N` | Declare a game object made of a tile frame and/or sprite layers |
| `draw object Name frame F at TileX,TileY using sprite I` | Put the tile frame and align the sprite layers on that tile position |
| `draw object Name frame F to Y,X using sprite I` | Draw a sprite-only object at pixel coordinates |
| `erase object Name at TileX,TileY with Tile using sprite I` | Fill the object's tile area and hide its sprite layers |
| `text screen` | Standard 32x24 text/tile bootstrap |
| `tile screen` | Mode 2 tile bootstrap with duplicated patterns and 8 color bytes per tile |
| `bitmap screen` / `bitmap screen color $F0` | Drawable bitmap surface for `pset`, `line`, `circle`; default color is `$F0` |
| `picture screen` | Raw full-screen picture/table surface |
| `multicolor screen` | Multicolor mode surface |
| `backdrop Color` | Set VDP register 7 backdrop/border color from a name, constant, or byte expression |
| `set text colors F [on B] [at N] [count M]` | Fill standard text color groups; omitted background is transparent |
| `cls [with Tile]` | Clear the current screen surface, optionally with an explicit NAME-table tile |
| `load default ascii` | Load BIOS font |
| `load default ascii bold` / `italic` / `bold italic` | Load BIOS font with legacy styling |
| `wipe screen up` / `wipe screen down` | Scroll wipe (text mode, name table rows) |
| `wipe bitmap up` / `wipe bitmap down` | Scroll wipe (bitmap mode, pixel rows) |
| `fill mode 2 text color with X` | Set all three Mode 2 color thirds |
| `fill full mode 2 text color with X` | Fill full Mode 2 color table (6144 bytes) |
| `load mode 2 text colors Source` | Expand/load old-devkit 32-byte Mode 2 text color table |
| `set default name table Addr` | Change name table base |
| `set screen pages A and B` | Double-buffer pages |
| `swap screens` | Swap double-buffer pages |
| `vpoke vram_addr, Value` | Write one VRAM `u8` |
| `raw <statement>` | The bare VDP operation: no guard, no pacing. Vertical blank or display off, and no NMI inside. See Raw statement forms |
| `raw <statement> paced` | Unguarded, 31 cycles a byte: safe while the picture is drawn |
| `raw copy ... paced after N` | Unpaced for the first N bytes (constant or `u16` budget), paced after |
| `guard off` ... `guard on` | Compile-time region: statements inside are compiled as `raw ... paced` |
| `pump pcm N` / `pcm manual` | Play N byte pairs of the current clip now / `wait` no longer pumps |
| `vpeek vram_addr into Var` | Read one VRAM `u8` |
| `fill V count N to vram.* [+ Offset]` | Fill a VRAM region with one byte using the BIOS FILL_VRAM path |
| `fill row R from Col count N with V` | Fill name table row |
| `fill vram.name with sequence $00..$FF repeat N` | Fill sequential tiles |
| `copy Src [count N] to Dst` | Bulk copy (VRAM, arrays, buffers) |
| `merge Src count N to vram.* mask M xor X` | Copy bytes to VRAM as `(byte & M) xor X` |
| `decompress AssetName to vram.*` | Decompress a declared asset using its codec metadata |
| `decompress CODEC Name to vram.*` | Explicit codec form for raw/data labels |
| `show picture Name` | Display a grouped picture asset as an all-in-one bitmap screen |
| `upload picture Name` | Upload/decompress a grouped picture asset without changing screen state |
| `define chars Name at Pos [count N]` | Load chars to pattern thirds |
| `define colors NameColors at Pos [count N]` | Load colors to color thirds |
| `set sprite pattern table vram.*` | Set sprite pattern base |
| `reflect pattern Src to Dst count N vertical/horizontal` | Reflect pattern-table entries |
| `rotate pattern Src to Dst count N 90` | Rotate pattern-table entries clockwise |
| `enlarge pattern Src to Dst count N` | Expand each pattern and its Graphics II colors into four tiles |
| `pset X,Y [color C]` | Set pixel (mode 1) |
| `pset multicolor X,Y color C` | Set a Mode 3 multicolor pixel |
| `Var = pget multicolor X,Y` | Read a Mode 3 multicolor pixel |
| `preset X,Y [color C]` | Clear pixel (mode 1) |
| `line X1,Y1 to X2,Y2 [color C]` | Draw line (mode 1) |
| `circle X,Y radius R [color C]` | Draw circle (mode 1) |

### Text output

| Statement | Meaning |
|---|---|
| `print at X,Y, "TEXT"` | Print literal string at a position |
| `print centered at Y, "TEXT"` | Print literal centered on a 32-column text line |
| `print Value at X,Y [digits N]` | Print variable (type inferred) |
| `print Score at X,Y` | Print BCD score using its declared digit count |
| `print at X,Y, "SCORE:", Score` | Dense print with text and typed values |
| `format Value into Buffer [digits N]` | Format variable into buffer |
| `format Score into Buffer` | Format BCD into a same-length byte buffer |
| `put char V at X,Y` | Write one tile |
| `put Source [ + Offset] count N at X,Y` | Write a tile row or a runtime-selected source slice |
| `put Name at X,Y` | Write a known-length tile row |
| `put Name centered at Y` | Write a known-length tile row centered |
| `put Buffer frame size W,H at X,Y` | Write a tile frame |
| `Var = get char at X,Y` | Read one tile |
| `return get char at X,Y` | Read and return one tile from a byte function |
| `Buffer = get count N at X,Y` | Read a tile row |
| `Buffer = get frame size W,H at X,Y` | Read a tile frame |
| `replace TypeOrValue with Char in Buffer frame size W,H` | Replace tiles in a RAM frame buffer |
| `replace TypeOrValue with Char in Buffer frame size W,H into Count` | Same, storing replacement count |
| `fill Char count N at X,Y` | Fill repeated tile |

### Sprites

| Statement | Meaning |
|---|---|
| `sprites 8x8` / `sprites 16x16` | Sprite size |
| `sprites simple` / `sprites double` | Sprite zoom |
| `set sprite count N` | Number of active sprites |
| `set sprite I to Y,X,Pattern,Color` | Write shadow entry |
| `set sprite I tile X,Y pattern P color C` | Write shadow entry from tile-map coordinates |
| `set sprite I tile X,Y pattern P color C offset DX,DY` | Same, with signed pixel offset |
| `set sprite I pattern to P` | Change only the pattern byte in one shadow entry |
| `set sprites 0,1,2,3 x to X` | Change one field on several constant shadow entries |
| `set sprite I pattern bit B on/off` | Set or clear one pattern bit |
| `toggle sprite I pattern bit B` | Toggle one pattern bit |
| `move sprite I toward tile X,Y step S wait F frames` | Smoothly move a shadow entry toward tile coordinates |
| `move sprite I toward tile X,Y step S wait F frames animate pattern xor M` | Same, toggling pattern bits after each step |
| `hide sprite I` | Hide one shadow entry |
| `clear sprites` | Zero all shadow entries |
| `clear sprites from First count Count` | Hide a constant shadow-entry range |
| `update sprites` | Upload shadow to VRAM |
| `update sprites from First count Count` | Upload a constant shadow-entry range to VRAM |

`move sprite ... toward tile` targets the Coleco sprite position for tile
coordinates: X becomes `X * 8`, Y becomes `Y * 8 - 1`. The sprite index, step,
wait count, and optional xor mask are compile-time constants. `step` must divide
8, so tile-aligned movement reaches the target exactly instead of overshooting.

### Input

| Statement | Meaning |
|---|---|
| `joypad(N)` | Inline decoded joypad byte |
| `joypad(N).up/.right/.down/.left` | Canonical inline direction tests |
| `joypad(N).button1/.button2/.button3/.button4` | Canonical inline button tests |
| `joypad(N).fire` | Either standard fire button (`button1` or `button2`), emitted as one `$C0` mask test |
| `joypad(N).leftfire` / `joypad(N).rightfire` | Aliases for `button1` / `button2`; also support `.pressed` and `.released` |
| `joypad(N).action` | Any of the four Super Action buttons, emitted as one `$F0` mask test; keypad keys are excluded |
| `joypad(N).property.pressed` | One-frame edge test for a direction, button, `fire`, or `action`; repeated reads are stable and held input does not repeat |
| `joypad(N).property.released` | One-frame release test for a direction, button, `fire`, or `action`; repeated reads are stable |
| `keypad(N)` | Inline decoded keypad byte |
| `spinner(N)` | Signed movement delta since the previous read; reading consumes it (`1`: right positive, `2`: down positive) |
| `frame` | Inline 16-bit frame counter; byte targets receive the low byte |
| `vdp.status` | Inline VDP status byte |
| `if button N on Pad goto Label` | Supported staged joypad button branch |
| `if left/right/up/down on Pad goto Label` | Supported staged direction branch |
| `if any collision goto Label` | VDP coincidence branch |
| `hitbox Name = X,Y size W,H` | Named local sprite hitbox |
| `if sprite A hitbox HitA collides with sprite B hitbox HitB goto Label` | Preferred sprite gameplay collision |
| `if box X1,Y1 size W1,H1 collides with box X2,Y2 size W2,H2 goto Label` | Logical pixel-box collision without VRAM reads |
| `if sprite A collides with sprite B box W,H goto Label` | Shortcut for same box on both sprites |
| `if sprite A collides with sprite B box X,Y size W,H goto Label` | Shortcut for same offset box on both sprites |
| `tile type solid = $20,$21` | Named tile property group |
| `if tile under X,Y is solid goto Label` | Pixel-to-tile point collision |
| `if tiles under box X,Y size W,H contain solid goto Label` | Pixel box-to-tile collision |
| `find tile coin under box X,Y size W,H into TX,TY` | Find first matching tile |
| `if chars in box X,Y size W,H contain solid goto Label` | Tile-coordinate box scan |
| `sleep after N seconds [on joypad N]` | Nonblocking menu idle service; call once per frame; any selected control wakes |
| `pause until press and release [on joypad N] [sleep after N seconds]` | Debounced confirmation pause with optional CRT sleep |
| `wait fire [on joypad N]` | Low-level wait for any action button |
| `wait no fire [on joypad N]` | Wait until all action buttons are released |
| `wait` | Safe one-frame wait; works with NMI on or off |
| `wait N frame(s)` | Safe 16-bit frame wait; constant 0 is ignored |
| `wait N frame(s) or press [on joypad N]` | Wait up to N frames, but exit early on any action button |
| `wait key N [on keypad N]` | Wait for keypad digit |
| `wait key release [on keypad N]` | Wait for keypad release |
| `choose keypad min to max into Var [on keypad N] [sleep after N seconds]` | Debounced menu selection with optional CRT-safe sleep |
| `choose menu min to max into Var cursor Tile at X,Y step N [gap Rows after Choice] [clear Tile] [on joypad N] [sleep after N seconds]` | Complete vertical cursor menu |
| `choose menu min to max into Var cursor sprite I at X,Y step Pixels [gap Pixels after Choice] [on joypad N] [sleep after N seconds]` | Vertical menu using a configured sprite cursor |
| `choose menu min to max into Var cursor Tile at list Data [clear Tile] [on joypad N] [sleep after N seconds]` | Arbitrary tile-coordinate menu using X,Y pairs |
| `choose menu min to max into Var cursor sprite I at list Data [on joypad N] [sleep after N seconds]` | Arbitrary pixel-coordinate menu using X,Y pairs |
| `show coleco options` | Replace VRAM with the fixed OS7 eight-choice screen and restore Amy NMI service |
| `halt` | Halt until NMI |

### Sound

| Statement | Meaning |
|---|---|
| `set sound table Name [areas N]` | Install sound table |
| `play sound N` | Trigger BIOS sound slot 1..61 |
| `play sounds A, B [, ...]` | Trigger two or more BIOS sound slots (each 1..61) |
| `play song Name` | Start music table |
| `play song Name once` | Play a Tiny Sound song once, stopping its channels at `$FF` |
| `stop song` | Stop music |
| `mute all` | Silence output |
| `sound runtime on/off` | Toggle NMI sound update |
| `enable spinner` / `disable spinner` | Spinner runtime toggle |
| `play dsound Name [step N]` | Play 4-bit PCM DSOUND |
| `beep [hz F \| Period] [for N frames]` | A tone with no sound table; waits for its length (default 880 Hz, 6 frames) |
| `psg tone Channel, Period` | Write a tone period (1..1023) to PSG channel 0..2 |
| `psg volume Channel, Attenuation` | Write PSG attenuation 0 (loud) to 15 (silent), channel 0..3 |
| `psg noise Mode, Rate` | Periodic (0) or white noise, rate 0..3 |

### Arrays

Byte- and word-sized index expressions are accepted consistently in reads, writes,
comparisons, and routine arguments. For example, both
`if Board[(Y << 3) + X] = 0 then` and `Value = Buffer[Base + Offset]` are valid when
`Base + Offset` is `u16`; a temporary index is optional, not a required workaround.
Runtime indexes remain the programmer's responsibility and are not implicitly
bounds-checked.

Primitive arrays may declare two dimensions and use row/column
indexing. Storage is row-major, so `Board[Y,X]` is equivalent to
`Board[(Y * Columns) + X]` without a descriptor or runtime helper:

```basic
u8 Board[8,8]
u16 Distances[4,6]
const MapWidth = 16
const MapHeight = 12
u8 Map[MapHeight,MapWidth]

record RoomState:
  u8 Tiles[MapHeight,MapWidth]
end record
RoomState Room

Board[Row,Column] = Tile
if Board[Row,Column] = Wall then StopPlayer
Room.Tiles[Row,Column] = Tile
```

Dimensions may be decimal or hexadecimal literals or numeric compile-time
constants; all forms generate the same flattened RAM layout and ASM. The total
element count must be 1 through 255. Constant out-of-range indexes are
rejected; variable indexes have no implicit bounds check. Primitive arrays may
be global, local to a sub/function, or direct fields of a record. Record fields
work through global or local scalar instances, record-array elements, compatible
record parameters, and overlay parts while keeping the same flat row-major
storage and zero descriptor cost. Nested 2D record paths remain unsupported.
Local storage remains stack-relative.
This includes `fixed32` arrays: decimal initialization, indexed assignment,
comparison, addition, subtraction, multiplication, and division preserve signed
16.16 semantics for constant or runtime indexes.

Amy supports one- and two-dimensional arrays. Three or more dimensions are a
compile-time error rather than an assembler error. Whole arrays cannot be routine
parameters; pass an index, a ROM/RAM address in `u16`, or use a global array.

| Statement | Meaning |
|---|---|
| `fill array Arr with Value [count N]` | Fill all or a constant-sized prefix |
| `fill array Arr repeating Pattern [count N]` | Fill with repeated pattern |
| `copy Src to Dst [count N]` | Bulk copy array/buffer/VRAM blocks |
| `shift array Arr down N` | Shift toward higher indices |
| `shift array Arr up N` | Shift toward lower indices |
| `reverse array Arr` | Reverse in place |
| `reverse array Arr from I count N` | Reverse slice |

### Data

| Statement | Meaning |
|---|---|
| `restore Name` | Reset DATA cursor |
| `read Var` / `read V1, V2, ...` | Read DATA item(s) |

### FujiNet (`target.hardware: ["fujinet"]`)

| Statement | Meaning |
|---|---|
| `Present = fujinet present` | `1` when a FujiNet answers |
| `network open Unit "URL" read [translate crlf] [status S]` | Open a channel (`read`, `write`, `read write`, `post`) |
| `Got = network read Unit into Buffer [count N] [status S]` | Read what is waiting, without waiting |
| `network write Unit from Buffer count N [status S]` | Send bytes |
| `network status Unit as Info [status S]` | Bytes waiting, connected, error code |
| `network json Unit [status S]` | Parse the reply as JSON |
| `Got = network query Unit "/path" into Buffer [status S]` | Copy one JSON value |
| `network http mode Unit post data [status S]` | Switch an HTTP channel's mode |
| `network close Unit [status S]` | Close a channel |
| `appkey creator $1234 app 1` | App key ids |
| `Got = appkey read Key into Buffer [status S]` | Read an app key |
| `appkey write Key from Buffer count N [status S]` | Write an app key |
| `fujinet time into Clock [status S]` | Date and time |
| `Got = fujinet hostname into Buffer [status S]` | Adapter text field (`ip`, `ssid`, `version`, `mac`) |

### Machine level

Opt-in forms for programmers who own the frame timing. See [Machine-Level Control](#machine-level-control).

| Statement | Meaning |
|---|---|
| `on nmi SubName raw` | Top level: the sub is the NMI handler itself; no generated wrapper |
| `on vblank SubName saving af, bc, hl` | Top level: VBlank hook whose handler saves only the listed registers (`af bc de hl ix iy alt`) plus what its services need |
| `controllers manual` | Top level: the frame handler no longer polls the controllers |
| `poll controllers` | Poll and decode the controllers now; refreshes `joypad()` / `keypad()` |
| `service vblank` | Run this frame's controllers, frame counter, timers, music and sound now |
| `service sound` | Run one music and sound update now |
| `startup minimal` | Top level: emit none of the four automatic start-up steps |
| `startup skip interrupts, sound, video, ram` | Top level: skip the named start-up steps |
| `vdp register N = Value` | Write VDP register N (constant 0..7) through OS7, copies kept coherent |
| `vdp register N = Value direct` | Same with two port writes and no BIOS call |
| `raw vdp register N = Value` | The same form as `direct`, in the raw family's spelling |
| `poll vdp status into ByteVar` | Read the VDP status port now (clears frame, fifth-sprite and collision flags) |
| `poll vdp status` | Read and discard the VDP status port |

### ASM interop

| Statement | Meaning |
|---|---|
| `asm { ... }` | Inline Z80 assembly block |
| `include asm "@project/file.inc"` | Include external ASM/data without an inline ASM block |
| `call asm Label [with reg = value, ...]` | Call a raw Z80 label, optionally loading ABI registers first |

---

## Intent-Oriented Quick Reference

| Goal | Preferred Amy form |
|---|---|
| Minimal text bootstrap | `text screen` → `print ... at X,Y` → `screen on` |
| Main entry point | top-level code (implicit `Start`) |
| Infinite main loop | `loop forever` or `do ... loop` |
| Timed game loop | `do` / `wait` / input / logic / `update sprites` / `loop` |
| Draw text | `print at X,Y, "TEXT"` |
| Draw a number | `print Value at X,Y digits N` |
| Fetch one value from a web API | `network open` → `network json` → `network query` (`target.hardware: ["fujinet"]`) |
| Keep a high score on the FujiNet | `appkey creator ...` → `appkey write` / `appkey read` |
| Draw a score | `print at X,Y, Score` |
| Compose a HUD string | `format Value into Buffer` then `put Buffer count N at X,Y` |
| One tile on screen | `put char V at X,Y` |
| `u8` table on screen | `put Name count N at X,Y` |
| Clear screen | `cls` |
| Show compressed picture | `show picture TitleScreen` |
| Upload raw bytes to VRAM | `copy Src count N to vram.*` |
| Use one sprite | `set sprite count 1` → `set sprite 0 to Y,X,P,C` → `update sprites` |
| Hide all sprites | `clear sprites` → `update sprites` |
| Poll controller | `if joypad(1).button1 then ...` |
| Wait for input | `pause until press` / `wait key1` / `wait key release` |
| Menu selection | `choose menu 1 to N into Var cursor Tile at X,Y step Rows` |
| Hardware collision | `if any collision goto Label` |
| Gameplay collision | `if sprite A hitbox PlayerHitbox collides with sprite B hitbox EnemyHitbox goto Label` |
| Tile feet collision | `if tile under PlayerX + 4,PlayerY + 15 is solid goto OnGround` |
| Tile box collision | `if tiles under box PlayerX,PlayerY size 16,16 contain hazard goto Hurt` |
| Collectible tile | `find tile coin under box PlayerX,PlayerY size 16,16 into HitX,HitY` |
| Structured branch | `if cond then` ... `elseif` ... `else` ... `end if` |
| Multi-way branch | `select case Var` ... `case N` ... `case else` ... `end select` |
| Indexed dispatch | `on Choice goto L1, L2, L3` |
| Counted loop | `for I = 0 to N` ... `next` |
| Descending loop | `for I = N downto 0` ... `next` |
| Conditional loop | `while cond` ... `end while` |
| Post-test loop | `do` ... `loop until Done` |
| Bounce movement | `bounce X by DX between 0 and MaxX` |
| Powers of two scale | `Value <<= N` / `Value >>= N` |
| Multiply in place | `Var *= N` |
| Boolean flag | `bool Ready = false` / `if Ready then` / `toggle Ready` |
| Arcade score (BCD) | `bcd digits 8 Score8` / `Score8 += 100` / `print at X,Y, Score8` |
| 32-bit counter | `u32 Counter32` / `inc Counter32` / `print Counter32 at X,Y` |
| Fixed-point value | `fixed Speed = 0.0` / `ufixed ScreenX = 40.75` |
| Fixed-point table | `fixed32 Path[8] = 0.0` / `Path[Index] += 0.25` |
| Random value | `Die = random(1, 6)` / `Noise = random()` / `Fp5Value = random(10, 20)` |
| ROM lookup table | `data Name bytes ...` / `restore Name` / `read Var` |
| Fill `u8` array | `fill array Arr with 0` |
| Shift snake body | `shift array SnakeX down 1` |
| Low-level escape | `sub Helper: asm { ... } end sub` |

---

## Removed Forms Reference

All removed forms produce a hard compiler error with a fix-it hint. The complete generated table is in [amy-removed-forms.md](amy-removed-forms.md).

### Removed declarations and prefixes

These are hard errors. Use the canonical form:

| Removed | Use instead |
|---|---|
| `ram u8 Pad1` / `dim u16 Score` / `local u8 X` | `u8 Pad1` / `u16 Score` / `u8 X` |
| `boolean Ready = false` | `bool Ready = false` |
| `bcd 2 Score` | `bcd digits 4 Score` |
| `struct Name:` | `record Name:` |

### Removed procedure and alias forms

These are no longer part of the active parser surface:

- `proc`
- `end proc`
- `exit proc`
- plain `gosub Name`
- plain `call Name(...)`
- built-in scalar aliases such as `byte`, `word`, `integer`, `char`, `int`, `long`, and `boolean`

Use these instead:

```basic
define byte as u8

sub DrawThing:
  Setup
  return
end sub
```

Canonical type families remain:
- `u8`, `i8`
- `u16`, `i16`
- `u32`, `i32`
- `fixed` for signed 8.8 values
- `ufixed` for unsigned 8.8 values

---

## Current Limits and Non-Goals

These features do not yet exist at source level:

- `string` runtime variables
- Automatic mixed-type arithmetic dispatch across every operation
- Routine-level dead-code elimination

### Compound-assignment operator coverage (verified 2026-08-27)

The table below is empirical — compiled and confirmed against the full example catalog.
`pass` = compiles and emits code. `—` = not implemented (compile error).

| Type | `+=` | `-=` | `*=` | `/=` | `%=` | `&=` / `\|=` | `<<=` / `>>=` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `u8` / `i8` | pass | pass | pass | pass | pass | pass | pass |
| `u16` / `i16` | pass | pass | pass | pass | pass | pass | pass |
| `bcd` | pass | pass | — | — | — | — | — |
| `u32` / `i32` | pass | pass | pass | pass | pass | pass | pass |
| `fixed32` (fix16_16) | pass | pass | pass | pass | — | — | — |
| `fp5` | pass | pass | pass | pass | — | — | — |
| `fixed` (fix8_8) | pass | pass | pass | pass | — | — | — |

Notes:
- `bcd` `*=` and `/=` are intentionally not implemented.
- `%=` is available for byte, word, `u32`, and `i32` integer types.
- Byte and word compound arithmetic accepts indexed array elements on the
  right, including runtime indexes (`Total *= Values[Index]`). The compiler
  preserves the left operand while calculating the element address.
- Byte `&=`, `|=`, and `^=` also accept variable-indexed ROM `data bytes`
  elements, for example `Flags |= Masks[Index]`.
- signed integer division truncates toward zero; `int()` on fp5 remains floor-style.
- fixed/fixed32/fp5 operators use dedicated runtime helpers and may cost more
  ROM than byte/word arithmetic.

## Planned Extensions

These are the most plausible next language extensions. They are not implemented yet and should not be relied on in Amy source code today.

### Priority candidates

- broader local-array support for wide integer element types
- richer mixed-width conversions where signedness and overflow behavior can remain explicit
- broader `ref` support where additional aggregate or indexed destinations can preserve a clear, compact ABI
- richer fixed-point helpers for smoother movement and gameplay math beyond `whole`, `fraction`, `highbyte`, and `lowbyte`
- stronger optimizer awareness of Amy-generated flow so language improvements do not regress into fragile branch layouts

### Likely future language growth

- true runtime string variables and safer string-buffer workflows for **AMY v3**
- BCD multiplication/division/modulo only if a game proves they are worth the extra runtime/compiler surface
- first-class `fp5` expressions with BASIC-style real math builtins
- broader local-array support across more element types and bulk operations
- richer record field types and broader aggregate-array support
- more dead-code elimination and print/format helper sharing to reduce ROM overhead in small demos

### Planned BASIC-equivalent fp5 builtins

For the SmartBASIC-style `fp5` tier, the intended AMY surface is:

| BASIC surface | Planned AMY equivalent | Notes |
| --- | --- | --- |
| `+` | `A + B` | same infix operator on `fp5` values |
| `-` | `A - B` | same infix operator on `fp5` values |
| `*` | `A * B` | same infix operator on `fp5` values |
| `/` | `A / B` | same infix operator on `fp5` values |
| `^` | `A ^ B` | exponentiation on `fp5` values |
| `ABS(x)` | `abs(x)` | canonical lowercase builtin |
| `SGN(x)` | `sgn(x)` | historical BASIC equivalent retained |
| `INT(x)` | `int(x)` | floor-style integerization for fp5 values |
| `RND(x)` | `random()` with `rnd()` alias | `random()` stays the AMY-style name |
| `SQR(x)` | `sqrt(x)` with `sqr()` alias | `sqrt()` stays the AMY-style name |
| `LOG(x)` | `log(x)` | planned fp5 builtin |
| `EXP(x)` | `exp(x)` | planned fp5 builtin |
| `SIN(x)` | `sin(x)` | planned fp5 builtin |
| `COS(x)` | `cos(x)` | planned fp5 builtin |
| `TAN(x)` | `tan(x)` | planned fp5 builtin |
| `ATN(x)` | `atn(x)` | historical BASIC spelling retained |
| `VAL(text)` | `val(text)` | parse decimal text into `fp5` |
| `STR$(x)` | `str$(x)` | format numeric value to decimal text |
| `STR$(x, digits N)` | `str$(x, digits N)` / `digits$(x, N)` | zero-padded numeric text |
| `STR$(x, width N)` | `str$(x, width N)` / `width$(x, N)` | right-aligned space/pad numeric text |

This is the committed language-direction list for AMY fp5 work.

Current partial implementation note:

- `Var = random()` is the canonical fp5 fractional sample form
- `Var = random(A, B)` is supported for fp5 targets and scales one fp5 random pull into the requested interval
- `random fp5 into Var`, `random fixed32 into Var`, and `rnd fp5 into Var` were removed; write `Var = random()`
- `Var = sqrt(Value)` is the canonical form for fp5/fixed32 square root
- `Var = abs(Value)` works for `fp5`, `fixed32`, and integer expressions; for `u16`/`i16` targets, byte operands are widened before subtraction so `Distance = abs(X1 - X2)` avoids `u8` wraparound
- Integer `abs(Value)` may also be compared directly in a condition, for example `if abs(Error) <= Limit then ...`. Signed 16-bit inputs produce an unsigned 16-bit magnitude, including 32768 for `abs(-32768)`; mixed `u16`/`i16` comparisons widen both operands before comparing.
- `Var = absdiff(A, B)` computes the absolute scalar difference directly. It is equivalent in intent to `abs(A-B)`, but can stay compact for two unsigned bytes and uses signed-aware comparison when signed operands are involved. Do not mix signed and unsigned variables; a numeric constant is accepted only when it fits the other operand's signedness/range.
- `Var = sgn(Value)` works for `fp5`, integer, `fixed`, `ufixed`, and `fixed32` sources into byte/word/`fixed`/`fixed32`/`fp5` targets
- `Var = int(Value)` works for fp5-oriented floor/integerization into byte/word/`fixed32`/`fp5` targets; floor-style for negatives (`int -0.5 = -1`, `int -1.25 = -2`)
- `Buffer = str$(Value)` writes numeric text into a fixed `u8` buffer; supported numeric families are `bool`, `u8`, `i8`, `u16`, `i16`, `u32`, `i32`, `fixed`, `ufixed`, `fixed32`, `fp5`, and `bcd`
- `Buffer = str$(Value, digits N)` / `Buffer = digits$(Value, N)` writes a zero-padded numeric field
- `Buffer = str$(Value, width N)` / `Buffer = width$(Value, N)` writes a right-aligned numeric field using the configured pad tile
- lightweight buffer text expressions are accepted in assignment form for `u8` arrays, such as `Line = "A:" + str$(A)`; the same expression style works in `print at X,Y, ...`
- direct fp5 comparisons work in control flow (`if`, `while`, `select case`) for fp5-vs-fp5 and fp5-vs-integer-literal cases
- fp5 `+=`, `-=`, `*=`, `/=` are available
- fp5 `^= 2` is available as the immediate square case
- `Var = log(Value)` is a first-pass fp5 helper (production-grade)
- `Var = exp(Value)` exists as an experimental path only — not release-grade
- exact fp5 decimal print formatting currently requires `digits 16`; other fp5 `digits` widths are invalid
- friendly `str$()` formatting of zero, positive fractions, and negative fractions is ROM-tested identically in all five optimization profiles
- full fp5 expression-call forms such as `sin(x)` or general `a ^ b` are still not implemented

All `... into Var` statement forms (`sqrt Value into Var`, `abs Value into Var`, etc.) were removed; use the expression-assignment forms above. See [amy-removed-forms.md](amy-removed-forms.md).

### Not committed yet

These ideas have come up and may still prove worthwhile, but they are not committed language direction yet:

- compact flag-group syntax beyond ordinary packed `bool` globals/locals
- richer chess / AI-oriented helpers beyond what recursion and local stack arrays already make possible
- autonomous animation scheduling beyond the explicit cooperative animation primitive

---

## Authoring Workflow

1. Choose the memory profile explicitly.
2. Declare all global variables, constants, ROM data, and assets first.
3. Write the main flow in Amy statements.
4. Use `sub` / `function` for repeated work.
5. Only after that, check whether any missing operation still needs inline ASM.
6. If inline ASM is needed, isolate it in a small helper `sub`.
7. Prefer replacing repeated inline ASM with an existing language helper.

Fast-code style:
- prefer `X = expr`, `+=`, `-=`, `*=`, `/=`, `for`, `if`, and direct procedure
  calls over older statement families
- split complex expressions when it makes generated Z80 easier to predict
- use convenience commands (`text screen`, `show picture`) for prototypes, then
  switch to explicit mode/upload commands when timing or visual transitions matter
- keep every callable `sub` visibly terminated; future readers should see the
  Z80 control flow without reverse-engineering it
## MegaCart ROM banks

For complete starter layouts, see **Choose the correct Coleco project form**
in `amy-optimization-cookbook.md`. The examples browser includes native EOS
and OS7+EOS hybrid programs; `studio/examples-src/megacart-bank-demo.amy.json`
is the multi-output MegaCart reference.

The command-line compiler can also package a standalone Amy source directly as
a hardware-detectable 128 KB MegaCart:

```text
node tools/amyc.mjs game.alexis --target colecovision-megacart --output game.rom
```

This places the ordinary program in the final fixed 16 KB bank and leaves the
switchable banks empty. Use a multifile MegaCart project when code or assets
must occupy those switchable banks.

The command-line compiler accepts that project manifest directly:

```text
node tools/amyc.mjs megacart-game.amy.json --output megacart-game.rom --opt balanced
```

It compiles Amy and assembly bank sources, embeds binary asset banks, resolves
exported bank symbols, emits fixed-bank import trampolines, and produces one
complete ROM. See `docs/amy-compiler-cli.md` and
`studio/examples-src/megacart-bank-demo.amy.json` for the manifest layout.

MegaCart declarations intentionally follow the established CVBasic vocabulary so ports do not need a second spelling:

```amy
bank rom 128

sub start:
  bank select 1
end sub
```

`bank rom` accepts `64`, `128`, `256`, `512`, or `1024` KB and may appear only once. `bank select n` requires a constant logical bank number; logical bank 1 selects physical bank 0 through a protected read from `$FFC0`. Amy validates the bank against the declared ROM size. The 64 KB form is an emulator-compatible compact MegaCart variant; 128 KB remains the recommended minimum for broadly compatible physical MegaCart production.

## Native ADAM media files

Native `adam-native-program` projects can access files from their selected DSK
or DDP medium without embedding a device number in source code:

```basic
u8 IoStatus = 255
u8 EntryCount = 0
u32 LargeSaveSize = 70000
u8 LevelData[1024]

LevelData = read "LEVEL1" count 1024 status IoStatus
create "SAVE" 1024 status IoStatus
create "LARGE" LargeSaveSize status IoStatus
Exists = exists "SAVE" status IoStatus
EosFile FileInfo
Found = find "SAVE" as FileInfo status IoStatus
u32 SaveSize = 0
SaveSize = size FileInfo
SaveSize = size "SAVE" status IoStatus
write "SAVE" from LevelData count 128 status IoStatus
rename "SAVE" to "BACKUP" status IoStatus
delete "SAVE" status IoStatus
LevelData = read block 3 status IoStatus
block write 3 from LevelData status IoStatus
EosDirectory Directory
EntryCount = catalog Directory status IoStatus
```

Status is `0` on success and `1` on failure. Named operations always close the
file. `create "SAVE" Bytes` accepts an ordinary 16-bit expression or a `u32` size.
The wider form passes all four size bytes to EOS and is runtime-verified with a
70,000-byte allocation. Add `status IoStatus` only when the program needs the
normalized EOS result; omitting it discards the status. `write` overwrites bytes within an existing
allocation; it does not enlarge that allocation. Creation, writing, and deletion
require writable media. `rename` changes the directory name without copying
the file payload and also requires writable media. Both `rename` and `delete`
accept an optional `status` variable; without it, their normalized EOS result
is discarded.
EOS names contain at most ten visible base/extension characters. A period in
Amy source is translated to EOS's native base/extension separator.

`Exists = exists "SAVE"` returns `1` when the name exists and `0` when it
does not. The optional status remains `0` for both of those normal outcomes;
it becomes `1` only for an actual EOS/media error. This makes existence checks
safe for ordinary conditional logic without treating a missing save as a fault.

`Found = find "SAVE" as FileInfo [status IoStatus]` fills the built-in
23-byte `EosFile` record returned by EOS `$FCCC`. The record exposes `Name`,
`Attributes`, `StartBlock`, `Reserved`, `AllocatedBlocks`, `UsedBlocks`, and
`LastBlockBytes`. A missing name is a normal false result with status zero and
a cleared record; an actual media error returns status one and also clears it.
`SaveSize = size FileInfo` derives the same `u32` logical byte length from an
existing `EosFile` entirely in RAM, avoiding another directory search.
The result, status, and record may all be dynamically indexed array elements:
`Found[I] = find "SAVE" as Files[I] status Statuses[I]` followed by
`Sizes[I] = size Files[I]`. Amy preserves the EOS filename pointer while
calculating the indexed record address.

`Size = size "SAVE" status IoStatus` reads the logical byte length into a
`u32` variable. The destination must be `u32` because EOS directory metadata can
describe sizes wider than 16 bits. An empty file returns size zero and status
zero; an absent or inaccessible file returns size zero and status one. Amy
derives the value from EOS's used-block count and final-block length, rather
than exposing the directory-entry layout to source code.

Raw block operations always transfer exactly 1,024 bytes. `block write`
requires writable media and can overwrite boot, directory, allocation, or file
content structures. Prefer named-file commands for ordinary game data and saves;
raw writes are intended for media tools and formats whose block ownership is
already known.

`EntryCount = catalog Directory [status IoStatus]` reads logical block 1
directly into a packed 1,024-byte `EosDirectory`. Fields can then be read as
`Directory.Entries[I].Name[C]`, `Directory.Entries[I].Attributes`,
`Directory.Entries[I].StartBlock`, `Directory.Entries[I].AllocatedBlocks`,
`Directory.Entries[I].UsedBlocks`, and `Directory.Entries[I].LastBlockBytes`.
The record's `Tail[10]` completes the block after its 39 entries. Status is
optional and normalized to 0/1.

`EosDate`, `EosFile`, `EosDirectoryEntry`, and `EosDirectory` are built-in record types
for every native EOS ADAM project. They require no declaration or include and
cannot be redefined. `EosFile` is the 23-byte result returned by EOS `$FCCC`.
`EosDirectoryEntry` adds the three trailing media metadata bytes for a packed
26-byte entry. `EosDirectory` contains `EosDirectoryEntry Entries[39]` followed
by `u8 Tail[10]`.

Directory searches are noticeably slower on sequential DDP media than on disk,
especially when a requested name is absent. Load or validate resources between
scenes rather than repeatedly querying missing names in a frame loop.

EOS-capable projects can read and set the firmware date through the typed
three-byte `EosDate` record:

```basic
EosDate Today
u8 DateStatus = 0

Today.Year = 86
Today.Month = 10
Today.Day = 2
set date Today

Today = date status DateStatus
```

`set date` calls EOS `$FCD8`; the assigned `date` query calls `$FCDB`.
The year uses EOS's two-digit `83..99` convention. The optional status is zero
on success and one when EOS reports that no date has been set. On failure Amy
clears all three fields. These forms are rejected by OS7-only projects.

Earlier experimental `adam ...`, `... into ...`, `read file`, `file write`, `file create ... size`, `file delete`, and `file rename` spellings
were removed before release. Only the modern forms documented above are
accepted. Target capability checks reject them outside native ADAM code.

## Native ADAM devices

EOS-capable native and hybrid projects can query and reset an AdamNet device by
its byte ID:

```basic
u8 Device = 1
u8 Flags = 0
u8 Code = 0
u8 Result = 0

Flags = device status Device status Result
Code = device result Device status Result
reset device Device status Result
```

`device status` calls EOS `$FC7E`, waits for the status request, and returns
the device-dependent flags from the DCB. `device result` calls `$FC75` and
returns the raw completion byte from the device's current DCB, such as `$80`
for completion or a device error such as `$96/$9B`. `reset device` performs an
EOS `$FC90` soft reset. The final `status` destination is optional and always
uses Amy's normalized `0` success / `1` failure convention; it is distinct from
the raw completion code and device-dependent flags. Device IDs and result
destinations may be byte expressions. OS7-only projects reject all three forms.

## Native ADAM keyboard

An `adam-native-program` can deliberately wait for one key from the full ADAM
keyboard:

```basic
u8 KeyCode = 0
u8 KeyStatus = 255

KeyCode = await key status KeyStatus
```

`KeyCode = await key` is the short form when the program does not need an EOS
status. Adding `status KeyStatus` returns `0` on success and `1` on failure.
This is a blocking EOS `$FC6C` read: execution stops until the keyboard supplies
a character or EOS reports an error. `KeyCode` receives the EOS character code;
on failure it receives zero. `await key` states the blocking behavior directly;
the earlier experimental `get key into ...` and `adam read key into ...` forms
were removed rather than carried as permanent aliases.

Games and other continuously updating programs can use the explicit asynchronous
form instead:

```basic
u8 KeyRequest = 0
u8 KeyCode = 0
u8 KeyStatus = 255

key reset status KeyStatus
KeyRequest = key start status KeyStatus

MainLoop:
KeyCode = key poll KeyRequest status KeyStatus
if KeyStatus = 1 goto KeepUpdating
' KeyStatus 0: KeyCode is ready. KeyStatus 2: EOS reported an error.

KeepUpdating:
' Update the game, then poll again on a later iteration.
goto MainLoop
```

`key reset` calls EOS `$FC93` to release keyboard lock/modifier state.
`start` stores the EOS request token. `poll` returns status `0` with a character,
`1` while pending, or `2` on an EOS completion error. It never waits for the key.
The status on `key reset` and `key start` is optional; `key poll` requires it
because pending is a normal result that must be distinguished from completion.

## Native ADAM printer

Native EOS projects can send text or one byte to the standard AdamNet printer:

```basic
u8 PrintStatus = 255
u8 Character = 13

print "SCORE: 9000" to printer status PrintStatus
print Character to printer
```

The string form accepts a compile-time literal. The byte form accepts an Amy
byte expression. EOS `$FC66` targets AdamNet device `$02` and handles the
printer-busy retry internally. The optional status is `0` when every character
was accepted and `1` on failure. `print` does not append a carriage return;
send byte `13` explicitly when one is required. This command is rejected for
OS7 cartridge targets rather than silently changing screen output semantics.

## Native ADAM serial interfaces

Select one interface in `project.amy.json` with `target.hardware`:
`"adamlink"`, `"eve-serial"`, or `"micro-serial"`. The Amy source then stays
independent of its port addresses:

```basic
u8 Ready = 0
u8 Byte = 0
u8 Connected = 0
u8 Present = 0

Present = serial present
Ready = serial readable
if Ready then Byte = serial read
Ready = serial writable
if Ready then serial write Byte
Connected = serial carrier
```

All operations are non-blocking. `serial present` reports `0` when the
selected interface status port behaves as an open bus (`$FF`), allowing one
binary to fail safely when its declared optional hardware is absent.
`serial readable` and `serial writable`
normalize the selected UART status to `0` or `1`; `serial read` and
`serial write` transfer one byte. `serial carrier` is available for AdamLink
and Eve/Orphanware through the SCN2651 DCD flag. For Micro Innovations it
reads the MIB3 SCN2681 input port `$1D`, where modem Carrier Detect is bit 5.
Serial syntax is restricted to ADAM targets and requires an explicit hardware declaration.
Amy deliberately keeps protocols above these non-blocking byte operations.
GearColeco can nevertheless provide deterministic Hayes responses for testing,
and real AdamLink III XMODEM send/receive, retry, cancellation, timeout, and
in-flight save-state restoration are verified. Baud and framing configuration
remain hardware-profile work rather than implicit behavior of `serial write`.

The CLI can place parameterless subs in switchable banks of a single source.
Declare the cartridge size with `bank rom` or select
`--target colecovision-megacart` when compiling.

```amy
bank rom 64
MarkReady
loop forever

sub MarkReady in bank 2:
  poke($7280, 1)
end sub
```

Calling `MarkReady` from fixed code selects logical bank 2, calls the sub,
and restores the caller's bank on return. Calls between subs in the same
switchable bank stay in that bank. Use stack locals or explicit `peek` and
`poke` for shared RAM. Each bank is compiled as its own Amy module, so fixed
globals, fixed sub calls, calls into another switchable bank from a banked
sub, parameters, and bank switching from a vblank handler are unsupported.
Declare banked subs outside compile-time conditionals. The CLI writes
bank-qualified debugger symbols and emits the fixed assembly when asked for
`--asm`.

Use `project.amy.json` switchable-bank outputs for separate Amy modules, ASM,
or binary assets. The bare `bank n` section boundary remains reserved.

For a monolithic ColecoVision build with a hand-managed ROM layout, the
`AMY_ROM_DATA_HERE:` label in an inline ASM block places the compiler's text literals
and native ROM data at that point. Use it once, in non-executed space such as the
end of the fixed-bank payload before padding to the switchable window. The assembler
checks that the pool stays within $8000–$BFFF. Without an anchor, the compiler
appends the pool after the code, including in builds with no `ORG` directive.
This differs from r12.13.1 and can move text and tables into the switchable
window. Hand-managed MegaCart builds should anchor shared data in the fixed
window. Data-only inline ASM blocks can join the ROM data pool. Inline ASM
blocks that mix code and data retain their source order.

> **Banked ROM warning.** If a build places the pool at or above `$C000`
> and detects direct reads from MegaCart bank-select addresses, Studio and
> the CLI show the pool address and the placement fix. Use `--fixed-rom-data`
> in automated CLI builds to enforce the fixed-window limit even when bank
> selection uses indirect or computed addresses.

Bank-local symbols intended for another output must be declared explicitly in
the project manifest. Public names resolve automatically to Amy procedure,
function, or data labels; a missing, ambiguous, or duplicate export stops the
build:

```json
{
  "name": "LEVEL2",
  "type": "switchable-bank",
  "bank": 2,
  "exports": ["DrawLevel", "LevelMap"],
  "sources": [{ "path": "banks/level2.amy", "kind": "amy" }]
}
```

This creates qualified link-map entries such as `bank:2:DrawLevel`; it does not
make an ordinary direct call across banks. A fixed-bank program can call an
exported no-argument Amy `sub` safely and explicitly:

```amy
bank rom 128
call bank 2, DrawLevel
```

Amy records the import, resolves it only against bank 2's explicit exports,
generates a fixed-bank trampoline, selects bank 2, calls the resolved address,
then restores the previously active bank. Parameters, functions, and implicit
cross-bank references remain rejected until their ABI and return-value rules
are implemented. This distinction prevents an inactive `$C000` window from
being mistaken for a normal globally linked symbol.

Compressed data can remain in a switchable bank and be expanded directly to
VRAM without first occupying RAM:

```amy
bank rom 128
decompress zx0 LevelPicture from bank 3 to vram.pattern
```

`LevelPicture` must be listed in bank 3's `exports`. Amy resolves it as banked
`data`, selects bank 3, passes its address to the normal ZX0-to-VRAM routine,
and restores the previously active bank. The same explicit codec names and
VRAM destinations supported by ordinary `decompress` are accepted. A data
export cannot be used by `call bank`, and a procedure export cannot be used as
compressed data; both mistakes fail during linking.

Raw exported data can be copied directly from a bank to VRAM when compression
is unnecessary or undesirable:

```amy
copy LevelMap from bank 2 count 768 to vram.name
```

The count may use the same constant or byte/word variable forms as an ordinary
VRAM copy. Amy keeps the shared copy routine in the fixed bank, loads the
exported source address only after selecting bank 2, and restores the caller's
bank when the transfer is complete.

The destination may instead be an Amy byte array when the game needs mutable
data in RAM:

```amy
u8 LevelBuffer[768]
copy LevelMap from bank 2 count 768 to LevelBuffer
```

Constant counts larger than the destination are rejected. A calculated byte or
word count is accepted under the same caller-owned bounds contract as ordinary
Amy buffer copies. The transfer uses `LDIR` while the selected bank is visible,
then restores the previous bank.

## FujiNet network

A [FujiNet](https://fujinet.online/) gives a program network channels (HTTP,
HTTPS, TCP, TNFS and the other FujiNet protocols), JSON parsing, app keys
saved on the FujiNet's SD card, a clock and adapter information. Declare it in
`project.amy.json` with `target.hardware: ["fujinet"]`, or pass
`--hardware fujinet` to `amyc`. The same source builds for two targets:

| Target | How Amy reaches the FujiNet |
|---|---|
| `colecovision-cartridge` | The FujiNet-ColecoVision cartridge's mailbox at `$F800-$FFFF` |
| `adam-native-program`, OS7+EOS hybrid (`adam-os7-eos-drivers`) | AdamNet devices N1 `$09`, N2 `$0A`, Fuji `$0F` and clock `$03` |

```basic
appkey creator $A3A5 app 1

u8 Present = 0
u8 S = 0
u8 Got = 0
u8 Page[64]
u8 Url[48]
FujiNetStatus Info
FujiNetTime Clock

Present = fujinet present
network open 1 "N:HTTPS://example.com/data.json" read status S
network open 2 Url read write translate crlf status S
network status 1 as Info status S
Got = network read 1 into Page status S
Got = network read 1 into Page count 16
network write 2 from Page count Got status S
network write 2 "GET / HTTP/1.0" status S
network json 1 status S
Got = network query 1 "/main/temp" into Page status S
network http mode 1 post data status S
network close 1 status S

Got = appkey read 0 into Page status S
appkey write 0 from Page count Got status S

fujinet time into Clock status S
Got = fujinet hostname into Page status S
Got = fujinet ip into Page
Got = fujinet ssid into Page
Got = fujinet version into Page
Got = fujinet mac into Page
```

Every form takes an optional trailing `status Var`: `0` success, `1` failure.
Statements and assignments also work after `if ... then`.

- `fujinet present` returns `1` when a FujiNet answers. Without one, every
  other statement returns status `1` at once and the program carries on, so one
  ROM runs on plain hardware and in Studio's emulator with the FujiNet test device set to Off.
- The unit (`1` above) is a byte expression: `1-8` on the ColecoVision
  cartridge, `1-2` on the ADAM. A constant out of range is a compile error.
- `network open` takes a string literal or a `u8` buffer. A buffer is sent
  up to its first `0` or its end, with trailing spaces trimmed, so
  `Url = "N:HTTP://" + ...` assignments work. The mode is `read` (4),
  `write` (8), `read write` (12) or `post` (13); `translate` sets the
  FujiNet's line-ending translation (default `none`).
- `network read` never waits for data. It reads what is waiting, at most the
  buffer size, the optional `count`, and 1024 bytes, and returns how many bytes
  it read. It returns `0` while nothing has arrived, and status `1` once the
  channel has ended (end of file or an error) with nothing left. A count
  destination may be `u8` or `u16`.
- `network write` sends a buffer or a string literal. Longer writes are
  split into 317-byte (cartridge) or 256-byte (ADAM) transactions.
- `network status ... as Info` fills a `FujiNetStatus` record: `Waiting`
  (`u16`), `Connected` and `Error` (the FujiNet error code: `1` OK, `136`
  end of file).
- `network json` selects the JSON parser and parses what the channel
  received. Each `network query` then copies one value into a buffer and
  returns its length. The rest of a value longer than the buffer is read and
  discarded, because leftover bytes would corrupt the next query. Trailing CR
  and LF are dropped, and a `0` follows the value when the buffer has room, so
  size buffers one byte larger than the longest value.
- `network http mode` switches an HTTP channel between `body`,
  `post data`, `set headers`, `get headers` and `collect headers`. For a
  POST: open with `post`, switch to `post data`, write the body, switch back
  to `body`, then read the reply.
- `appkey creator <1-$FFFF> app <0-$FF>` declares the ids once per program.
  Keys `0-255` hold up to 64 bytes each on the FujiNet's SD card. A key that was
  never written reads as `0` bytes with status `0`. Pick a creator id no other
  program uses.
- `fujinet time` fills a `FujiNetTime` record (`Century`, `Year`,
  `Month`, `Day`, `Hour`, `Minute`, `Second`) in the FujiNet's time zone.
- `fujinet hostname|ip|ssid|version|mac` copies one text field of the
  adapter configuration.

Blocking: an open, query or HTTP status can wait for the network, up to the
FujiNet's own 90-second timeout. An enabled NMI keeps running meanwhile, so
music and frame counters continue. FujiNet statements cannot run from `on vblank` or a scene's
`on enter`/`on frame` path: a transaction started from the NMI would interleave
with one the main program has in flight. Amy rejects any such call path.

ColecoVision cartridge image: the FujiNet cartridge keeps its mailbox live
only for an exact 32 KiB image that carries `FUJI` at `$FCFC`. With
`fujinet` hardware Amy pads the ROM with `$FF` to 32768 bytes and adds the
claim, so the program must end below `$F800` (30 KiB). The build fails with
the overshoot when it does not. On hardware every access to `$8000-$FFFF` is a
cartridge access, so Amy also rejects MegaCart targets and bank statements,
constant `poke` addresses from `$8000`, and constant `peek` addresses from
`$F800`. Inline ASM must follow the same rule.

ADAM: the FujiNet statements need EOS's AdamNet device table, so they require
an EOS memory profile (native or OS7+EOS hybrid). An ADAM build reserves a
267-byte packet buffer in user RAM, but only when it uses a FujiNet statement.

## Super Game Module AY sound

For the module's memory see [Super Game Module RAM](#super-game-module-ram).

A project that declares `target.hardware: ["sgm1"]` gains the `sgm-ay`,
`sgm-ram-upper`, and `sgm-ram-lower` capabilities. The New Project dialog can
create this configuration as **ColecoVision + SGM**. MegaCart projects may add
the same hardware declaration; MegaCart banking and SGM are independent.

The first AY-3-8910 commands expose all chip registers without imposing a music
format:

```basic
u8 Envelope = 10
u8 PortValue = 0

ay write 0, $40
ay write 1, 1
ay write 7, $3E
ay write 8, Envelope
ay read 14, PortValue
ay mute
```

`ay write Register, Value` accepts byte expressions. `ay read Register, Value`
stores a register read in a byte destination. `ay mute` writes zero to volume
registers 8, 9, and 10. These commands use the SGM ports `$50` (register), `$51`
(write), and `$52` (read), and are rejected when the project does not declare
SGM hardware. Existing PSG, BIOS sound, Tiny Sound, and VoxPCM commands retain
their original SN76489 behavior.

### Friendly AY statements

The same chip can be driven without register numbers. Channels are 0, 1 and 2
(A, B and C on the chip) and must be constants.

```basic
ay mute
ay mix tone 3 noise 4       ' channels 0 and 1 play tone, channel 2 plays noise
ay tone 0, hz 440           ' constant frequency, converted at compile time
ay tone 1, Period           ' or a 16-bit period, 1 to 4095
ay volume 0, 12             ' 0 silent, 15 loudest
ay noise 17                 ' 0 (hiss) to 31 (rumble)
ay envelope 0, 6000         ' shape, period
ay volume 1, 16             ' 16 = follow the envelope
```

| Statement | Effect |
|---|---|
| `ay tone Channel, Period` | Tone period, 1 to 4095. Period = 111861 / hertz |
| `ay tone Channel, hz Frequency` | Constant frequency, 28 Hz and up; the compiler computes the period |
| `ay volume Channel, Level` | 0 to 15, or 16 to follow the envelope. Unlike `psg volume`, a higher number is louder |
| `ay noise Period` | Noise period, 0 to 31 |
| `ay mix tone Mask noise Mask` | Which channels sound: add 1, 2 and 4 for channels 0, 1 and 2. Constant masks; the compiler handles the chip's inverted bits |
| `ay envelope Shape, Period` | Starts the envelope. Shape 0 fades out once, 8 repeats a falling sawtooth, 12 a rising one, 14 a triangle. Period is 16-bit; a larger number is slower |

Each statement compiles to inline port writes, the same code as the matching
`ay write` lines, with no runtime routine. A tone is heard only when its channel
is enabled in `ay mix` and its volume is above 0.

## Super Game Module RAM

One line gives a program the module's memory:

```basic
memory "colecovision-sgm"

u8 Map[8192]
u16 Scores[100]
```

- Program variables move to `$2000-$6FFF`: 20,480 bytes instead of about 900.
- OS7, the stack and the Amy runtime keep their usual addresses at `$7000` and
  above, so BIOS calls, sprites, sound and controllers work unchanged.
- The line also enables the AY statements; no project setting is needed. The
  New Project dialog's **ColecoVision + Super Game Module** template starts with it.
- `if defined AMY_HAS_SGM_RAM` lets shared source adapt.

What the compiler adds at the cartridge entry point (155 bytes):

1. It turns the VDP interrupt off and copies the console's 1 KB of RAM into the
   module, so the OS7 variables set up by the BIOS survive the switch.
2. It maps the module's RAM with port `$53`.
3. It checks that the RAM answers. On a console without the module it restores
   the console's own RAM, shows **THIS GAME NEEDS THE SUPER GAME MODULE**, and
   stops, instead of running with missing memory.

Limits of this first version:

- The BIOS stays mapped. The module's lower 8 KB (`$0000-$1FFF`, port `$7F`)
  is not used, because Amy programs rely on OS7.
- Tested with the `colecovision-cartridge` and `colecovision-megacart` targets.
  MegaCart banking and module RAM are independent. FujiNet targets are untested.
- Variables are cleared at start, which takes about a tenth of a second for
  the whole window.
- On an ADAM the same addresses are the computer's own RAM, so the program
  runs without a module.
