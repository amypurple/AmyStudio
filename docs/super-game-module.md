# Super Game Module

The Super Game Module adds two things a ColecoVision game can use: far more
memory, and a second sound chip. In Amy both start with one line.

```basic
memory "colecovision-sgm"
```

## Memory

| | Console alone | With the line |
|---|---|---|
| Variables | about 900 bytes at `$7xxx` | 20,480 bytes at `$2000-$6FFF` |
| Stack, OS7, sprites, sound | `$7000` and up | unchanged |

Arrays simply get bigger:

```basic
memory "colecovision-sgm"

u8 Map[8192]            ' a 128x64 level, kept in RAM and changed as you play
u8 Undo[2048]
u16 Scores[100]
```

Everything else in the language works as before. The compile report shows the
new window: `RAM  10440/20480 bytes used` for the three arrays above.

A player whose console has no module sees **THIS GAME NEEDS THE SUPER GAME
MODULE** on a blue screen. The program does not start with memory missing.

## Sound

The module's AY-3-8910 has three more channels, numbered 0, 1 and 2. They play
alongside the console's own sound chip, so music can use one chip and effects
the other.

```basic
ay mute
ay mix tone 1 noise 0       ' channel 0 plays its tone
ay tone 0, hz 440           ' the note A
ay volume 0, 12             ' 0 silent, 15 loudest
```

A note that fades by itself needs no code per frame:

```basic
ay tone 0, hz 523
ay envelope 0, 6000         ' shape 0: fade out once
ay volume 0, 16             ' 16: let the envelope set the level
```

| To do this | Write |
|---|---|
| Play a frequency | `ay tone 0, hz 440` |
| Play a period (for note tables) | `ay tone 0, Period` with Period = 111861 / hertz |
| Set loudness | `ay volume 0, Level` |
| Use the noise generator | `ay noise 17`, then include the channel in `noise` of `ay mix` |
| Choose what each channel sounds | `ay mix tone 3 noise 4` (add 1, 2, 4 for channels 0, 1, 2) |
| Fade or repeat automatically | `ay envelope Shape, Period` and `ay volume 0, 16` |
| Silence everything | `ay mute` |
| Reach any register | `ay write Register, Value`, `ay read Register, Variable` |

Envelope shapes: 0 fades out once, 8 repeats a falling ramp, 12 repeats a rising
ramp, 14 is a triangle. A larger period is slower.

Two differences from the console's chip to keep in mind:

- `ay volume` counts up: 15 is loudest. `psg volume` is an attenuation, where 0
  is loudest.
- The OS7 sound tables, Tiny Sound and the music tracker drive the console's
  chip. The AY channels are driven by the statements above.

## For engineers

- **Startup.** The entry point first turns the VDP interrupt off, then copies
  `$7000-$73FF` from the console's RAM into the module byte by byte, toggling
  port `$53` around each byte, with no call and no stack use. It then leaves
  port `$53` at 1 and probes `$2000` and `$2001` with two different values. The
  sequence is 155 bytes including the notice. Source:
  `buildSgmRamStartupLines` in `studio/core/project.js`.
- **BIOS.** OS7 stays mapped at `$0000-$1FFF`; port `$7F` is never written.
- **Variables are cleared** from `AMY_RAM_BASE` to `AMY_RAM_LIMIT` at start,
  as on the console alone.
- **Other ways to select it:** `--memory-profile colecovision-sgm` on the
  command line, or the **ColecoVision + Super Game Module** template in New
  Project. `if defined AMY_HAS_SGM_RAM` and `if defined AMY_HAS_SGM_AY` let one
  source serve both machines.
- **MegaCart.** Banking and module RAM are independent and tested together.
- **ADAM.** The same addresses are the computer's own RAM, so the program runs
  without a module.
- **Tests.** `node tools/test-sgm-ram-runtime.mjs` runs all of the above in the
  emulator at every optimizer profile, including the missing-module screen.
  The missing module is simulated by altering the probe's expected value; it
  has not been run on a real console without a module.
