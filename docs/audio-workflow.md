# Audio Workflow

## Calculated PSG effects

Use direct PSG commands when gameplay calculates a tone period or envelope at
runtime instead of playing a composed sound stream:

```amy
psg tone 0 period LaserPeriod
psg volume 0 attenuation LaserAttenuation
psg noise 1 rate 2
```

Tone channels are `0..2`, using the native 10-bit period. Volume channels are
`0..3`, with attenuation `0` loudest and `15` silent. Noise mode `0` is
periodic; any other value selects white noise, and rate is `0..3`. These
commands write hardware state immediately and bypass Tiny Sound priority.
Avoid giving a direct PSG effect and a sound service ownership of the same
channel at the same time.

## Choose the sound path

Amy Studio supports four playback families plus one reconstruction workflow. Choose by runtime need rather than treating them as interchangeable:

| Need | Format and Amy path |
|---|---|
| Coleco BIOS/lib4ksa music and effects | sound table plus `play sound N` |
| Amy's compact music/effect sequences | Tiny Sound / `play tiny` workflows |
| Short digital voice or sampled audio | DSound / `play dsound` |
| Higher-quality digital voice or sampled audio | TriPCM / `play tripcm` |
| Reconstruct WAV audio as editable PSG notes | historical WAV2CV FFT pipeline; planned Studio tool |

## Sound Workspace v1

Sound Workspace v1 covers the complete everyday path: create or inspect a BIOS sound table,
add Music/SFX entries with explicit sound-area ownership, arrange and audition several BIOS
voices together, compose and reorder BIOS commands,
preview/edit/save effects, create or import two-channel Tiny Sound music, edit its notes,
durations, tempo, envelopes, vibrato and arpeggios, insert the Amy playback command, and compile
the edited project. DSound, TriPCM, WAV spectral conversion and Web MIDI remain available as
specialized tools.

Run its deterministic release gate with:

```text
node tools/amy-feature-matrix.mjs --suite audio
```

The gate currently covers 24 unit, browser, compiler and GearColeco tests. Future work may improve
workflow polish, timeline offsets, and additional browser-versus-PSG
fidelity measurements without changing this v1 contract.

Coleco BIOS sound composition remains technical because its compact commands directly describe PSG periods, attenuation, duration, sweeps, and sound-area behavior. Amy Studio provides a Sound FX editor inside the source sound inspector: select a command, change its note/noise, exact PSG period, channel, volume, duration, frequency sweep or volume sweep, audition it, then choose `Apply changes`. Duration `256` is shown normally even though the BIOS encodes it as `$00`. Commands can be reordered by dragging or with the arrow buttons, and sequence edits support Undo/Redo before saving. Sequence preview keeps each PSG channel continuous between adjacent commands; only an actual gap silences it. The two-channel Tiny Sound sequencer handles compact songs, while the BIOS arranger combines ordinary table voices.

A complete four-area Tiny Sound song such as Commando remains a tooling gap. Its song table can
switch noise and three tone streams over time; the current sequencer edits one paired two-channel
section, not the entire scheduled composition. A future song-table timeline must decode those
trigger rows and present all four BIOS areas together.

For a BIOS table, choose `Arrange table` to see every valid BIOS entry as a parallel lane. Select
the voices to audition, then use Play, Pause, or Stop. Entries sharing one BIOS area are marked as
interruptions and the later table entry owns that area, matching the Coleco BIOS. `Edit` opens the
existing source-writing sequence editor for that lane. This first version aligns selected lanes at
frame zero by default. Start-frame offsets support arrangement experiments and accurate preview,
including later shared-area interruption, but remain preview-only because the current BIOS song
scheduler stops all four music areas before every new trigger row.

The release gate also compiles a real multi-area arrangement and observes the Coleco BIOS work
areas in GearColeco. It proves that independent voices coexist and that a later sound replaces
only the voice assigned to the same area after its requested frame delay.

For a frequency sweep, the encoded length is a sweep count rather than a direct frame duration. Amy Studio labels it `Sweep count` and previews the BIOS duration: first delay plus the remaining counts multiplied by the repeat interval.

