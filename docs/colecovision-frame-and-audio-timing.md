# ColecoVision frame, VRAM, and PSG timing

## Frame budgets and raster deadlines

The ColecoVision Z80 clock is nominally 3,579,545 Hz. Gearcoleco models
228 CPU cycles per scanline and 192 active picture lines. Its frame budgets
are:

| Video mode | Lines per frame | CPU cycles per frame | Nominal time from end of active picture to next line 0 |
|---|---:|---:|---:|
| NTSC | 262 | 59,736 | 70 lines, 15,960 cycles |
| PAL | 313 | 71,364 | 121 lines, 27,588 cycles |

The last column is a raster budget before handler costs. In Gearcoleco,
VINT is scheduled at cycle 220 of line 192 and rendering at cycle 195 of
each line. That puts the modeled VINT-to-line-0-render interval 25 cycles
below the nominal line budget. NMI entry also waits for an instruction
boundary. In tile modes, the first pixel line of tile row `r` is line
`8 * r`, counted from the top of the active picture. An upload that must
appear consistently in that row should finish before the VDP fetches it.

The model's frame budget is exact. Sampled execution breakpoints can land a
few cycles after the event. One OS7 probe saw 59,736 cycles between NTSC NMI
entries and 71,358 on PAL. Use several frames and report the selected region
when measuring. See [GearColeco region selection](gearcoleco-web-test-core.md)
and [Texas Instruments VDP data manual, section 3.6](https://www.bitsavers.org/components/ti/TMS9900/TMS9918A_TMS9928A_TMS9929A_Video_Display_Processors_Data_Manual_Nov82.pdf#page=51).

## Where `on vblank` runs

On the standard OS7 full frame-handler path, Amy acknowledges VINT and
saves CPU state, then services controller polling and decoding, frame
counting, and timers as required by the program. The user's `on vblank`
hook runs next, before the music scheduler, `PLAY_SOUNDS`, and the OS7
sound-area update. The frame handler restores the registers and returns.
Shorter generated handlers omit unused services. An NMI acknowledged
during a protected operation can skip frame work.

The hook's entry cost depends on the generated handler and controller
backend. In an Off OS7 probe without controller polling, breakpoints at
cartridge `Nmi`, the hook, `AMY_UPDATE_MUSIC`, and `PLAY_SOUNDS` measured
+301, +2,453, and +2,571
cycles from `Nmi`. The hook in this probe copied 32 bytes to VRAM.
Another probe with controller polling reached the hook at +1,301 cycles.
Those figures belong to their fixtures. Controller polling, timers, voice
count, current note type, and Tiny Sound effects change the cost. Native
ADAM EOS uses a different order. Its frame-service routine updates music
and sound before timers and the user hook. See
[the generated frame handlers](../studio/core/project.js).

## VRAM copy costs

Ordinary RAM/ROM-to-VRAM copies on OS7 use the BIOS `WRITE_VRAM` path.
`AMY_COPY_BYTES_TO_VRAM` adjusts the BIOS count convention when the low
byte is nonzero. The BIOS sets the destination with two VDP control-port
writes before transferring the bytes. Amy can also emit
`AMY_VRAM_BEGIN` and `AMY_VRAM_END` around VRAM work. These helpers write
VDP register 1 to suppress and restore the interrupt and can service a
deferred frame. A generated batch may share that work across several
operations. Check the listing for the actual call path.

Measured in Gearcoleco with a local OS7 BIOS, NTSC, and optimization Off:

| Copy | 32 bytes | 96 bytes | Incremental cost |
|---|---:|---:|---:|
| Direct wrapper, including parameter loads, call and return | 1,532 cycles | 4,028 cycles | 39 cycles/byte |
| Mainline Amy statement measured between ASM markers, including one leading NOP | 2,025 cycles | 4,521 cycles | 39 cycles/byte |

The measurements checked all destination bytes. They compare two lengths
below 256 with the same count path. Use the 39-cycle slope for these
Gearcoleco cases, plus setup and any applicable guard cost. The 34 cycles
per byte reported in the UNDERFOOT notes is not the elapsed rate measured
here. Other BIOS paths, counts that cross an inner-loop boundary, fast
uploads, and native ADAM EOS need their own measurements. See
[the count adapter](../src/alexis_lib/coleco_vdp_rw.asm) and
[the VDP guard](../src/alexis_lib/coleco_vram_upload.asm).

## OS7 owns the PSG during sound service

The BIOS `PLAY_SOUNDS` entry at `$1F61` writes the current state of
each PSG channel. A channel with no active OS7 sound area is explicitly
muted. With all areas inactive, an instruction trace through this entry
showed writes of `$9F`, `$BF`, `$DF`, and `$FF` to the PSG at port
`$FF`. These are maximum attenuation for tone 1, tone 2, tone 3, and
noise. Amy invokes this service on frame updates while the OS7 sound
runtime is enabled. A direct PSG write can therefore be replaced on the
next service even when the other sound areas are idle.

A custom PCM pump that shares the PSG with OS7 can keep an active,
looping BIOS carrier on its chosen tone channel, then write sample
attenuation between frame services. Keep other songs and effects off
that channel. OS7 still writes the carrier's volume each sound update,
so the pump must account for those writes and restart the carrier if
the game clears its area. The carrier described in Claude's UNDERFOOT
prototype is a game-level technique.

## Counting audio cycles

In Gearcoleco's ColecoVision CPU model, each M1 opcode fetch adds a wait
cycle. An immediate PSG `OUT ($FF),A` was measured at 44 cycles. The
model charges 11 base cycles, one M1 wait, and 32 PSG wait cycles.
The result affects audio even when the nominal Z80 instruction listing
has equal-length paths.

DSound drives the SN76489's three tone attenuation registers. For
consecutive literal samples, the nominal Z80 schedule from one tone-1
write to the next is `146 + 13 * step` T-states before platform waits.
At steps 0, 1, 10 and 50, Gearcoleco measured 261, 275, 401 and 961
cycles respectively, matching `261 + 14 * step` at those settings.
Approximate Gearcoleco literal rates are therefore 13,715, 13,017,
8,927 and 3,725 samples per second at those settings. The cycle-balance
regression checks the timing-critical padding under all five optimizer
profiles. Measure the full routine when budgeting an encoded stream to
include the RLE paths, setup, and finish costs.

The audio converter still uses its historical compatibility estimate,
`3010000 / (146 + 13 * step)`, for resampling and preview. That numerator
is a calibration constant. Use the console clock and measured elapsed
cycles for playback-rate calculations. The measurements above are from
Gearcoleco. Physical console timing was not measured. See
[DSound workflow](audio-workflow.md)
and [the cycle-balance regression](../tools/test-dsound-cycle-balance.mjs).
