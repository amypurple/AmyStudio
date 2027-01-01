# Amy Studio Workflow

## Goal
Use `studio/index.html` as the main Amy Studio environment for authoring source, generating ASM, building cartridge or ADAM media, managing embedded project assets, and testing the result.

## Steps
1. On Windows, run `tools\serve-studio.cmd`. On macOS/Linux, run `python3 -m http.server 8080` from the repository root.
2. Open `http://localhost:8080/studio/` in your browser.
3. Create or import the correct project target: ColecoVision cartridge, MegaCart, native ADAM EOS, or OS7+EOS hybrid.
4. Write Amy source in the main editor and use the source-file picker for additional editable Amy/ASM/text project files.
5. Optionally add embedded project files in the `Files` tab.
6. Reference embedded files from source with the `@project/...` path prefix.
7. Compile the project; the selected target determines whether Studio builds a ROM/MegaCart image or ADAM DSK/DDP media.
8. Run the compiled output in `Open ROM / Debugger` when behavior, graphics, input, sound, storage, or timing matters.

Compilation validates Amy, emits generated assembly, and assembles the selected project form. Cartridge targets produce ROM output; native and hybrid ADAM targets can produce bootable DSK/DDP media with multiple project files. A successful compile is not proof that the resulting ROM or media boots and behaves correctly.

## Project Targets And Outputs

Choose the target when creating the project rather than treating every build as a cartridge:

- `colecovision-cartridge`: normal OS7 cartridge ROM;
- `colecovision-megacart`: banked MegaCart ROM with fixed and switchable 16 KiB regions;
- `adam-eos-application`: native EOS application packaged on DSK or DDP;
- OS7+EOS hybrid: an ADAM boot path that keeps OS7 game compatibility while using selected EOS services.

MegaCart banking and ADAM memory mapping are different hardware contracts. `bank rom` and `bank select` describe cartridge banks; they do not select EOS RAM or firmware mappings. Native EOS projects use their project manifest, boot source, media files, and EOS-aware Amy commands instead.

An ADAM project may contain several Amy, ASM, data, and pack files. Select an editable source from the source-file picker above the editor. Edits update the project file itself, invalidate the previous build, and are included in the next exported `.amy.json` project.

### Creating an advanced target

1. Select **New Project**.
2. Choose **ColecoVision MegaCart**, **ADAM Native EOS**, or **ADAM OS7 + EOS Hybrid**.
3. For an ADAM target, choose `.dsk` or `.ddp`; cartridge and MegaCart targets always produce ROM media and therefore hide this selector.
4. Create the project, then open **FILES** to inspect the generated manifest and target-specific sources.
5. Compile once before editing. This establishes the fingerprints used by the FILES build-state indicators.

Select the target card in **New Project**. The media selector appears only for
ADAM targets, because cartridge and MegaCart projects always produce ROM media.

![Selecting the ColecoVision MegaCart target](media/amy-studio-new-megacart.png)

After creation, select **FILES**. The generated tree keeps the fixed program,
switchable banks, and `project.amy.json` manifest visible without crowding the
source-file selector.

![Generated MegaCart files](media/amy-studio-megacart-files.png)

A MegaCart starter contains `project.amy.json`, an ASM bank, and a restricted
bank-local Amy file. Native EOS and hybrid starters use their manifest to select
the memory profile and media builder. Do not copy `bank select` into an ADAM
project: MegaCart mapper reads and ADAM MIOC/EOS memory configuration are
different mechanisms.

After a successful build, `COMPILED` means that a file still matches the build,
`MODIFIED` identifies directly edited bytes, and `STALE` identifies an unchanged
textual dependent or declared output that must be rebuilt. Incremental caches
last only for the current Studio session; a page reload gives a clean reference
build.

### Native EOS media

Choose **ADAM Native EOS** when the program calls EOS directly and does not need
the ColecoVision OS7 runtime. Choose DSK for disk device `$04` or DDP for data
pack device `$08`; Amy derives the device from the selected medium. The builder
generates BOOT and loader objects, places the program in the media directory,
and currently accepts a resident program of at most 6 KiB in `$C800-$DFFF`.

The compact status reports the program size. Expand **Details** to verify the
target, final 163,840-byte DSK or 262,144-byte DDP image, boot size, RAM window,
and incremental objects reused by later builds.

![Native EOS DSK build](media/amy-studio-adam-native-build.png)

### OS7 and EOS hybrid media