If the project has no BIOS sound table, choose `SOUND` to open **New Sound Table**. Set the table name and number of sound slots, then add Music and SFX rows. Studio keeps background-music entries first and anchors the first voice to slot 1 (`$702B`); subsequent music voices should use `$7035`, `$703F`, and `$7049` as needed. Put effects after the music, preferably in later slots. Sounds sharing one slot intentionally interrupt each other. `Create table` inserts the initialization in `sub start` when present and adds editable, silent sound labels to the source.

For an existing table, open `SOUND` and choose `+ Sound`. Select its table, role and BIOS slot before confirming. Amy Studio reports whether the slot is free or which sounds already occupy it. The new entry and its silent editable label are inserted without regenerating the existing expert ASM.

The source sound inspector includes a small command authoring preview. `Echo tail` models a sustained note followed by a quieter tail: a volume-sweep step of `+3` is approximately -6 dB, and a BIOS sweep count of `2` means one transition because the count includes the initial volume. The first-transition delay is a four-bit value, so a single-command echo can hold its main volume for only 1..16 frames. Longer musical echoes need multiple commands or another sound-table area.

The preview can accept Note On and Note Off messages from a Web MIDI keyboard. MIDI note number selects note/octave, velocity selects Coleco volume 1..15, and held time becomes a deterministic PAL/NTSC frame count when the key is released. The browser asks for access only after `MIDI` is pressed. A held note saturates at the BIOS command limit of 256 frames; one-command echo capture is capped at its 16-frame initial-delay limit.

Tiny Sound sequence playback follows its instrument decay across notes and `$00` sustains, alternates encoded arpeggios at the runtime's frame cadence, renders `$FE` as the original descending tone with decay, and reproduces `$03` special-note pitch twang and attenuation directly from its seven BIOS-area bytes.

In the central `SOURCE` editor panel, click `SOUND` in its title bar to open the compact sound library. Use `Play`, `Edit`, or `Sequencer` directly. `Composer` builds individual commands; `Technical` reveals decoded bytes and priority only when needed. The regular BIOS editor can add, duplicate, reorder, delete, audition, and save commands while preserving shared tails.

For Tiny Sound music stored as `_ch1` and `_ch2`, choose `Sequencer` beside channel 1. Both channels appear as synchronized columns with duration-scaled notes, rests, holds, and a playhead that highlights active events. Select any timed block, then use `Here` to play from that frame or `Loop` to repeat its range; a voice already sounding on the other channel resumes at its correct pitch and envelope state. Click a channel heading to edit its `$02` volume and decay envelope inline, or click a plain note to edit its pitch, vibrato and arpeggio. Holds, rests, drums, and special notes remain read-only but can now be selected for exact playback. `Cancel` or `Escape` discards the pending edit. Amy Studio changes only the selected source bytes.

To compose without an existing file, click `SOUND`, then `New Tiny Song`. Studio prepares two valid eight-note channels; name and insert the song, then edit and audition its notes in the sequencer. `Add after` duplicates the selected note and `Delete` removes it. `Steps` sets its duration in channel-tempo intervals by safely adding or removing Tiny Sound hold commands.

To add existing Tiny Sound music, click `SOUND` in the central source editor's title bar and choose `Import Tiny Sound`. Paste or select an ASM/INC export, verify the detected channel streams with `Preview`, choose a unique song name, then select `Insert`. A two-channel import opens directly in the sequencer. With no active sound table, Studio attaches the file and inserts `set sound table` plus `play song`. If the project already installs a table, the imported table remains inactive and the exact activation lines are added as comments in SOURCE for the programmer to place deliberately.

DSound is not the WAV-to-notes converter. It preserves a short waveform as digital amplitude samples. Amy's historical `WAV2CV3` instead uses FFT analysis to extract dominant frequencies and strengths over time, then produces ordinary PSG tone commands that can coexist with gameplay. See [Legacy WAV to ColecoVision PSG Reconstruction](legacy-wav-to-coleco-psg-reconstruction.md).

