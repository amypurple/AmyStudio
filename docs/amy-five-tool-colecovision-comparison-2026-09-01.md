# ColecoVision development: eight-solution comparison

Updated: 2026-11-06

## Method

This comparison separates four kinds of evidence:

- **Runtime verified**: compiled for ColecoVision and checked in an emulator or self-test.
- **Build verified**: the ColecoVision source, header, library, or generated assembly was inspected.
- **Documented**: claimed by the tool's official documentation, but not yet measured here.
- **Unverified**: available somewhere in the wider tool, but not proven for ColecoVision.

Amy Studio combines a language and IDE; the others are mainly compilers or C kits. IDE-only
features are listed separately from language capabilities.

## The eight toolchains and ASM baseline

| Solution | Primary approach | ColecoVision position |
|---|---|---|
| Amy Studio | ColecoVision-first Amy language and browser IDE | Stock 1 KB RAM cartridge target, with optional hardware simulation in the debugger |
| CVBasic | Portable integer BASIC cross-compiler | Mature native target; optional MegaCart and SGM support |
| z88dk `+coleco` | General Z80 C toolchain | C compiler, assembler, linker, libraries, and app packaging |
| ugBASIC | Portable retro BASIC compiler | Declared target with common high-level multimedia vocabulary |
| devkitSMS + `SGlib_CV` | SDCC C plus compact game libraries | ColecoVision adaptation of the SG/SMS development workflow |
| PVColLib | ColecoVision-focused SDCC C library and devkit | Native VDP, controller, sprite, sound, music, and compression APIs |
| NewColeco | Historical SDCC C, `CRTCV`, `CVLIB`, and GETPUT 1.1 | Amy's pre-Studio ColecoVision workflow and direct ancestor of current techniques |
| PkK's devkit | Philipp Klaus Krause's ColecoVision SDCC C devkit, using the `libcv` / `libcvu` libraries | Small link-only runtime with native graphics, input, sprites, and RLE+Huffman assets |

## Reproducible six-sample ROM suite

The suite builds six runnable programs with all eight toolchains, plus matched Pure ASM baselines:

1. a visible Hello World;
2. the Warrior Graphics II bitmap picture;
3. a visual controller monitor;
4. an animated, controller-driven three-color metasprite;
5. a deterministic six-actor gameplay state update;
6. a Graphics II star field and six animated 3x2 tile ships.

A **metasprite** combines hardware sprites into one actor. This test overlaps three 16x16 layers
(white, yellow, black), below the four-sprites-per-scanline limit.

The current evidence package contains 62 complete, runtime-verified ROMs, grouped under
`build/competition` and packaged with their sources and measurements.
`tools/report-five-tool-sample-sizes.ps1` records occupied sizes; dedicated GearColeco tests verify
the bitmap, controller, metasprite, and deterministic state-update oracles.

### Validated optimization settings

| Solution | Setting used | Observation |
|---|---|---|
| Amy Studio | Experimental | All six runtime oracles pass; current sizes include VDP-safe NMI deferral |
| CVBasic `main` `e84bf978` (2026-11-05) | Normal compiler; TMSColor `-z -p2` for Bitmap | All six rebuilt and runtime-validated; Pletter is used for its bitmap |
| z88dk nightly `27053-e39d151a79-20261115` | zsdcc size profile; direct `cputs`; classic backend + ZX0 for Bitmap | All six rebuilt; five sizes are stable and State Update saves 5 bytes while retaining checksum 1478 |
| ugBASIC validated per-sample builds | Smallest retained runtime-valid result per sample; `DEFINE BIOS ALLOWED` where beneficial; `PRINT RAW`; MSC1 bitmap compression | Sources and compiler revisions may differ by sample, as with per-sample SDCC allocator settings; every ranked ROM must pass its dedicated oracle |
| devkitSMS `88247a73` (2026-12-05) / SDCC 4.5.0 | `--opt-code-size`, 100,000 or 500,000 nodes | Fixture adapter for SGlib API changes, all six runtime checks pass |
| PVColLib 1.6.0 / bundled SDCC | `--opt-code-size`; best validated per-sample node budget from 5,000 through 500,000 | Official ABI retained; linked only referenced library modules |
| NewColeco / SDCC 2.9.0 | `--std-c99`; original prebuilt libraries plus historical DAN2 | Historical stack ABI required; the exact DAN2 bitmap is 626 bytes smaller than its GETPUT MDKRLE baseline |
| PkK's devkit / SDCC 4.5 | `--opt-code-size`; best validated per-sample node budget from 10,000 through 500,000 | Its `libcv` / `libcvu` libraries link only referenced modules; incompatible modern-SDCC graphical builds were rejected |

These are the most size-oriented **native settings validated in this study**, not claims about
every release or project configuration. No other toolchain passed through Amy's optimizer or MDL.
Experimental serves this size test; Balanced remains Amy's default.

SDCC allocator searches are non-monotonic, so devkitSMS, PVColLib, PkK/libcv and z88dk use the
smallest runtime-valid result per sample rather than one arbitrary global node budget. Builds that
were smaller but changed VRAM, framebuffer, state, animation, or ABI behavior were rejected. The
PVColLib and NewColeco controller fixtures set transparent glyph backgrounds (`$F0`) so the same
changing VDP backdrop remains visible; this presentation-only source normalization changes neither
controller logic nor occupied size. ugBASIC 1.18.2 and `DEFINE BIOS ALLOWED` were rebuilt locally
from the same six sources. The portable build occupies 22,997 bytes and the BIOS-assisted build
22,000 bytes; the latter also fails the metasprite timing and coherent tile-frame oracles. Neither
replaces the validated per-sample ranked row. The upstream 18,966-byte announcement is retained as
a non-ranked result because its six source formulations and runtime proofs were not supplied and do
not match this behavior-equivalent corpus.

ugBASIC source settings were re-audited across retained builds. Each row now selects the smallest
reproducible result that passes that sample's runtime oracle; this deliberately permits a more compact
equivalent BASIC formulation and `DEFINE BIOS ALLOWED` where it helps. The compact Hello and bitmap
come from upstream `04ce31b21`; Controller uses the corrected portable 1.18.2 build; Metasprite
retains the smaller proven `2db87ebd` build; State Update and Tile Animation use the corrected 1.18.2 BIOS build. All programs use
`DEFINE DEFAULT TYPE BYTE`; text fixtures use `PRINT RAW`; Controller tests its byte-valued keypad
result directly with `IF k`; Warrior uses native `EXACT COMPRESSED` MSC1 data. The selected build
occupied 20,022 bytes on the original six fixtures, but the corrected metasprite oracle rejected
that revision's 3,295-byte ROM for incoherent frame updates. Replacing six independently managed
sprites with ugBASIC's native `CSPRITE` grouping makes every rendered frame coherent and reduces
the row to 2,883 bytes. Rechecking every controller direction exposed an incorrect ugBASIC bit
order in both the upstream compact sample and the previously retained ROM. The corrected portable
build passes neutral, keypad, FIRE, and all four directions at 1,905 bytes. The corrected best-valid
six-sample total in that earlier audit was 18,055 bytes.
All published ROMs are retained in the evidence archive with SHA-256 hashes.

### December 20 SDK refresh