Choose **ADAM OS7 + EOS Hybrid** when the game remains an OS7/ColecoVision
program but should boot from ADAM media and may use EOS storage or devices. The
starter contains editable `src/boot.asm` and `src/expansion-loader.asm` files.
The generic loader reads the padded 32 KiB game through EOS, copies it into
expansion RAM, switches the MIOC to console mode, and enters OS7 at `$0000`.

Optional `.wepk` files embedded anywhere in the project are placed after the
game and listed in the EOS directory; a generic hybrid needs none. MegaCart
`bank select` is not used for this transition because ADAM MIOC mapping and
MegaCart ROM paging are different hardware mechanisms.

![OS7 and EOS hybrid DSK build](media/amy-studio-adam-hybrid-build.png)

### Firmware and media testing

Open **ROM / Debugger**, choose **Coleco ADAM**, then use **Configure ADAM
firmware** to provide the required EOS and WP ROMs. Amy Studio stores local
firmware in browser storage but never includes copyrighted firmware in a project
export or repository. Drop a `.dsk` or `.ddp` onto the debugger to test external
media; use the compiled-output return button to switch back to the current Amy
build. Writable media state participates in save states and deterministic tests.

## Project Import And Export

The preferred exported project name ends in `.amy.json`. Amy Studio also recognizes older `.json` projects by validated content and accepts gzip-compressed `.amy.json.gz` or `.json.gz` projects. Files may be selected through **Import Project** or dropped directly onto the Studio page.

Duplicate browser download names such as `game.amy (1).json` remain importable because recognition is content-based. Import validates the project structure and embedded file data before replacing the active project.

Embedded files are part of the project export. A project does not share its private files with another `.amy.json` project unless those bytes are intentionally copied.

## Project, Files, And Docs Tabs

The left panel is split into:

- `Project`: project name, examples, compile/RAM summaries, and ROM actions
- `Files`: embedded project files, asset snippets, picture previews, and audio/voice import shortcuts
- `Docs`: live Amy language and ColecoVision documentation loaded from the repo, with document selection, reload, and local search

## Compile Status
The status box is intentionally compact. A successful compile reports the ROM
size, symbol count, selected optimization profile, main byte savings, and
whether BIOS previews or emulator actions are available.

![Successful build summary](media/amy-studio-build-output.png)

Compiler hints are summarized as `Hints: N` in the small status box. Use the
generated ASM/log output when you need the full diagnostic text.

## Debug, Replay, And Recording

Open **ROM / Debugger** after a successful compile. Configure the machine,
firmware, controllers, video chip, and optional hardware in the upper-right
controls. A source statement such as `test checkpoint "input_expression_before"`
appears in the **Checkpoint** selector after compilation.

Select a checkpoint and use **Record route** while playing normally. When the
checkpoint is reached, Amy Studio saves the input path. **Fast replay** returns
to it after a rebuild, and **After compile** performs that replay automatically.
Routes are tied to symbolic checkpoints rather than fragile instruction
addresses.

Use **RECORD BOOT** to reset and capture from the first emulated frame, or
**RECORD NOW** to begin at the current frame. Stop the capture before using
**EXPORT AVI** for full-frame Motion-JPEG video with PCM audio. **EXPORT GIF**
replays the same deterministic route at roughly 15 frames per second using a
compact 256-color palette; GIF is silent by design. The CPU/VDP, ASM, RAM,
VRAM, map, ADAM, breakpoint, and cycle
tabs remain available during development.

![ROM debugger checkpoints, replay, and recording](media/amy-studio-debugger-workflow.png)

## Embedded Files
Amy Studio can keep binary and text assets inside the exported `.amy.json` project file instead of requiring a separate disk path at compile time.

Example:

```basic
asset SpeechData from "@project/intro.dsound"
play dsound SpeechData
```

Notes:
- Embedded project files are emitted inline into the generated ASM as `db` bytes.
- Regular filesystem assets still use `incbin` and are unchanged.
- Existing demos and optimizer behavior are not altered unless a project explicitly references `@project/...`.
- The `Files` tab has a direct `Audio/Voice` shortcut to the DSOUND workflow.
- Editable embedded ASM/text files and `editors.json` can be opened directly from `Files`.
- Adding, replacing, editing, or removing a project file invalidates the previous build.
- `codec raw` is implied when the `asset` statement omits a codec.

## Picture Files And Preview
Coleco bitmap pictures are handled as grouped VDP components. Use the same base
name plus a component suffix so Studio can pair the files for preview:

- `Title.pattern.zx0`
- `Title.color.zx0`
- `Title.name.raw` or no name file when the default bitmap name table is fine

The same convention works with other supported codecs, including `.dan2`:

- `CommandoTitle.pattern.dan2`
- `CommandoTitle.color.dan2`