## PSG Music and Sound Effects (lib4ksa)

BIOS/lib4ksa sound data may be embedded as editable ASM in the project or included from a project file. Existing external composition tools such as CVSoundGen remain optional sources of sound data.

Amy statements for PSG:

```basic
set sound table SoundTable
play sound 1
stop song
play song MySong
mute all
```

Important: `play sound N` selects the Nth sound-table entry. Inserting or removing an entry shifts every later number. Preserve positional slots with a compatible alias, or update and test every later `play sound` command.

In the optional Assistant Lab, `/sound` performs a read-only inspection of embedded
`.asm`, `.inc`, and `.s` files. It lists recognized BIOS tables and sound areas and
flags missing labels or invalid area alignment. It deliberately does not regenerate
the source, so shared-tail labels and hand-optimized byte layout remain untouched.

The Studio sound-authoring foundation also uses a DOM-free Coleco BIOS note
encoder. It distinguishes NTSC and PAL periods and preserves the historical bass
formats: a simple bass noise command contains its filler byte, while a faded bass
command does not. This low-level layer is tested independently before a visual
music editor is allowed to emit project data.

At the OS7 byte level, noise command types 0, 1, and 3 use the tone-shaped layout
and therefore include the unused filler byte before attenuation/control. Type 2
(volume sweep) is the only compact noise layout without that filler. This rule is
validated against real commercial streams and must not be inferred from Amy's own
decoder alone.

The low-level encoder covers all four BIOS tone forms: simple note, frequency
sweep, volume sweep, and combined frequency-plus-volume sweep. The friendly note
helper supplies periods and a standard fade, while expert controls retain exact
period, attenuation, step count, step duration, and signed frequency-step bytes.

Runtime validation compiles a generated BIOS note under every optimization
profile and runs each ROM through GearColeco. The test requires non-silent PCM,
matching pitch, duration, and peak amplitude; profiles with equivalent generated
code must also produce byte-identical PCM. Tiny cycle differences before playback
may shift oscillator phase, so a raw whole-capture hash alone is not treated as a
musical correctness test.

Tiny Sound import is also exercised as a complete new-project workflow. The test
builds the attached ASM and Amy setup produced by the importer under all five
optimization profiles, boots every ROM in GearColeco, and requires real PCM output.
An additional parity ROM observes `$03` period and attenuation changes directly in
the BIOS sound area on every frame and compares them with the browser preview model.

---

## Pure Coleco Sound Effects

See also: [Legacy WAV2CV to Coleco BIOS Sound Porting](legacy-wav2cv-to-coleco-bios-porting.md) for converting old Hi-Tech C / SDCC WAV2CV arrays into Amy-compatible sound table includes.

### What it is

ColecoVision sound effects should use the regular Coleco BIOS/lib4ksa sound
data format and be triggered through the installed sound table with `play sound`.
This is the right path for laser shots, jumps, explosions, pickups, engines,
and other short game effects.

The current Amy runtime already supports this playback model:

```basic
set sound table GameSoundTable areas 8
play sound 43
```

Existing examples:

- `commando-music-box` uses a single `_snd_table` containing songs plus sound
  effects. The effect slots start at `$2B` and are triggered with `play sound`.
- `diamond-dash-port` uses `DiamondSoundTable areas 6` and short numbered
  effects for gameplay actions.
- `happy-birthday-sound-demo` is a minimal two-effect table demo.

### Sound table validation

Use the validator before turning a hand-authored or generated sound bank into a
Studio asset:

```powershell
node tools/validate-sound-table.mjs --file examples/vendor/music-bank/commando-music-data.asm --table _snd_table --areas 8 --music intro_music,ingame_music,end_level_music,high_score_music --sfx 43-55
```

The validator checks:

- entry 1 targets the lowest sound area `$702B`
- every entry targets an aligned sound area
- music-triggered sound indexes stay in areas 1-4 under the current Amy runtime
- declared SFX indexes stay in higher areas when the table has spare areas