December 20 SDK refresh. devkitSMS 88247a73 passes all six fixtures with SDCC 4.5.0 and a fixture-side API adapter. The previous 561bc2cb sizes were reproduced with that same compiler. The adapter replaces SG_VRAMmemcpy_brief with SG_VRAMmemcpy and routes backdrop writes to SG_VDPwrite. ugBASIC 5ce4351ea incorporates the ColecoVision BIOS joystick fix credited upstream to Amy Studio / NewColeco. The Linux-hosted rebuild supplies five ranked rows. The controller uses portable mode because the BIOS-mode keypad check fails. Both new tile ROMs show mixed ship frames, so the verified 1,763-byte tile ROM stays in the table.

Evidence: [December 20 SDK benchmark inputs and ROMs](https://amypurple.github.io/AmyStudio/downloads/colecovision-sdk-refresh-2026-12-20.zip). [devkitSMS changes](https://github.com/sverx/devkitSMS/compare/561bc2cb...88247a73) and [ugBASIC joystick fix](https://github.com/spotlessmind1975/ugbasic/commit/eb3aef37c).

### Real occupied size, excluding cartridge padding

| Sample | Pure ASM* | Amy Studio | devkitSMS | NewColeco | PkK's devkit | PVColLib | CVBasic | ugBASIC | z88dk |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Hello World | **184** | 218 | 581 | 795 | 1,001 | 1,106 | 816 | 781 | 1,980 |
| Warrior bitmap | 3,066 | **2,950** | 3,843 | 3,643 | 4,682 | 4,525 | 4,313 | 7,040 | 4,976 |
| Controller Visual | **264** | 588 | 621 | 932 | 812 | 1,194 | 1,086 | 1,382 | 2,272 |
| Sprite Metasprite | **482** | 831 | 1,068 | 1,166 | 1,413 | 1,201 | 1,261 | 2,335 | 2,492 |
| Gameplay State Update* | **508** | 1,138 | 1,166 | 1,253 | 1,225 | 1,229 | 1,890 | 3,507 | 2,667 |
| Tile Animation | **761** | 1,082 | 1,164 | 1,376 | 1,627 | 1,516 | 2,332 | 1,763 | 2,729 |
| **Six-sample total*** | **5,265** | **6,807** | **8,443** | **9,165** | **10,760** | **10,771** | **11,698** | **16,808** | **17,116** |

The Amy Studio column uses the built-in examples rebuilt in Balanced mode. The Pro Tile Animation startup shares its Graphics II uploads across all three thirds and places the same stars from a table. The 1,082-byte ROM is 68 bytes smaller than the previous build. Both matched VRAM and framebuffer for 300 frames each in NTSC and PAL. Warrior uses direct UPKR. The current Balanced rebuild is 2,950 bytes, 44 bytes smaller than the winning ROM in the original codec sweep. The sweep checked 21 builds, including the raw baseline and alternate decoder setups, against both 6,144-byte VRAM tables and the ZX0 framebuffer. UPKR uses 322 bytes of aligned decoder workspace. The rebuild matched the published UPKR ROM and ZX0 image in GearColeco with zero dropped VDP accesses. UPKR first displayed the picture on frame 372 in NTSC and 312 in PAL. The Warrior codec evidence ZIP includes the sources, ROMs and results. The historical evidence ZIP retains
the separately measured 3,203-byte AMYZ variant and older Amy Studio ROMs.

`*` Pure ASM is a lower-level diagnostic baseline; its State Update omits Amy Studio's status display.

Measured bitmap baselines: z88dk RAW 14,293 bytes, MDKRLE 5,911, ZX7 5,115, and ZX0 4,976;
NewColeco GETPUT/MDKRLE 4,269 and DAN2 3,643. All reproduce both VRAM tables and 49,152 pixels.
The 7,040-byte ugBASIC Warrior uses native `BITMAP ENABLE(16)`, `CLS BLACK`,
`LOAD IMAGE ... EXACT COMPRESSED`, and `PUT IMAGE`. The oracle finds 450 Pattern-byte and 1,322
Color-byte differences caused by equivalent foreground/background encodings, while all 49,152
rendered pixels match. The MSC1 direct-to-VRAM result is pixel-exact.

Legacy payloads are MDKRLE 3,687, DAN1 2,903, DAN2 2,897, and DAN3 2,891 bytes. DAN2 stays linked:
DAN3 saves six payload bytes before decoder cost, while DAN2 is validated end to end.

`Occupied` includes header, runtime, code, and data, but excludes cartridge padding. Sources are:
assembled length (Amy), `ROM_END-$8000` (CVBasic), unpadded binary (z88dk), generated `code_user`
ROM section (ugBASIC), Intel HEX span above `$8000` (devkitSMS/PVColLib), and complete linked binary (NewColeco).

ugBASIC uses the smallest retained runtime-valid build for each sample rather than forcing one
compiler revision to represent unrelated workloads. Its original independently managed metasprite
fails the corrected dynamic oracle because sprite layers can come from different frames. The ranked
source uses native `CSPRITE` groups and occupies 2,335 bytes; the oracle compares
final rendered pixels so equivalent covered-mask removal is accepted without weakening the coherent-
frame requirement. Occupied size uses the linker's exclusive `__code_user_tail` where available;
reserved RAM and cartridge padding remain excluded.

### Runtime and comparability verdict

| Sample | Runtime result | Verdict |
|---|---|---|
| Hello World | Nine ROMs complete 180 GearColeco frames | Stable startup |
| Warrior bitmap | Nine pipelines reproduce the 256x192 image | All ranked framebuffers are pixel-exact; equivalent PATTERN/COLOR encodings are allowed |
| Controller Visual | Nine pass injected neutral, keypad, FIRE, four-direction, and release states | ugBASIC's `JOY(0)` Coleco order is UP `$01`, RIGHT `$02`, DOWN `$04`, LEFT `$08`, FIRE `$40` |
| Sprite Metasprite | Nine pass the same controller-driven dynamic oracle; ugBASIC uses native `CSPRITE` groups | Movement, bounds, animation, and coherent rendered layers, colors, and priority |
| Gameplay State Update | Nine match world state 1, 13 collisions, score 425, checksum 1478 | Exact deterministic oracle |
| Tile Animation | Nine continuously animate shared patterns and six 3x2 Name Table frames | Exact VRAM tables, no stray ship tiles, animation continues after 100 frames |

The State Update row is behavior-validated but not yet a strict code-size comparison: Amy Studio
also draws a title, progress text, score, and checksum. The NewColeco, PVColLib, and PkK/libcv
fixtures share the same C engine and run it without equivalent display output. Their sizes remain
evidence artifacts, not a code-generator ranking, until matched headless and visible variants are
built. Amy's verified headless engine is 817 bytes, smaller than NewColeco (1,253), PkK/libcv
(1,291), and PVColLib (1,308).

PVColLib and NewColeco use `$F0` transparent-background text so VDP R7 changes remain visible;
controller logic and occupied size are unchanged.

### BIOS-assisted pure Z80 assembly baseline

Amy Bienvenu published this TNIASM-style `HELLO WORLD!` tutorial on AtariAge in 2010 under the
name Daniel Bienvenu; she is also the author of NewColeco. Amy's assembler builds it without
optimization, and GearColeco verifies the exact twelve Name Table bytes after BIOS startup. The
program occupies **184 bytes**, measured by `tools/test-pure-asm-hello.mjs`.

The historical listing is compact because it reuses the BIOS font and VDP routines. Matching
hand-written ASM implementations now exist for all six fixtures, use the same assets and observable
behavior allowed to Amy Studio, and pass their GearColeco runtime oracles.

| Sample | Pure ASM | Amy Studio | ASM difference |
|---|---:|---:|---:|
| Hello World | 184 | 218 | -34 |
| Warrior bitmap | 3,066 | 2,950 | +116 |
| Controller Visual | 264 | 588 | -324 |
| Sprite Metasprite | 482 | 831 | -349 |
| Gameplay State Update | 508 | 1,138 | -630 |
| Tile Animation | 761 | 1,082 | -321 |
| **Six-sample total** | **5,265** | **6,807** | **-1,542** |

The controller fixture originally occupied 297 bytes using BIOS `CONT_SCAN`, cartridge-side
decoding, and a 16-byte keypad table. The optimized 264-byte version calls BIOS `DECODER` once for
joystick/left FIRE and once for keypad/right FIRE, removes the lookup table, and stores only the
final display color. It passes neutral, keypad, held direction, FIRE, and release tests. BIOS
`POLLER` remains useful when its two-sample debounce is required, but its 12-byte result contract
and 83-91 executed BIOS instructions per call are not a free size optimization; one `DECODER`
segment takes 29 instructions.

The ASM total is a lower-level baseline, not evidence that assembly is universally preferable.
It measures the price of language/runtime convenience and identifies concrete optimization
opportunities. The State Update caveat still applies: its ASM fixture validates the complete
headless state workload but does not reproduce Amy's extra status display.

Native bitmap paths are Amy/z88dk ZX0, CVBasic Pletter, ugBASIC MSC1 resources, devkitSMS aPLib,
PVColLib RLE, PkK's devkit using `libcv` RLE+Huffman, and NewColeco DAN2. All framebuffers are exact despite equivalent internal table
encodings. PVColLib Pletter failed VRAM validation and is excluded.

For z88dk, MDKRLE reaches VRAM at frame 93, ZX0 at 132, and ZX7 at 138. ZX0 saves 935 bytes versus
MDKRLE and 139 versus ZX7; MDKRLE is faster. A transplanted SMS aPLib path failed and is excluded;
native devkitSMS aPLib remains exact with frame interrupts disabled during decompression.

The target-specific ugBASIC RGB palette removes avoidable nearest-color errors. Its current
full-screen Warrior framebuffer is pixel-exact even though the internal tables use equivalent encodings.

### Graphics II bitmap compression corpus

The corpus contains 42 unique pictures. Each is 12,288 RAW bytes (6,144 Pattern + 6,144 Color). All 756 measured codec streams round-trip exactly. Ratios exclude decoder code because one routine can serve many assets.

The place columns rank each picture by first-use ROM cost: payload plus one linked decoder. RAM requirements remain separate. UPKR uses Claude's independently validated 221-byte small VRAM decoder, now integrated in Amy Studio. An asterisk marks UPKR (322 aligned temporary RAM bytes) and Exomizer 2 (156 aligned temporary RAM bytes); the other ranked codecs do not require an equivalent large decode buffer.

| Rank | Codec | Total bytes | Average ratio | Median ratio | 1st | 2nd | 3rd | 4th | 5th | 6th |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | UPKR* | 147,150 | 28.51% | 20.98% | 42 | 0 | 0 | 0 | 0 | 0 |
| 2 | Exomizer 2* | 161,374 | 31.27% | 23.43% | 0 | 10 | 11 | 12 | 2 | 3 |
| 3 | AMYZ | 161,778 | 31.35% | 22.97% | 0 | 26 | 16 | 0 | 0 | 0 |
| 4 | ZX0 | 166,556 | 32.27% | 23.63% | 0 | 6 | 15 | 18 | 1 | 2 |
| 5 | DAN2 | 166,923 | 32.34% | 23.99% | 0 | 0 | 0 | 0 | 7 | 13 |
| 6 | DAN3 | 167,186 | 32.39% | 23.99% | 0 | 0 | 0 | 0 | 16 | 5 |
| 7 | DAN1 | 167,240 | 32.41% | 24.04% | 0 | 0 | 0 | 3 | 4 | 9 |
| 8 | MegaLZ | 171,016 | 33.14% | 24.66% | 0 | 0 | 0 | 0 | 1 | 1 |
| 9 | aPLib Compact | 171,484 | 33.23% | 24.52% | 0 | 0 | 0 | 0 | 0 | 0 |
| 10 | Pletter | 171,751 | 33.28% | 24.80% | 0 | 0 | 0 | 0 | 0 | 0 |
| 11 | ZX7 | 171,788 | 33.29% | 24.77% | 0 | 0 | 0 | 0 | 2 | 9 |
| 12 | BitBuster | 172,941 | 33.51% | 24.94% | 0 | 0 | 0 | 0 | 0 | 0 |
| 13 | ZX1 | 176,562 | 34.21% | 24.98% | 0 | 0 | 0 | 4 | 5 | 0 |
| 14 | ZX2 | 177,582 | 34.41% | 25.40% | 0 | 0 | 0 | 5 | 4 | 0 |
| 15 | LZF | 193,412 | 37.48% | 28.36% | 0 | 0 | 0 | 0 | 0 | 0 |
| 16 | Nibble | 214,555 | 41.57% | 35.48% | 0 | 0 | 0 | 0 | 0 | 0 |
| 17 | MDK-RLE | 253,859 | 49.19% | 42.52% | 0 | 0 | 0 | 0 | 0 | 0 |
| 18 | MSC1 | 259,023 | 50.19% | 45.63% | 0 | 0 | 0 | 0 | 0 | 0 |

The three website representatives are selected mechanically from each picture's best payload ratio:

| Role | Picture | Best ratio |
|---|---|---:|
| most compressible | ROM File Edition | 6.27% |
| median | Cake | 21.26% |
| least compressible | Mona Lisa | 67.32% |

The PDF shows every converted image. Complete per-picture ratios, decoder sizes, first-use totals, and exact source values are in `competition/benchmarks/compression/bitmap-codec-ratios.csv`, `bitmap-codec-aggregate.csv`, and `bitmap-codec-first-use.csv`.
### Observations supported by this suite

- Amy produces the smallest measured ROM for Hello, Controller, and this exact bitmap fixture
  (3,203 versus CVBasic's 4,313 bytes for the bitmap).
- Portable C/BASIC runtimes add visible fixed cost, but complete games may scale differently.
- Cartridge length includes packaging; a padded 32 KB file is not necessarily a 32 KB program.
- Smaller results count only after runtime validation; this finite suite cannot establish a
  universal winner.
- RAM, worst-frame cycles, build latency, sound, sprite pressure, and gameplay remain separate tests.

## Preliminary capability matrix

Legend: **Yes** = verified or explicit target support; **Partial** = manual or narrower support;
**Pending** = must still be proven specifically on ColecoVision.
`*` marks a benchmark adaptation written here, not a native ColecoVision
direct-to-VRAM path supplied by that solution.

This compact matrix covers six current general-purpose toolchains. NewColeco and PkK's devkit are
documented separately below from their measured fixtures and inspected APIs.

| Capability | Amy Studio | CVBasic | z88dk | ugBASIC | devkitSMS / SGlib_CV | PVColLib |
|---|---|---|---|---|---|---|
| 8/16-bit integers | Yes | Yes | Yes | Documented | Yes, through SDCC | Yes, through SDCC |
| 32-bit integers | Yes, runtime tested | No native BASIC type | Yes | Documented; target cost pending | Yes, through SDCC | Yes, through SDCC |
| Fixed-point | Yes, 8.8 and 16.16 | No | Library/manual | Documented; target proof pending | Manual C/library code | Manual C/library code |
| Records/structures | Yes | No | Yes | Documented custom types | Yes | Yes |
| 2D arrays | Yes | No native 2D syntax | Yes | Documented | Yes | Yes |
| RAM overlays | Yes, first-class | Manual | C union/manual layout | Pending | C union/manual layout | C union/manual layout |
| Functions with values and returns | Yes | Limited BASIC procedures/DEF FN | Yes | Yes | Yes | Yes |
| Inline Z80 assembly | Yes | Yes | Yes | Documented | Yes | Yes |
| TMS9918 screen and tile operations | Yes | Yes | Yes | Yes, target proof incomplete | Yes | Yes |
| Hardware sprite API | Yes | Yes | Low-level/library | Yes, exact target surface pending | Yes | Yes, 32-entry SAT |
| Four-sprite scanline mitigation | Yes, stable ranges and flicker | Yes, sprite flicker | Manual | Pending | Manual/library-dependent | Yes, NMI sprite swapping |
| Keypad | Yes | Yes | Library/manual | Pending | Yes/target library | Yes, both ports |
| Spinner / Roller Controller | Yes | Yes | Not confirmed | Pending | Not confirmed | Yes, both ports |
| Held, pressed, and released input | Yes | Held; edges are manual | Manual | Manual edges over `JOY` | Yes, computed from NMI snapshots | Manual edges over NMI snapshots |
| Coleco PSG sound and voice | BIOS tables, Tiny Sound, DSOUND, VoxPCM, and SP0256 Lundy/EVE modules | Sound/music commands | Sound libraries | Sound commands, target proof pending | PSGlib_CV | BIOS-style sound tables and sequenced music |
| Compression | Eighteen measured codecs with integrated direct-to-VRAM runtimes, including AMYZ and UPKR | Pletter | RAM APIs; ZX0*, ZX1*, ZX2*, and ZX7* benchmark VRAM ports | Resource conversion; RAM-oriented compression | ZX7 and aPLib | RLE, Pletter, DAN1/2/3 |
| ROM banking | Verified 64/128 KB MegaCart images and `bank select`; arbitrary banked Amy linking remains open | Yes | Yes | Pending | SMS workflow has banking; CV support pending | MegaCart tools and examples |
| Source-level Coleco debugger | Integrated | External emulator | External debugger/emulator | External or IDE-dependent | External debugger/emulator | External debugger/emulator |
| Rewind, breakpoints, VRAM/RAM inspection | Integrated | External | External | External | External | External |
| Graphics editors and project assets | Integrated bitmap, tile, sprite, frame, tilemap, and composite editors | Separate tools | Separate tools | Conversion-oriented IDE/tools | Separate asset tools | `gfx2col` and separate asset tools |
| Automated ROM behavior tests | Integrated project pipeline | Not supplied as one system | Can be assembled manually | Not established | Not established | Not established |

## Detailed language and runtime evidence

### Data model

| Area | Amy Studio | CVBasic | z88dk | ugBASIC | devkitSMS | PVColLib |
|---|---|---|---|---|---|---|
| Integer widths | Explicit signed/unsigned 8/16/32 | 8/16, signed or unsigned | C 8/16/32 | Backend defines signed/unsigned 8/16/32 | SDCC C 8/16/32 | SDCC C 8/16/32 |
| Fractional math | `fixed`, `ufixed`, `fixed32`, `fp5` | None | C/library float and fixed libraries | `VT_FLOAT` exists; Coleco cost pending | SDCC float/manual fixed | SDCC float/manual fixed |
| Decimal scores | Packed BCD 1-12 digits | Manual | Manual/library | Manual | Manual/library | Manual/library |
| Aggregates | Nested records, record arrays | None | struct/union | Typed arrays and internal resource types; user-structure surface pending | struct/union | struct/union |
| Multidimensional arrays | Primitive 2D arrays | One-dimensional only | Native C | Typed arrays; dimensional coverage pending | Native C | Native C |
| Mutually exclusive RAM | First-class overlays/scenes | Manual aliases | union/linker/manual | Banking/resource allocator; no equivalent proven | union/linker/manual | union/linker/manual |
| Dynamic strings | Deliberately fixed-buffer oriented | Mostly literals/printing | C strings and allocation libraries | First-class strings | C strings; risky in 1 KB RAM | C strings; risky in 1 KB RAM |

Amy's data model directly addresses stock ColecoVision game RAM through overlays and scenes. C
offers general-purpose unions and pointers but leaves lifetime analysis and debugger-aware overlay
tracking to the project. ugBASIC has a broad internal type system; its ColecoVision ROM/RAM cost
still requires fixture-specific compilation and validation.

### Control, timing, and code organization

| Area | Amy Studio | CVBasic | z88dk | ugBASIC | devkitSMS | PVColLib |
|---|---|---|---|---|---|---|
| Procedures/functions | Typed values, `ref`, returns, recursion | Procedures without value parameters; `DEF FN` expression macros | Full C | Procedures/functions documented | Full C | Full C |
| State machines | Typed zero-RAM dispatch | Manual `SELECT`/labels | Manual enum/switch/table | Manual control constructs | Manual enum/switch/table | Manual enum/switch/table |
| VBlank | `wait`, frame hooks, timers | `WAIT`, `ON FRAME` | HALT/NMI hooks/manual | `WAIT VBL`, `EVERY`, timers | `SG_waitForVBlank`, frame handler | `vdp_waitvblank`, user `nmi` hook |
| Parallel animation | Not yet first-class | Manual | Manual/interrupt | `ANIMATION`, `ANIMATE`, `MOVE`, paths and multitasking source present | Manual frame service | Manual NMI/frame service |
| Inline assembly | Amy ASM bridge | `ASM`, `CALL`, `USR` | Native inline/external ASM | Supported | SDCC inline/external ASM | SDCC inline/external ASM |

ugBASIC provides a useful reference for a future optional Amy animation service. Its broader
abstraction also illustrates costs Amy would need to measure: state variables, thread handles,
paths, delays, signals, and background-preservation storage. Amy should evaluate those ideas only
when exact RAM and cycle costs are visible and the entire service disappears when unused.

### TMS9918 graphics and sprites

| Area | Amy Studio | CVBasic | z88dk | ugBASIC | SGlib_CV | PVColLib |
|---|---|---|---|---|---|---|
| Text/tile/bitmap modes | Coleco-specific commands and editors | Modes and direct VRAM commands | Generic TMS9918/graphics libraries | TMS9918 backend and resource conversion | Tile, bitmap, VDP and VRAM functions | Text, bitmap, VDP and VRAM functions |
| Pixel/line/circle | Yes, programmer controls NMI-safe batching | Yes | Generic graphics | TMS9918 drawing backend | Pixel/bitmap helpers | Low-level VRAM/bitmap support |
| Sprites | Fields, clipping helpers, movement, editor | Define/place sprites | Low-level/library | Sprite conversion and TMS9918 operations | SAT builder, clipping, finalize/copy | 32-entry SAT, update and fast-update APIs |
| Collision | Hitboxes, tile groups, hardware status | VDP status/manual | Hardware/manual | Hardware collision/hit backend | VDP status/manual | `spr_collide` hitboxes and VDP status |
| Scanline overflow | Explicit flicker and stable priority ranges | Sprite flicker | Manual | No verified policy | Manual ordering | `spr_getentry` swaps sprites each NMI |
| Asset authoring | Integrated bitmap/tile/sprite/frame editors | Separate tools | Separate tools | Automatic image conversion | External asset tools | `gfx2col` and external tools |

Amy's lead is the complete authoring/debugging workflow and explicit TMS9918 policy. ugBASIC's
automatic modern-image conversion is substantial, while SGlib_CV offers a compact C SAT workflow.

### Controllers

| Capability | Amy Studio | CVBasic | z88dk | ugBASIC | SGlib_CV | PVColLib |
|---|---|---|---|---|---|---|
| Two directions/fire ports | Yes | Yes | `joystick(1/2)` | `JOY(0/1)` backend | NMI snapshots both ports | `joypad_1/2`, four fire bits |
| Two keypad ports | Yes | Yes | `joystick(3/4)` high byte | `SCANCODE` path; exact port behavior pending | `SG_readCVNumPad` | `keypad_1/2` |
| Pressed/released | First-class per property | Manual previous state | Manual previous state | Manual previous state | First-class status helpers | Manual previous-state comparison |
| Spinner/Roller | Yes | Yes | Not found in Coleco target | Not found yet | Not found | `spinner_1/2`, reset and enable APIs |
| Automatic minimal backend | Yes, capability selected | Runtime-integrated | Linker includes referenced routines | Deployment system includes used modules | Library/NMI input service | Linker extracts referenced modules |

### Sound and music

| Area | Amy Studio | CVBasic | z88dk | ugBASIC | devkitSMS | PVColLib |
|---|---|---|---|---|---|---|
| SN76489 tones/noise | BIOS sound tables and direct formats | `SOUND` | PSG libraries/manual ports | SN76489 backend | PSGlib_CV | BIOS-style sound tables |
| Sequenced music | BIOS format and Tiny Sound | `MUSIC`, simple/full players | External/player libraries | `MUSIC` backend | PSG streams; looping/status | NMI-serviced music sequences |
| Concurrent SFX | Coleco table areas/Tiny Sound | Channel depends on music mode | Library-dependent | Pending measurement | PSG SFX channels and frame service | Four music areas plus sound areas 5+ for SFX |
| Digital samples | DSOUND and adaptive VoxPCM, including WAV conversion and preview | No first-class support | Manual/custom | Pending | No first-class support found | No first-class support found |
| Speech hardware | SP0256-AL2 Lundy and EVE detection, state, queueing, timing, and debugger emulation | Manual I/O/custom | Manual I/O/custom | Not established | Manual I/O/custom | Manual I/O/custom |
| Authoring | Integrated table/SFX editors, two-channel Tiny Sound sequencer, MIDI capture, and WAV-to-VoxPCM workflow | Note-oriented BASIC source | External VGM/tools | Source/resource conversion | External PSG tools | External table/asset tools |

## Compression evidence

Compression must be scored as `compressed payload + linked decompressor`, with destination and
cycles. Counting a host compressor without a ColecoVision decoder is invalid.

The original sixteen integrated Amy codecs were compiled as separate Balanced ROMs and run for 180
NTSC frames in GearColeco. AMYZ adds a seventeenth accepted Amy VRAM runtime: its standalone,
tiny-table, shared-table and fast-table forms pass `test-amyz-vram-runtime.mjs`, and the published
Warrior ROM verifies all 6,144 Pattern bytes, 6,144 Color bytes and 49,152 pixels exactly. Run
`test-integrated-codec-vram-roms.mjs` and `test-five-tool-bitmap-roms.mjs` to repeat these checks.

### Direct-to-VRAM speed ranking

This benchmark measures two complete 6,144-byte Amy decompression commands (Pattern and Color)
with NMI disabled. GearColeco counts exact Z80 master-clock cycles between executable markers and
then verifies all 12,288 VRAM bytes. The samples are the mechanically selected most-compressible,
median, and least-compressible corpus pictures. Run `node tools/benchmark-codec-vram-cycles.mjs`.

| Rank | Codec | Decoder bytes | Average cycles | Observed range | NTSC frames | PAL frames |
|---:|---|---:|---:|---:|---:|---:|
| 1 | MDK-RLE | 46 | 482,565 | 455,572-507,908 | 8.08 | 6.76 |
| 2 | MSC1 | 68 | 589,077 | 567,391-624,883 | 9.86 | 8.26 |
| 3 | LZF | 117 | 2,227,834 | 1,699,108-2,499,011 | 37.30 | 31.22 |
| 4 | Nibble | 115 | 2,500,097 | 1,108,995-4,604,750 | 41.85 | 35.03 |
| 5 | BitBuster | 166 | 2,534,293 | 2,199,779-2,848,014 | 42.42 | 35.51 |
| 6 | ZX2 | 115 | 2,640,009 | 2,523,238-2,813,159 | 44.20 | 36.99 |
| 7 | ZX1 | 127 | 2,648,689 | 2,541,921-2,824,244 | 44.34 | 37.12 |
| 8 | ZX0 | 136 | 2,772,817 | 2,592,333-2,914,398 | 46.42 | 38.85 |
| 9 | aPLib Compact | 244 | 2,882,441 | 2,037,875-3,910,361 | 48.25 | 40.39 |
| 10 | Pletter | 212 | 3,011,442 | 2,592,704-3,419,588 | 50.41 | 42.20 |
| 11 | ZX7 | 136 | 3,045,413 | 2,645,981-3,421,256 | 50.98 | 42.67 |
| 12 | DAN3 | 205 | 3,260,110 | 2,818,663-3,513,961 | 54.58 | 45.68 |
| 13 | MegaLZ | 162 | 3,544,512 | 3,003,073-4,080,633 | 59.34 | 49.67 |
| 14 | DAN2 | 212 | 3,683,314 | 2,806,248-4,724,698 | 61.66 | 51.61 |
| 15 | DAN1 | 205 | 3,808,847 | 2,826,969-5,012,589 | 63.76 | 53.37 |
| 16 | Exomizer 2* | 226 | 5,443,509 | 3,379,345-8,078,323 | 91.13 | 76.28 |
| 17 | AMYZ | 182 | 5,491,264 | 2,885,917-8,876,343 | 91.93 | 76.95 |

* Exomizer 2 needs 156 bytes of aligned temporary CPU RAM. UPKR needs 322 aligned bytes and its 221-byte direct-VRAM decoder averaged 1,656.4 T per output byte in Claude's separate 200-file harness.

Frame values are time equivalents (`59,736` cycles NTSC; `71,364` PAL), not VBlank waits.
Speed and ROM-size rankings are separate: choose using compressed payload plus decoder size, then
check whether the measured loading time suits the game. Nibble and aPLib vary substantially by
input, which is why Amy Studio should present per-asset estimates rather than one universal winner.

| Solution | Confirmed formats | Direct VRAM status | Integrated selection |
|---|---|---|---|
| Amy Studio | AMYZ, UPKR, Exomizer 2, ZX0, ZX1, ZX2, aPLib, MegaLZ, MSC1, ZX7, Pletter, DAN1/2/3, LZF, BitBuster, MDK-RLE, Nibble | Eighteen accepted direct-to-VRAM runtimes | Browser comparison/import and asset metadata; AMYZ and UPKR commands are available |
| CVBasic | Pletter | `DEFINE CHAR/COLOR/SPRITE/VRAM PLETTER` | Explicit source keyword |
| z88dk | ZX0/1/2/7 and aPLib families, multiple speed/size decoders | Stock decoders target RAM; ZX0* and ZX7* Coleco VRAM adaptations verified here | Manual headers/linking and host tools |
| ugBASIC | MSC1 and RLE types in compiler source | MSC1 image fallback verified; RLE is not implemented for Coleco | Resource compiler can choose compression when it wins |
| SGlib_CV / SMSlib routine | ZX7 and aPLib | ZX7 API; aPLib direct-to-VRAM exact with frame IRQ disabled | Manual host compression and C asset inclusion |
| PVColLib | RLE, Pletter, DAN1/2/3 | RLE direct-to-VRAM verified exactly here; other paths remain separate candidates | `gfx2col` conversion and C asset inclusion |
| NewColeco | GETPUT 1.1 MDK-RLE | Direct-to-VRAM verified exactly on Warrior | External CVPaint/asset tools and C data inclusion |

z88dk's public ZX0 integration request dates from February 2021, consistent with ZX0/ZX7 being
available there by spring 2021. Its bundled compressor identifies itself as ZX0 v1.5 and emits
the official classic v1 format. Amy Studio's current `zx0` codec emits the later official v2
format by default. The streams are intentionally not interchangeable. z88dk's stock routines
target RAM; this benchmark adds only ColecoVision TMS9918 direct-to-VRAM adaptations and validates
their output independently.

### Codec naming and integration policy

| Candidate | Honest Amy name | Current evidence | Integration condition |
|---|---|---|---|
| AMYZ | `AMYZ` / codecs `amyz`, `amyzt`, `amyzshared`, `amyzfast` | Exact JavaScript round trips; standalone and shared-table VRAM runtime proof; published Warrior ROM is pixel-exact | Integrated; shared 15-byte table is preferred when several assets use one fitted model |
| UPKR | `UPKR` / codec `upkr` | Byte-identical JavaScript/Rust level-9 streams on 200 files; Claude's 221-byte VRAM decoder passes the 200-file timing and RAM harness; Amy's five-profile ROM test verifies exact VRAM output | Integrated runtime; Amy conditionally reserves the aligned 322-byte workspace and manages NMI around decompression |
| ZX0 | `ZX0` / codec `zx0` | Existing v2 browser encoder and Coleco VRAM decoder | Keep as the default |
| ZX1 | `ZX1` / codec `zx1` | Byte-identical browser encoder; exact GearColeco VRAM and cycle proof | Integrated and measured |
| ZX2 | `ZX2` / codec `zx2` | Exact corpus round-trip, five-profile VRAM proof, and cycle proof | Integrated and measured |
| aPLib | `aPLib` / codec `aplib` | Bidirectional appack parity and exact Amy/GearColeco VRAM ROM | Integrated; keep NMI-safe upload and attribution explicit |
| MegaLZ | `MegaLZ` / codec `megalz` | Independent DEC40-compatible encoder; exact corpus round-trip and GearColeco VRAM/cycle proof | Integrated and measured |
| Exomizer 2 | codec `exomizer` | Independent browser encoder, exact 42-picture round trip, five-profile VRAM proof, and cycle proof | Integrated; 226-byte decoder; compiler-assigned 256-byte-aligned `AMY_EXOMIZER_TABLE` reserves 156 bytes through address +$009B |
| MSC1 | `MSC1` / codec `msc1` | Exact 42-picture round trip and GearColeco VRAM proof | Integrated; 68-byte direct-to-VRAM decoder |

A host compressor alone is insufficient. An Amy codec requires round-trip tests, exact GearColeco
VRAM output, decoder cost, explicit destination semantics, malformed-stream failure tests,
documentation, and attribution. RAM-only APIs and locally written VRAM ports must remain labelled.

Current measured status: Amy Studio integrates the broadest codec selection examined in this
ColecoVision workflow; devkitSMS has verified ZX7 and aPLib paths, PVColLib has a verified RLE
path, and CVBasic has a concise Pletter path. On
Warrior and Cake, official ZX1, ZX2, and aPLib do not beat Amy's ZX0 first-use ROM size. aPLib
nevertheless cuts the devkitSMS Warrior ROM from 13,680 raw bytes to 4,713 occupied bytes. ZX1 is now
an integrated Amy codec with a 127-byte direct-to-VRAM decoder and exact runtime and cycle proofs.
ugBASIC's MSC1 is a valid comparison candidate, not ten separate codecs. Amy Studio now exposes
the same stream family independently. AMYZ supersedes ZX0 for Warrior by 10 occupied bytes.

AMYZ now does improve that resource: the shared-table Warrior ROM occupies **3,203 bytes**, versus
3,213 for the prior ZX0 build. The total includes the two streams, one 15-byte model and the linked
182-byte decoder; exact VRAM and pixel checks pass. Claude's independent UPKR package adds a
221-byte small VRAM decoder measured over 200 files (320-byte probability workspace plus offset
and stack). Its two Warrior streams total 2,616 bytes, so it is a promising one-shot loader, but it
is not counted as an integrated Amy codec until the aligned RAM reservation, NMI/display guard and
compiler selection are implemented and revalidated in this corpus.

### What MSC1 actually is

MSC1 is ugBASIC's block-repetition format, not a general ZX0-style LZ codec. Tokens encode 1-127
literals or repeat one four-byte sequence up to 32 times using a roughly 1 KB window; zero ends
the stream. It favors data containing repeated four-byte groups.

ugBASIC's current Coleco image path includes a direct-to-VRAM MSC1 decoder. Amy Studio's independent
68-byte implementation likewise selects the TMS9918A write address once and streams literal bytes
or repeated four-byte sequences without reading VRAM. Both the JavaScript codec and generated ROM
pass exact round-trip and GearColeco VRAM checks.

Across 42 Graphics II images, MSC1 totals 259,023 bytes, averages 50.19%, and has a 45.63% median.
It ranks 16th and records no top-six first-use finish. Warrior needs 3,716 payload bytes, or 3,784
with the decoder. MSC1 favors decode speed over density; ZX0 remains Amy Studio's better default.

### aPLib integration status

aPLib has three useful pieces already available locally: the official host compressor, Amy's
JavaScript beam-search encoder, and direct-to-VRAM Z80 implementations in z88dk/devkitSMS. The
devkitSMS routine uses the Coleco-compatible `$BF/$BE` VDP ports, but is explicitly unsafe while
the display is active and lacks the Coleco BIOS protection used by `SG_decompressZX7toVRAM`.

The JavaScript encoder now passes bidirectional differential checks against official aPLib on real
TMS9918 tables and structured, incompressible, repetitive, short, and boundary-sized data. Its
exact-cost planner produces 3,054 bytes for Cake and 2,973 for Warrior, versus official raw
payloads of 3,088 and 2,975. Official `appack` still wins some individual resources, so neither
encoder universally dominates.

Amy now ships the browser encoder and a 244-byte compact public-domain SMSlib-derived ColecoVision
VRAM decoder. `decompress aplib Source to vram.pattern` accepts a raw `.aplib` stream and the existing
VRAM upload wrapper provides the same NMI-safe contract as other Amy LZ codecs. A compiled Amy ROM
reconstructed Warrior's 6,144-byte pattern and color tables exactly in GearColeco under all five
optimization profiles. The Balanced test ROM occupied 3,517 bytes with 2,973 compressed data bytes.
The official aPLib executable is used only
for differential testing and is not redistributed.

The first reproducible size results and the rules for the cross-tool runtime comparison are in
`competition/benchmarks/compression/README.md`. On two real 12,288-byte TMS9918 pictures, ZX0 has
the smallest Amy first-use ROM total after its current 136-byte decompressor estimate is included.
The separate GearColeco cycle benchmark supplies the speed evidence; size and speed remain
independent selection criteria.

## Memory, ROM size, and banking

| Area | Amy Studio | CVBasic | z88dk | ugBASIC | devkitSMS | PVColLib |
|---|---|---|---|---|---|---|
| Stock 1 KB RAM focus | Core design, RAM estimates, overlays | Yes, global/static model | Configurable CRT/C runtime | Backend manages runtime/resources | SDCC/static library model | SDCC/static library model |
| Dead helper elimination | Capability-driven generation | Compiler-generated runtime | Linker sections/libraries | Deploy-on-use modules and target optimizer | Linker library extraction | Linker library extraction |
| Optimizer | Five profiles plus runtime corpus | Z80 optimizer and peepholes | sccz80/zsdcc optimizers | Coleco-specific optimizer source | SDCC optimizer/peepholes | SDCC size optimization |
| Beyond 32 KB | MegaCart images, declared bank outputs, fixed trampolines, bank-qualified symbols/maps, breakpoints, trace, rewind, and profiling verified from 64 KB through 1 MB | MegaCart up to 1 MB | Coleco banking/toolchain | Target support not yet proven | MegaCart and banked functions documented | MegaCart tools and example verified |
| Debug-aware RAM names | Yes, including overlay aliases | Assembly labels | Map/debug symbols | Generated symbols | Map symbols | Map symbols |

Banking is established in CVBasic, z88dk, devkitSMS, and PVColLib. Amy Studio now builds and
runtime-validates 64-1,024 KB MegaCart projects with separate fixed and switchable outputs,
bank-qualified source maps, and bank-aware debugging. Ordinary `include amy` files remain one
textual compilation unit; relocatable monolithic bank sections are a separate future ABI. Stock
unbanked cartridges remain the size-ranking baseline.

### Stock baseline versus expanded hardware

The size and runtime ranking above targets an original ColecoVision: TMS9918A video, SN76489
sound, 1 KB system RAM, Coleco BIOS, and an unbanked cartridge whenever possible. Optional hardware
is credited separately because it changes the machine available to the programmer:

| Extension | Verified or documented advantage | Scope in this comparison |
|---|---|---|
| MegaCart / bank switching | CVBasic, z88dk, devkitSMS, and PVColLib can exceed the normal cartridge space | Valid capability; excluded from stock-ROM size ranking |
| F18A | PVColLib provides APIs and examples; Amy's GearColeco 1.7.0 debugger can emulate F18A video | Debug validation is available in Amy, but first-class Amy language APIs remain future work |
| SGM / AY-3-8910-compatible sound | CVBasic and PVColLib provide explicit SGM paths; PVColLib also detects SGM RAM and ADAM | Valid expansion/clone capability; out of scope for the stock sound ranking |
| SP0256 voice modules | Amy provides Lundy/EVE commands and debugger-selectable module emulation | Optional external hardware; excluded from the stock sound ranking |
| FujiNet network adapter | Amy provides FujiNet project support, network commands, emulator/debug enablement, traffic inspection, and scripted peer/server simulation for multiplayer testing | Optional external network hardware; excluded from stock-ROM size and runtime rankings |
| Coleco ADAM | Amy builds native EOS and OS7+EOS hybrid programs on DSK/DDP, with target-aware graphics, input, sound, compression, files, ADAMnet, serial, and modem services | Broad DSK/DDP runtime coverage; applications beyond the resident 6 KiB window and optional-EOS cartridge services remain architectural work |
| Extra RAM | Available through SGM, ADAM, and compatible clones depending on the tool/runtime | Report separately; never count it as stock 1 KB RAM |

This separation lets every solution show its extended-hardware strengths without weakening Amy
Studio's deliberate original-hardware target.

## Development experience

| Area | Amy Studio | CVBasic | z88dk | ugBASIC | devkitSMS | PVColLib |
|---|---|---|---|---|---|---|
| Browser IDE | Integrated | No official integrated IDE | No | IDE/web options advertised | No | No |
| Source breakpoints | Yes | External emulator | External debugger | IDE-dependent/unverified | External emulator | External emulator |
| ASM stepping/rewind | Integrated GearColeco 1.7.0 workflow | External | External | External | External | External |
| RAM/VRAM/symbol inspection | Integrated | External | External | External | External | External/map symbols |
| Cycle profiling | Integrated | External/manual | External/manual | Unverified | External/manual | External/manual |
| Project graphics editors | Configurable `editors.json`; bitmap, tile, sprite, frame, tilemap, and composite previews | Separate tools | Separate tools | Resource conversion/IDE | Separate tools | `gfx2col`/separate tools |
| External ROM loading | Drag-and-drop `.rom` and `.col` into Debug | External emulator | External emulator | External emulator | External emulator | External emulator |
| Optional hardware setup | Voice-module selection plus browser-local Coleco/ADAM firmware | External emulator | External emulator | External emulator | External emulator | External emulator |
| Automated ROM tests | Corpus, checkpoints, runtime harness | Not integrated | Buildable manually | Not established | Not established | Not established |

Amy Studio integrates this workflow; command-line-only Amy scripts remain labelled separately from
features available directly in the IDE.

### Amy Studio emphasizes ColecoVision integration

Amy Studio connects source editing, assets, compression, assembly optimization, ROM execution,
external-ROM loading, breakpoints, rewind, memory/VRAM inspection, hardware configuration,
profiling, and automated tests in one ColecoVision workflow. Its graphics editor follows TMS9918
sprite priority and scanline rules while previewing tile/sprite composites. Records, overlays,
typed state machines, BCD, fixed-point and checked wide integers, collision helpers, and BIOS-aware
input are additional language-level strengths.

### CVBasic emphasizes portability and established BASIC simplicity

CVBasic combines a compact QBasic-like surface with a mature ColecoVision backend, complete game
examples, spinner and sprite-flicker support, music commands, optional ROM banking, and several
related targets. It does not offer Amy's records, overlays, wide numeric model, integrated debugger,
or asset/debug pipeline.

Official source: [nanochess/CVBasic](https://github.com/nanochess/CVBasic)

### z88dk emphasizes general C and toolchain breadth

z88dk provides C data structures and pointers, mature compilers, assemblers, linkers, libraries,
compression utilities, and many Z80 targets. Its flexibility exposes more low-level choices;
generic facilities require target-specific proof before comparison with Amy's ColecoVision APIs.

Official source: [z88dk/z88dk](https://github.com/z88dk/z88dk)

### ugBASIC has the most ambitious portable high-level vocabulary

ugBASIC documents nonblocking animation, movement, paths, image conversion, sprites, sound, and
many modern BASIC constructs. This makes it especially relevant when considering future Amy
animation ergonomics. However, its multi-target manual describes capabilities that can differ by
backend. Generated ColecoVision Z80 and runtime behavior must be measured before declaring those
features equivalent.

Official sources: [ugBASIC site](https://ugbasic.iwashere.eu/) and
[spotlessmind1975/ugbasic](https://github.com/spotlessmind1975/ugbasic)

### devkitSMS offers a compact C game-library workflow

devkitSMS combines SDCC with small game-oriented libraries and asset tools. `SGlib_CV` and
`PSGlib_CV` make it relevant to ColecoVision even though much of the surrounding documentation is
SMS-oriented. Only APIs present in the CV headers and libraries should enter the final score.

The local `SGlib_CV` source confirms that its ColecoVision NMI scans direction/fire mode and
numpad/right-trigger mode, preserves current and previous states, and implements
`SG_getKeysStatus`, `SG_getKeysPressed`, `SG_getKeysHeld`, `SG_getKeysReleased`, and
`SG_readCVNumPad`. These input capabilities are source-verified for ColecoVision, not inferred
from SMSlib.

Official source: [sverx/devkitSMS](https://github.com/sverx/devkitSMS)

### PVColLib offers broad ColecoVision-focused C APIs

PVColLib is a ColecoVision-focused SDCC library and development kit. Its official repository
includes the compiler toolchain, VDP and controller APIs, sprites, sound/music support,
compression routines, MegaCart, SGM, Phoenix, and F18A facilities. The three stock fixtures here
use its official build flags and linked library. Local headers and examples verify both controller
ports and keypads, both spinners, 32 sprites, NMI sprite swapping, hitbox collisions, BIOS-style
sound tables, sequenced music with concurrent SFX areas, direct VRAM operations, MegaCart, SGM,
Phoenix, and F18A support. Its RLE bitmap path was validated byte-for-byte in VRAM; the available
Pletter and DAN paths are not credited with a benchmark size until a compatible stream passes the
same exact runtime test.

Official source: [alekmaul/pvcollib](https://github.com/alekmaul/pvcollib)

### NewColeco provides a historical baseline

The recovered SDCC branch uses Amy's original `CRTCV`, `CVLIB`, and GETPUT 1.1 libraries. Their
prebuilt ASxxxx objects require the historical stack-parameter ABI, `.o` object naming, and
first-object linker output convention. The comparison pins SDCC 2.9.0 #5416 (March 2009).
Modern SDCC 3.8/4.5 builds can link and boot while silently miscalling stack-ABI routines, so only
behavior-validated NewColeco results count here. Warrior is decompressed directly to VRAM with
GETPUT's MDK-RLE routine and matches all 12,288 target table bytes and all 49,152 pixels.

This is not an unrelated additional competitor: it is the documented historical ancestor of Amy
Studio. Its 795-byte Hello, 3,643-byte DAN2 bitmap, and 932-byte controller monitor show that the old
BIOS-aware and link-only-what-is-used philosophy was already effective. Amy Studio adds the Amy
language, integrated assets, diagnostics, and debugging; this describes an evolution of workflow,
not a judgment on the earlier kit.

### PkK's devkit is compact but deliberately low level

Philipp Klaus Krause's devkit uses `libcv` / `libcvu`, links only used SDCC modules, and completes all six fixtures.
Its six-sample total is 10,760 bytes, third among the ranked toolchains. The deterministic state
update averages 7,707 cycles with a 9,346-cycle worst frame. Its native RLE+Huffman bitmap path reproduces all 12,288
Warrior bytes exactly, but the 2,934-byte payload also needs a 514-byte tree/configuration, about
411 linked decoder bytes, and 19 bytes of runtime state. Across 42 pictures its median payload is
4,098 bytes and it usually ranks 14th or 15th among 17 measured methods. This makes PkK's devkit useful
evidence for compact C linking and shared-codebook research, not a general replacement for Amy's
current bitmap codecs.

## Next measurement suite

The comparison becomes stronger as equivalent game behaviors are implemented across eight
high-level toolchains plus the Pure ASM diagnostic baseline. Current
status and order:

1. **Controller snapshot: complete.** All nine principal ROMs pass injected neutral, keypad,
   direction, fire, release, and held-input states.
2. **Sprite/metasprite stress: complete.** All nine implementations pass the shared dynamic oracle.
   Amy's native metasprite path is runtime-equivalent, uses zero permanent RAM, preserves explicit
   layer priority, and is smaller than the manual renderer in all five profiles.
3. **Tile animation: complete.** Nine ROMs animate shared patterns and 3x2 Name Table frames;
   GearColeco verifies every pattern, color, tile position, animation phase, and final state.
4. **State update: complete.** Nine ROMs run the same actor array, collision checks, timers, and
   state dispatch oracle.
5. **Sound and voice: functional and still evolving.** BIOS commands and Tiny Sound sequences can
   be inspected, auditioned, edited, imported, and written back. VoxPCM WAV conversion and preview,
   plus SP0256 Lundy/EVE commands and emulation, are integrated; UX and hardware-parity QA continue.
6. **Compression: payload and cycle suites complete.** Sixteen codecs have exact VRAM proof;
   representative streams now include linked decoder bytes and GearColeco cycle measurements.
7. **Visible Hello: complete.** Keep it separate from the minimal runtime fixture so font/text
   costs remain explicit.

All six Amy listings are available in Amy Studio under **Benchmarks**. The evidence archive groups
the matching source and loadable ROM for every tool. Measurements use occupied bytes rather than
padding, and a smaller result counts only when the shared runtime oracle passes.

## Amy Studio: next work

The earlier gap list has largely been completed: metasprites and protected-priority flicker,
MegaCart packaging and debugging, native and hybrid ADAM disk projects, seventeen direct-to-VRAM
codecs, sound inspection and conversion, VoxPCM/SP0256 support, and the expanded runtime regression
suite are shipping capabilities. The remaining plan is deliberately narrower:

| Priority | Next work | Current boundary | Acceptance gate |
|---:|---|---|---|
| 1 | Keep converting real programs into small executable regression tests | The large game corpus finds combinations that isolated syntax tests miss | Focused RAM/VRAM/audio oracles across all five profiles, then bounded corpus rebuilds |
| 2 | Improve hot-loop code generation without broad risky peepholes | Variable 16-bit division/modulo, wide shifts, expression-width inference, and some aggregate accesses remain expensive | Exact result tests, cycle measurements, ROM-size proof, and no benchmark/runtime regression |
| 3 | Finish sound and animation authoring ergonomics | Playback, Tiny Sound, VoxPCM, SP0256, editors, import, and previews work; hardware-parity QA and reusable runtime animation helpers remain uneven | Real OS7-compatible playback, timing evidence, human-playability checks, and editable examples |
| 4 | Make the AI/toolbox workflow easier to discover and keep synchronized | The skills, cookbook, bots, CRT-safe rules, repacker, CLI and VS Code extension exist, but duplicated guidance can become stale | One versioned compiler/toolbox contract and a small curated set of representative projects |
| 5 | Consider larger architectural extensions only for demonstrated projects | Separate-bank MegaCart projects and resident-window EOS programs work; monolithic relocatable banks and larger native EOS layouts do not | A real game that needs the feature, explicit ABI design, mapper/EOS runtime proof, and debugger coverage |

MegaCart's image, mapper, linker, and debugger gates pass at 64, 128, 256, 512, and 1,024 KB.
Repeated logical addresses retain physical-bank identity through fixed-bank calls, source maps,
breakpoints, trace, rewind, profiling, and capacity diagnostics. The remaining optional extension
is a relocatable-object ABI for monolithic `bank n` sections and richer parameter/return calls;
declared independent bank outputs do not depend on that extension.

### Completed foundations

Completed foundations include exact nine-tool metasprite, state-update, and tile-animation runtime
oracles; native metasprites and protected-priority flicker; complete 2D arrays and record/overlay
fields; and seventeen integrated direct-to-VRAM codecs measured for size, cycles, RAM, and 42-picture ranks.

The shipping tools also cover indexed graphics, sound inspection and editing, VoxPCM and SP0256,
Web MIDI, GearColeco 1.7.0 with F18A/ADAM support, native and hybrid EOS disk targets, and universal
ROM graphics editors. A 155-case five-profile display suite guards these paths; adaptive `u8` saves
212 corpus bytes without ROM growth, while explicit Amy digits match hand-written Z80 at 498 bytes
and 1,905 cycles.