When you import a browser image or a 12288-byte `.pc` picture through the
`Files` tab, Studio converts it to `pattern`/`color` picture components and
opens a compression chooser. The chooser compares each candidate by:

- compressed pattern bytes
- compressed color bytes
- decompressor routine bytes linked on first use
- total first-use ROM cost
- bytes saved versus raw picture data

Use `Best total` when the picture is the only user of that codec. Use
`Smallest data` when the decompressor is already linked elsewhere or when you
are comparing pure asset payload size.

For responsiveness, the first import pass compares raw plus five quick codecs:
`mdkrle`, `nibble`, `bitbuster`, `zx7`, and `dan1`. Use `Compare all codecs` when you want
the slower exhaustive pass, including stronger but slower compressors such as
`zx0`.

Browser image imports first show a preparation step for the image conversion:
`fit`, `cover/crop`, or `stretch`, plus brightness, saturation, and smoothing.
Those controls are applied before the Coleco/TMS9918 palette quantization.
The same step includes a live ColecoVision preview rendered from the generated
`pattern`/`color` tables, not from the original browser image. Contrast and
ordered dithering controls are available there too, so visual tuning happens
before the compression comparison step.

Compression comparison uses browser workers when available. Each non-raw codec
can run in parallel; `raw` is shown immediately. If workers are blocked or not
available, Studio keeps the sequential fallback.

BitBuster note: the JavaScript codec implementation is named `bitbuster12` in
RetroCompress Lite, but Amy source and project files use the simpler
`bitbuster` name.

Typical Amy source:

```basic
picture TitleScreen:
  pattern from "@project/Title.pattern.zx0" codec zx0
  color from "@project/Title.color.zx0" codec zx0
end picture

show picture TitleScreen
```

Use `show picture Name` when you want the all-in-one path: bitmap mode setup,
component upload/decompression, default name-table preparation when needed, and
display enable. Use `upload picture Name` when your program wants to manage
screen state, NMI, sprites, or timing itself.

Preview notes:
- Studio previews pictures by matching a shared base name before `.pattern`,
  `.color`, `.name`, or `.pc`.
- If one half of a pattern/color pair is missing, Studio cannot render the full
  picture preview and the project should be fixed before relying on it.
- Current preview/decompression support covers raw, RLE-family assets, ZX0,
  ZX7, DAN1, DAN2, DAN3, Pletter, LZF, Bitbuster, and compatible `.pc` picture
  files.

## Audio/Voice → DSound
For non-blocking sampled audio in a standalone ColecoVision cartridge, choose
**PCM 4-bit (non-blocking)** in **Audio/Voice**. Import a WAV and click
**Quick add file to Amy**, or record and stop the microphone and click
**Quick add recording to Amy**. Studio saves a packed `.pcm4` project file
and inserts an `asset` declaration and `play pcm` command in Amy.

Place `play pcm` at the desired game event and keep the main loop using
`wait` with NMI enabled. PCM uses PSG tone 3. The preview uses the nominal
uninterrupted sample rate, and game logic or VBlank work can stretch playback.

The integrated `Audio/Voice → DSound` tool now supports three workflows:
- load a browser-supported audio file (`.wav`, `.mp3`, `.ogg`, `.m4a`, and similar decodeable formats)
- insert an Amy `data ... end data` block directly into source
- save the generated dsound bytes as an embedded project file for later use with `play dsound`
- record a short microphone clip directly in the browser, then convert that recording to dsound

Recommended dsound workflow:
1. Fastest path:
   - choose an audio file and click `Quick add file to Amy`
   - or record a microphone clip and click `Quick add recording to Amy`
2. Manual path:
   - open `Advanced conversion options`
   - convert first
   - then `Save as project file` or `Save + insert play snippet`
3. If you saved without auto-insert, add the asset line and `play dsound Label` in source.

There is also now a built-in example:
- `DSound Voice Minimal`
  - it ships with a tiny embedded `.dsound` project file so the full asset-based workflow compiles immediately

## Tiny Music Project Files
Converted tiny-music data can also live in the `Files` tab and be referenced
with `@project/...` from an `asset` statement or an included ASM source. Prefer
embedded files for demos that should compile in the browser without a local
filesystem layout.

## Graphics Editors

The Studio menu provides **Graphics Editors**, **Create editors.json**, and **Scan/init editors.json**. The project-local `editors.json` file describes charsets, tilemaps, metatiles/frames, sprites, and bitmap screens. It is exported with the project.