This protects the important Coleco BIOS sound-table contract: low areas are
low priority and are currently owned by music playback, while later areas are
the safer place for gameplay effects.

The ordering is load-bearing, not cosmetic. Put background music first, beginning
with `$702B`, then `$7035`, `$703F`, and `$7049` for additional simultaneous voices.
If a legacy table starts with an effect, either move its existing `$702B` entry to
the first position and update positional `play sound N` references, or retarget the
first entry to `$702B` when changing indices would be unsafe. A table whose first
entry points above `$702B` can make OS7 derive the wrong sound-work-area range,
causing RAM corruption or silent/misbehaving sounds.

### Studio sound-effect editor target

`examples/cvsoundfx-web.html` is the current prototype for a visual effect
editor. It lets the user draw one frame per column with:

- sound mode: tone, periodic noise, or white noise
- period/frequency: 10-bit PSG period range
- attenuation/volume: 0..15 hardware attenuation
- start/end playback range
- browser preview using a SN76489-style simulation

The standalone prototype currently exports the expanded tone-channel-1 form:

```asm
laser:
    .db 0x40,0x82,0x00,1
    .db 0x40,0xa0,0x10,1
    .db 0x40,0xbe,0x20,1
    .db 0x40,0xdc,0x30,1
    .db 0x50
```

This is correct but not always compact. A linear frequency and volume sweep can
often be emitted as the BIOS sweep form instead:

```asm
laser:
    .db 0x43,0x82,0x00,0x0e,0x11,0x1e,0x1e,0x11
    .db 0x50
```

In that example:

- `$43` means tone channel 1 plus BIOS command format 3: frequency and volume
  swept.
- `$82,$00` are the starting 10-bit period and starting attenuation nibble.
- `$0e` is the number of sweep steps.
- `$11` means first frequency step length 1 and later frequency step length 1.
- `$1e` is the signed frequency step size, producing `$0082`, `$00a0`,
  `$00be`, and so on.
- The final `$1e,$11` applies the matching volume sweep toward silence.

Channel command bases:

| Base byte | Meaning |
|---|---|
| `$00` | noise |
| `$40` | tone channel 1 |
| `$80` | tone channel 2 |
| `$C0` | tone channel 3 |

The low two bits of the command byte select the BIOS data shape:

| Low bits | Shape | Bytes after command |
|---|---|---|
| `0` | direct period + attenuation + duration | `periodLo, attenuationAndPeriodHi, duration` |
| `1` | direct value plus frequency sweep | `periodLo, attenuationAndPeriodHi, duration, freqStepTiming, freqStepSize` |
| `2` | direct value plus volume sweep | `periodLo, attenuationAndPeriodHi, duration, volumeStepTiming, volumeStepSize` |
| `3` | direct value plus frequency and volume sweep | `periodLo, attenuationAndPeriodHi, duration, freqStepTiming, freqStepSize, volumeStepTiming, volumeStepSize` |

The OS7 sound work area confirms the runtime state used by these forms:
frequency is stored in bytes `+3/+4`, duration in `+5`, frequency sweep in
`+6/+7`, and volume decay/sweep in `+8/+9`.

For Amy Studio, the useful product feature is not the existing standalone ASM
export. The Studio feature should export a BIOS/lib4ksa-compatible sound-table
entry that can be attached to the project and played with `play sound`.

### Planned Studio asset workflow - not compilable today

The following syntax is a design target. `codec coleco-sfx`, named `play sound JumpSfx`, and `play effect` are not accepted Amy syntax today.

```basic
asset JumpSfx from "@project/jump.sfx" codec coleco-sfx

set sound table GameSoundTable areas 8
play sound JumpSfx
```

Implementation notes:

- Preserve the `.sfx` editor format as the editable source: `MODE`, `SIZE`,
  `START`, `END`, followed by `period attenuation` rows.
- Generate pure Coleco sound data from `.sfx`; do not convert effects to tiny
  music.
- Detect simple linear segments and prefer BIOS sweep commands over expanded
  one-row-per-frame output.
- Allow the asset adder to insert both the generated data and a playable alias
  or slot reference.
