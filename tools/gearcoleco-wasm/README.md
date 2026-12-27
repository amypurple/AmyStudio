# Amy Studio GearColeco WebAssembly core

For VDP experiments in the JavaScript test core, use
`core.writeVdpRegister(register, value)` and `core.readVdpRegister(register)`
for registers 0–7. The write uses the shared VDP control port and respects
hardware register masks. It reads status first to reset a partial control
write, which acknowledges pending VBlank, and it changes the VDP address
latch. Use it for test setup, not for measuring CPU instruction timing. Reads
return the emulated hardware register, separate from any BIOS value in RAM.

Run `node tools/test-gearcoleco-vdp-register-access.mjs` after supplying the
local ColecoVision BIOS to verify this test API on NTSC and PAL.

The clean repository ships the browser-ready JavaScript and WebAssembly core,
but not GearColeco's complete upstream source tree.

The source base is GearColeco 1.8.3 at
`31b9272c95713a7e5d621dbb2b0b1ce097ca2754`.

1. From the GearColeco source root, apply the 13 patches in
   `patches-1.8.3/` in numeric order. Then apply the six patches in
   `timing-patches-1.8.3/` with `git apply -p4` to strip their archive
   directory prefix. If you start from
   `gearcoleco-amy-studio-source-1.8.3-emu-timing.zip`, that source tree
   already includes both series.
2. From the GearColeco source root, apply
   `gearcoleco-1.8.3-amy-compatibility.patch`. This retains Amy Studio's
   timed overscan, fractional raster phase, and older save-state support.
3. Apply the source hunks of
   `emu-timing-patches/0008-VDP-Graphics-II-pattern-table-masked-by-the-low-five.patch`
   from the GearColeco source root with `git apply -p4 --include='src/*' <patch>`.
   Skip this step if the source already has `Video::SetGraphics2PatternMask`.
4. Run Amy Studio's `tools/build-gearcoleco-wasm.ps1` with Emscripten
   4.0.10. Pass the patched source path as `-GearRoot` unless the tree
   is at `studio/vendor/Gearcoleco-main`.

The stock raster profile uses 228 cycles per line. The NTSC F18A timing
profile uses about 227.3727 cycles per line with a half-line frame extension.
Register 7 writes can change the active picture partway through a scanline.
Version 113 snapshots preserve raster phase and pending register changes
when replaying with the same timing and offset settings.

Both the TMS9918A and F18A apply the low five bits of VDP register 3
to the Graphics II pattern address by default. Software relying on the
older emulator behavior can opt out in the test core with
`core.setGraphics2PatternMask(false)`. The mask regression test exercises
both chip models in NTSC and PAL with register 3 at `$80` and `$FF`.

**Overscan → Top and bottom** shows a 256×240 NTSC or 256×288 PAL image
using the TMS9918A's timed register 7 backdrop. The emulator presents the
latest frame whose lower border is finished, while the normal framebuffer
and frame checkpoints retain the existing VBlank timing. Save-state version
115 preserves both overscan buffers for rewind. The reader accepts Amy
Studio versions 109–114 and restores their legacy audio block layout. Run
`node tools/test-gearcoleco-overscan.mjs` for both regions, or
`node tools/test-gearcoleco-legacy-state.mjs <old loader.js> <version> <ROM>`
with a matching old WASM file next to the loader to exercise save migration.

The default SN76489 model uses 2 dB attenuation steps, full-level noise and
the original hardware's short tone periods 6 through 8. The `blargg` model
retains the previous waveform. The TV output mix remains a separate setting.
Run `node tools/test-gearcoleco-raster-psg.mjs` for the timing, rewind and PSG
checks. Pass the calibration cartridge `raster-cal2.rom` as an argument to
include the screen-space backdrop edge check.

The patch adds an opt-in single-request TMS9918A VRAM slot model and raises the
Blip_Buffer resampling ratio from 16 to 20 fractional bits. The latter reduces
the effective 44.1 kHz error from 22.05 to 1.56 samples per second without
changing the ColecoVision master clock or PSG divider.

The browser core also offers an opt-in **Coleco TV** audio-output profile. It
keeps PSG generation exact, then applies deterministic fixed-point AC coupling
and a two-pole television-speaker roll-off to the complete PSG, SGM and voice
mix. The default **PSG accurate** profile remains byte-for-byte unchanged. The
response is informed by ADAMEm's historical ColecoVision hardware-sampled
sound-bank method; Amy Studio does not include or redistribute those samples.

Compatible VDP mode remains the default. The realistic model is an interactive
detector, not the final hardware oracle: validate release candidates with the
access-trace checker or openMSX until the instruction-phase calibration matches
the 48-case fixture. Run `node tools/test-gearcoleco-audio-clock.mjs` to verify
held-tone pitch, master cycles and audio duration against the rebuilt core.
Run `node tools/test-gearcoleco-tv-audio.mjs` to verify profile selection,
determinism and high-frequency attenuation.


Run `node tools/test-gearcoleco-cvos-uart.mjs` for the CVOS UART profiles,
and `node tools/test-fujinet-scripted-runtime.mjs` for FujiNet OPEN and READ.