Use the scanner for recognizable data, then edit the JSON when the Studio cannot safely infer animation order, layered sprites, blank-tile meaning, or which sources compose one visual object. See [Amy Studio Graphics Editors](amy-graphics-editors-guide.md) and [Amy Studio Graphics Workflow](graphics-workflow.md).

## ROM Test And Debug

The integrated debugger can run compiled Amy output or external `.rom`, `.col`, `.dsk`, and `.ddp` media. ColecoVision requires a user-supplied 8 KiB BIOS. ADAM mode requires the corresponding user-supplied firmware set. Firmware remains local to the browser or local ignored firmware folder; Amy Studio does not distribute it.

Current debugging tools include:

- play/pause, frame stepping, rewind, timeline, and playback speed;
- Amy source-line stepping and Z80 step-into/step-over;
- CPU and VDP state plus ADAMnet/media/printer inspection in ADAM mode;
- RAM, VRAM, symbols, linker map, and stack/ASM context;
- source/address breakpoints, conditional breakpoints, and RAM watches;
- inclusive routine cycle profiling with NMI/IRQ separation;
- controller, gamepad, spinner, Roller Controller, Super Action Controller, and steering-wheel setup;
- explicit computer-keyboard routing to the native ADAM keyboard, joystick port 1, or joystick port 2;
- writable ADAM media export after a test session;
- record-from-boot and record-now gameplay capture with deterministic AVI and animated GIF export;
- named development checkpoints, recorded routes, and fast replay after recompilation;
- recorded controller scenarios and replayable `.amy-rom-test.json` files.

Under **Hardware & compatibility**, FujiNet offers three deterministic modes.
**Presence only** validates the cartridge mailbox, APPBANK mapper, NAK/error
handling and timeout paths. **TCP loopback** accepts Network Device OPEN,
STATUS, READ, WRITE and CLOSE commands and returns written bytes. **Amy Chess
peer** implements the separate edition's eight-byte relay protocol, creates or
joins a table, supplies a virtual opponent and accepts draw offers. The
**FujiNet** debugger tab shows every request and reply and can inject a lost
connection. These modes run offline.

For a ColecoVision cartridge that needs a real network connection, start the
RS232 build of FujiNet-PC with BoIP enabled on loopback, then run
`node tools/fujinet-pc-bridge.mjs 9995`. Replace `9995` with FujiNet-PC's
configured BoIP port, such as `11502` for FujiNet Go ColecoVision. If you are
serving Studio locally, pass its exact origin as the second argument.
Paste the printed token into **FujiNet-PC bridge token** in **Test & Debug**,
then select **External FujiNet-PC**. The bridge forwards cartridge commands to
the firmware, which carries out the network operations. External sessions
disable rewind and save-state restoration because the remote server cannot
rewind with the emulator.

Allow local network access for Amy Studio if your browser asks. This lets the
published Studio page reach the bridge on your own computer.

On Windows, the portable FujiNet Go ColecoVision ZIP can supply the RS232
firmware without running a second emulator. Run
`python tools/run-fujinet-pc-windows.py <extracted-folder>`, then start the
bridge with the BoIP port printed by the launcher.

The bridge supports request/reply operations used by FujiBlast. Firmware
features that push unsolicited cartridge data, such as boot-image streaming,
need additional emulator support.

The SP0256 **Voice module** selector is independent and can be enabled at the
same time. Voice is separate cartridge hardware, not a FujiNet Network Device
command.

For a game-specific server, select **Scripted JSON** and load a version 1 file:

```json
{
  "version": 1,
  "steps": [{
    "expect": { "device": 113, "command": 79, "payloadPrefix": [1, 12] },
    "response": { "replyCommand": 6, "reply": [], "connected": true }
  }]
}
```

Steps are consumed in order. `expect` may constrain `device`, `command` and a
`payloadPrefix`. `response` may set `error`, `replyCommand`, immediate `reply`,
bytes to `queue` for a later READ, and `connected`. A mismatch returns a
deterministic NAK and appears in the FujiNet trace. Scenario files are data,
not JavaScript, so loading one cannot execute host code.

Changing only a breakpoint does not modify ROM bytes. Changing source or project files makes the existing source map and compiled ROM stale and requires a rebuild.

Repository-wide automated ROM tests remain a CLI maintainer feature. See [Automated ColecoVision ROM Testing](rom-runtime-testing.md).

For cycle-sensitive VRAM code, `tools/vdpcheck.mjs` provides the shared
TMS9918A access-slot checker used with the GearColeco test core. Its report
states the enforced timing model and records chained I/O instructions. Use the
current checker for loops containing consecutive `OUT` or `IN` instructions:
older copies could miss the second access when two candidate instructions were
adjacent, so affected historical reports should be regenerated.