- Keep music in low-priority sound areas and effects in later/higher-priority
  areas, matching Commando.
- Preview should use the same drawn data before export, so the user hears what
  the generated effect is intended to do.

Open design questions before implementation:

- Whether `play sound JumpSfx` should compile to a generated numeric slot or
  whether Amy should introduce `play effect JumpSfx` as clearer syntax.
- Whether the editor should pack repeated frames to reduce data size.
- Whether generated effects should default to area 5+ when a music table is
  present.

---

## Tiny Music - SPECIAL-04

### What it is

`tiny music` support targets the historical NewColeco `SPECIAL-04` compact music
format used by the Commando sample under `examples/tiny music/applied in a project/`.
In Amy Studio this format is played through the `sndtiny_1` / `sndtiny_2` handlers
plus a regular `_snd_table` and music pointer table such as `_commando_music`.
It is primarily a compact music/note stream, not the preferred format for short
sound effects. It is useful for melody lines, simple instruments, and musical
ornaments such as vibrato or arpeggio-like behavior.

### Current support

- `sndtiny_1` and `sndtiny_2` are emitted by the Amy Coleco runtime
- `SPECIAL-04` entries can be referenced from `_snd_table`
- music tables can trigger tiny sound slots through `play song`
- the runtime automatically keeps `AMY_FRAME_COUNTER` active when tiny sound is present
- Commando sample status: working
- Tiny Sound runtime and preview behavior are guarded by browser, compiler and GearColeco parity tests
- the Studio sound inspector decodes tempo, instrument, notes, sustain, silence, drums, special notes, and loops; it can audition one Tiny Sound channel or matching `_ch1`/`_ch2` pairs
- plain pitches, vibrato, arpeggios, channel tempo, and `$02` instrument envelopes can be edited inline with byte-local source preservation; holds, rests, drums, and special commands remain selectable but read-only
- the Sound & Music manager also recognizes complete BIOS song schedules such as `_commando_music`; its timeline shows every duration and trigger across noise plus all three tone areas, auditions the complete composition, and can insert the matching `play song` command
- complete-song trigger rows are currently inspectable and playable but not yet structurally editable; edit the referenced sound streams individually

### Integration rules

1. Keep the original tiny sound data as assembly includes.
2. Include the source that defines `_snd_table`, `sndtiny_1`, `sndtiny_2`, and the song label.
3. Install the table with `set sound table ...`.
4. Start playback with `play song ...`.

Minimal shape:

```basic
include "examples/tiny music/applied in a project/snddata_tinymusic.asm"

set sound table _snd_table areas 8
play song _commando_music
```

### CVBasic MUSIC conversion

`tools/convert-cvbasic-music.mjs` converts simple CVBasic `MUSIC` blocks into
Amy-compatible `SPECIAL-04` tiny sound assembly.

This is intended for regular legacy tracks such as:

```basic
music_gladiators:
    DATA BYTE 7
    MUSIC C5,C3,-,-
    MUSIC S,S,-,-
    MUSIC B4,G3,-,-
    MUSIC REPEAT
```

Usage:

```powershell
node tools\convert-cvbasic-music.mjs --input game.bas --output game-music.asm --prefix GameMusic --summary
```

The generated include exposes:

```basic
include "game-music.asm"

set sound table GameMusic_snd_table areas 4
play song GameMusic_music_gladiators_song
```

The generated sound table intentionally maps music to `$702B`, then `$7035`.
Those are the first ColecoVision sound areas and therefore the lowest-priority
areas when the BIOS mixer decides what reaches the SN76489. Keep music there so
sound effects can use later/higher-priority areas.

Supported in this first pass:

- up to two tonal channels, mapped to `sndtiny_1` and `sndtiny_2`
- `DATA BYTE n` tempo
- note tokens such as `C4`, `C4#`, and `C4S`
- `S` as sustain and `-` as silence
- `MUSIC REPEAT` via tiny-stream looping
- `MUSIC STOP` via a generated silence override in the song table

Not supported yet:

