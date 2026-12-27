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

To reproduce the core with realistic TMS9918A timing, FujiNet and CVOS UART:

1. Place GearColeco 1.7.0 at `studio/vendor/Gearcoleco-main`, or pass its path
   through `-GearRoot`.
2. From the Amy Studio repository root, apply
   `tools/gearcoleco-wasm/gearcoleco-1.7.0-realistic-vdp.patch`, followed by
   `tools/gearcoleco-wasm/gearcoleco-1.7.0-coleco-tv-audio.patch` and
   `tools/gearcoleco-wasm/gearcoleco-fujinet-appbank.patch`. Apply
   `tools/gearcoleco-wasm/cvos-link-uart.patch` from the GearColeco source root.
3. Run `tools/build-gearcoleco-wasm.ps1` with Emscripten 4.0.10.

The current build uses Amy Studio's prepared 1.7.0 source tree, including its
ADAM, speech, FujiNet, and CVOS changes. Apply
`gearcoleco-1.7.0-raster-psg.patch` from the root of the prepared source
snapshot that predates the raster and PSG update, followed by
`gearcoleco-1.7.0-vertical-overscan.patch` from that same root. Then run the
build script.
The patch covers the emulator source. Amy Studio's build script and WASM
bridge in this directory already expose the timing and PSG controls.

The stock raster profile uses 228 cycles per line. The NTSC F18A timing
profile uses about 227.3727 cycles per line with a half-line frame extension.
Register 7 writes can change the active picture partway through a scanline.
Version 113 snapshots preserve raster phase and pending register changes
when replaying with the same timing and offset settings.

**Overscan → Top and bottom** shows a 256×240 NTSC or 256×288 PAL image
using the TMS9918A's timed register 7 backdrop. The emulator presents the
latest frame whose lower border is finished, while the normal framebuffer
and frame checkpoints retain the existing VBlank timing. Version 114 saves
the overscan view and its in-progress picture for rewind. Run
`node tools/test-gearcoleco-overscan.mjs` for both regions.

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