- three or four simultaneous tonal channels
- noise/drums from CVBasic `MUSIC`
- volume or envelope variation
- direct Studio UI import; this is currently a command-line conversion tool

### Important constraints

- `SPECIAL-04` data must keep its historical binary layout; do not reinterpret it as normal lib4ksa sound data
- tiny music playback depends on `PLAY_SOUND_SLOT`, not direct manual copying into sound areas
- tiny sound modulation reads the low byte of `AMY_FRAME_COUNTER`; if the runtime NMI is removed, effects will break
- the current validated Studio reference is `studio/examples-src/commando-tiny-music-box.alexis`

---

## Digital Sound — DSOUND (getput11 / gpdsound.s)

### What it is

Digital sound playback on the ColecoVision SN76489 PSG, authored by Amy Bienvenu
(previously Daniel Bienvenu). The routine rapidly updates the three tone-channel
attenuation registers through port `$FF` to play speech and sampled effects.

This path does not infer musical notes, PSG voices, or BIOS sweep commands from the WAV. Use the separate WAV-to-PSG reconstruction workflow for that purpose.

Original routine: `getput11/gpdsound.s` — `_play_dsound(void *sound, byte delay)`

This is a **blocking call** — PSG music and sound effects stop during playback.

### Data format

4-bit PCM encoded as nibble pairs with RLE compression.

Nibble values 1–15 encode PSG attenuation, with larger values quieter.
Value 0 is reserved as the RLE/termination marker.

**Normal byte:** two samples packed as `(hi_nibble << 4) | lo_nibble`

**RLE code:** `$00` followed by a count byte N — repeat the previous nibble N more times
(used when a value repeats more than 3 consecutive times)

**End of data:** `$00 $00` — two zero bytes terminate the stream

### Sample rate and timing

```
CVSampleRate = 3010000 / (step × 13 + 146)
```

The converter uses this legacy calibration for resampling and preview. The
ColecoVision CPU runs at approximately 3,579,545 Hz. In Gearcoleco, literal
DSound playback measured `261 + 14 * step` cycles per sample at steps 0, 1,
10 and 50. See [frame, VRAM and PSG timing](colecovision-frame-and-audio-timing.md)
for the timing model, OS7 channel ownership and measured rates.

| step | converter's target rate | quality |
|------|------------|---------|
| 0    | ~20616 Hz  | highest |
| 1    | ~18931 Hz  | high |
| 10   | ~10906 Hz  | medium |
| 50   | ~3781 Hz   | low |

### Legacy converter amplitude table

The legacy converter uses a logarithmic curve to map input sample
amplitudes to the 16 PSG attenuation levels. Its threshold table is generated as:

```javascript
// JavaScript equivalent
const table = new Array(16);
let out = 150.0;
for (let i = 15; i >= 0; i--) {
  table[15 - i] = Math.floor(1.4 * Math.floor(out) + 45) & 255;
  out /= 1.26;
}
```

### Conversion tool

Original tool: Amy's historical `wav2cvds` Visual Basic 6 project.

Two versions exist:
- `wav2cvds` — v1: RLE nibble compression, direct AY-3-8910 quantization
- `wav2cvds2` — v2: adds FFT pre-processing (`iDFT.bas`, `Vbfft.bas`) for improved
  frequency shaping before quantization. Contains the "delta compression" and better
  quality control Amy mentions. This version is more experimental.

**Integrated web version:** Amy Studio's **Audio/Voice -> DSound** dialog accepts browser-decodable audio or a microphone recording, converts it to DSound, previews the result, and can insert inline data or save an embedded project file.

Current embedded-file workflow:

```basic
asset SpeechHello from "@project/hello.dsound" codec raw
play dsound SpeechHello step 0
```

The converter's **Save + insert play snippet** action creates the project file and matching Amy source. `DSound Voice Minimal` is the smallest complete Studio example.

### Conversion pipeline (wav2cvds v1 algorithm)

**Pass 1 — Resample and quantize:**
- Read mono PCM WAV (8-bit or 16-bit; 16-bit sign-converted)
- Downsample from source rate to ColecoVision rate using linear interpolation
- Apply amplification (100–700%)
- Optionally adjust amplitude to fit the AY-3-8910 logarithmic curve
- Map each sample to the nearest AY-3-8910 volume level (1–15)
- Write one nibble per byte to a temporary file

**Pass 2 — RLE encode and pack:**
- Read nibbles from temporary file
- Group consecutive identical nibbles into runs
- Runs of 1–3: pack as normal nibble pairs (`$AA`, `$AB`)
- Runs of 4+: emit `$00` + count, then handle remainder as pairs
- Pack two nibbles per output byte
- Terminate stream with `$00 $00`

**Pass 3 — Output:**
- Write as C array (`byte dsound_data[] = { ... }`) or ASM data block

### Important constraints

- Maximum practical data size: limited by ROM space (typically 4–32 KB for a dsound clip)
- Playback blocks the CPU — NMI/music/sprites do not update during playback
- Should not be called from within an NMI handler
- Nibble value 0 must never appear as audio data (reserved for RLE/termination)
- Step value 0 gives highest quality; higher step values reduce sample rate and ROM size

## Three-channel digital audio — TriPCM

TriPCM implements Amy Bienvenu's 2009 three-channel attenuation technique. It
combines the three tone-channel volume outputs into 46 amplitude levels, then
stores bounded level deltas. One command can apply the same delta for up to
eight consecutive units, efficiently describing short amplitude ramps.

Use **Files > Audio/Voice**, open **Advanced conversion options**, and choose
**TriPCM (3 channels)**. Convert and replay the result before choosing **Save +
insert play snippet**:

```amy
asset Speech from "@project/Speech.tripcm"
play tripcm Speech
```

The advanced converter also offers optional **TriPCM dithering**. Without it,
each sample uses the nearest three-channel amplitude. With it, deterministic
error diffusion carries a small quantization residual into the next sample so
nearby over- and undershoots balance over time. Preview both results: dithering
usually improves average amplitude fidelity but may use a few more bytes.

Amy Studio also supports gapless compact-stream sequences. This is
useful for assembling a longer recording from reusable sections or giving each
section a different conversion-quality budget while keeping one fixed Z80
playback cadence:

```amy
play voxpcm VoiceSequence

asm {
VoiceSequence:
  dw VoicePartA
  db 9,1
  dw VoicePartB
  db 12,4
  dw VoicePartC
  db 17,9
  dw 0,VoiceSequence
}
```

For several sequences, a word-pointer table avoids duplicating the playback
wrapper inside a menu or loop:

```amy
play voxpcm VoiceTable[Destination]

asm {
VoiceTable:
  dw VoiceOne,VoiceTwo,VoiceThree
}
```

Each stream pointer is followed by repeat and command-boundary delay counts.
They keep output units evenly spaced despite the decoder paths having different
costs. Larger values let a lower-density stream preserve the original duration.
The first zero pointer ends the list. The following word is zero to return or a
table address to loop/continue. Each part ends in `$FF`. The player prepares
the PSG once and does not mute it between parts. Sequence playback is blocking.

VoxPCM offers seven segment qualities: `minimum`, `draft`, `tiny`, `compact`,
`balanced`, `high` and `maximum`. `minimum` is the lowest-density speech
setting. Adaptive conversion analyzes short windows relative to the whole
recording and selects among those levels. Stable passages therefore cost fewer
bytes while detailed transients receive denser data. A table may reference the
same part repeatedly without duplicating its audio payload.

To create one, open **Files > Audio/Voice**, choose **VoxPCM (adaptive)**,
select or record audio, then use **Replay converted sound**. **Save + insert
play snippet** creates every `.voxpcm` segment, the sequence table, and the
`play voxpcm` command in the current project.

`play tripcm` is blocking, uses all three tone channels, and mutes the PSG when
it finishes. Amy restores the previous display/NMI state before execution
continues. Prefer DSOUND when ROM size matters more than fidelity; use BIOS
sound tables for non-blocking music and game effects.

