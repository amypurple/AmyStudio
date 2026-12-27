# Amy Compiler Command Line

`tools/amyc.mjs` compiles an Amy source file or a multifile ColecoVision MegaCart/FujiNet APPBANK project with the same compiler, linker and Z80 assembler used by Amy Studio.

```powershell
node tools/amyc.mjs game.alexis --output --asm --opt balanced
```

Run `node tools/amyc.mjs --help` for the authoritative, version-matched option list.

## Outputs

| Option | Meaning |
|---|---|
| `--output [path]` | Write the compiled ColecoVision `.rom` or ADAM `.bin`. `--rom` remains an alias. |
| `--asm [path]` | Write generated Z80 assembly. |
| `--optimized-asm [path]` | Write assembly after optimizer passes. |
| `--symbols [path]` | Write debugger symbols. |
| `--fixed-rom-data` | Require the Amy ROM data pool to fit in $8000–$BFFF for a single-source ColecoVision cartridge. |
| `--fixed-window-report` | Report fixed-window occupancy for a flat ColecoVision ROM, including builds that link their own MegaCart banks. |

For standalone ColecoVision cartridge builds with a literal `ORG $C000` before
the deferred Amy ROM data pool, the CLI warns if the pool can be in the
switchable window. If you manage banks in assembly, put `AMY_ROM_DATA_HERE:`
in the fixed window to keep these bytes visible across bank switches.
The warning also appears in `--report-json`.

With `--fixed-rom-data`, a misplaced pool fails the build. The diagnostic
counts pool labels outside the fixed window and shows up to three names and
addresses. A pool can also overflow when its first label fits but its last bytes
extend past `$BFFF`. In either case, place `AMY_ROM_DATA_HERE:` where the
whole pool fits.

For hand-managed builds, append `--fixed-window-report` to the flat
cartridge compile. The `FIXED` line and the JSON `fixedBank` field give the
end address (exclusive), the high-water occupancy, and the bytes free through
`$BFFF`. An `ALIGN` or explicit fill consumes space. Padding inserted solely
by an origin jump past the last fixed byte does not consume the free tail.
If emitted bytes reach or cross `$BFFF`, the report shows zero bytes free.
Packaged MegaCart builds already print their fixed-bank report by default.

For a single-source MegaCart, declare a parameterless
`sub Name in bank N:` and call it by name from fixed Amy code. The CLI links
the switchable output, emits the usual fixed-bank occupancy report, and
retains bank-qualified labels in `--symbols`.
| `--report-json path` | Write the machine-readable build result and diagnostics. |
| `--report-jr-candidates` | List in-range user-ASM `jp` instructions with their relaxation or timing status. |
| `--guard-report` | Print, per source line, the protection the compiler inserted (kind, bytes at the statement, cycles), the routines linked for it, totals, and the raw form of the line. Adds an `; amy guard:` comment above each protected statement in the `--asm` listing. Changes no ROM byte. |
| `--guard-report-json path` | Write the same report as JSON (`format: "amy-guard-report-v1"`). `--report-json` carries it too, as `guardReport`. |

The ROM summary shows the output size, applicable capacity, and free bytes.
In JSON, `romBytes` is the output file size and `romUsage` describes
program occupancy before packaging. MegaCart project totals exclude mapper
bytes and sum free space across banks. FujiNet APPBANK reports capacity
within the base program window. Native ADAM outputs retain their size-only
summary because cartridge limits do not apply.

Paths in square brackets are optional. Without one, the output is written beside the source. Parent directories are created automatically. Compilation and the ROM/RAM report still run when no output option is selected.

For MegaCart images packaged by `amyc`, the `FIXED` line reports the occupied
fixed-bank span, remaining bytes and exclusive end address. The span includes
alignment and other bytes emitted by the assembler and excludes final image
padding. The same values are available in `fixedBank` in the JSON build report.
A flat ROM assembled for an external bank packer has no inferred bank report.

## Build Options

| Option | Accepted values | Default |
|---|---|---|
| `--opt` | `auto`, `off`, `safe`, `balanced`, `aggressive`, `experimental` | `balanced` |
| `--target` | `colecovision-cartridge`, `colecovision-megacart`, `colecovision-fujinet`, `colecovision-fujinet-appbank`, `adam-native-program`, `adam-disk`, `adam-data-pack` | `colecovision-cartridge` |
| `--medium` | `dsk`, `ddp`; ADAM targets only | target-dependent |
| `--memory-profile` | `colecovision-cartridge`, `colecovision-megacart`, `colecovision-fujinet`, `colecovision-fujinet-appbank`, `colecovision_legacy_sdcc`, `adam-eos-application`, `adam-os7-eos-drivers` | target-dependent |
| `--project-dir` | Directory containing files referenced as `@project/...` | none |
| `--hardware` | See the hardware list below; repeatable | none |
| `--define` | Compile-time symbol; repeatable | none |

`--opt on` remains a compatibility alias for `--opt aggressive`.

### Diagnostics

Compiler messages come in two voices: `HINT` lines (codes `B...`, plain words for a first game)
and `WARN` lines (codes `M...`, precise notes for people who know the machine). Every message ends
with its stable code in brackets. Errors name the source line and, where the compiler recognizes
the mistake, add a `Hint` and a `Did you mean` line.

| Option | Effect |
|---|---|
| `--quiet CODE[,CODE]` | Silence these coded warnings; repeatable. Errors cannot be silenced |
| `--no-hints` | Silence every beginner hint |
| `--no-notes` | Silence every machine note |

The same can be written in the source (`quiet B206`, `hints off`, or `' quiet M102` at the end of
one line). `--report-json` carries `code`, `voice`, `level`, `line`, `example` and `detail` for each
diagnostic. Silencing never changes the ROM. See [Compiler messages](amy-diagnostics.md).

### Optimization Profiles

- `auto`: selects Safe for Tiny Sound sources and Balanced otherwise.
- `off`: no assembler optimization; useful for generated-ASM debugging.
- `safe`: conservative local peepholes.
- `balanced`: recommended size/safety profile and the CLI default.
- `aggressive`: adds more speculative size optimization; validate the ROM.
- `experimental`: enables the least conservative transformations; requires runtime testing.

### Optional Hardware

Repeat `--hardware` when a build uses more than one device:

```text
sgm, sgm1, adam-sound-enhancer, adamlink,
eve-serial, orphanware-serial, micro-serial, microinnovations-serial, fujinet
```

`fujinet` is accepted on `colecovision-cartridge` and on ADAM targets with an
EOS memory profile; `colecovision-megacart` and OS7-only ADAM builds stop with
exit code 2. On a cartridge it also makes the ROM the 32 KiB FujiNet image.

### ADAM Targets

The CLI compiles the program payload for ADAM targets and emits a `.bin` by default. Complete `.dsk` and `.ddp` multifile media packaging remains an Amy Studio project operation.

### Multifile MegaCart Projects

Pass a `.amy.json` project manifest directly to build one complete banked ROM:

```powershell
node tools/amyc.mjs project.amy.json --output build/game.rom --opt balanced
```

The manifest must declare `target.platform` as `colecovision-megacart`, one
`fixed-bank` output whose first source is Amy, and any required
`switchable-bank` outputs. Switchable sources may be Amy (`kind: "amy"`), Z80
assembly (`kind: "asm"`), or binary assets (`kind: "asset"`). Paths are
resolved beside the manifest; Studio-exported manifests containing base64
`projectFiles` also work. Exported Amy/ASM symbols satisfy `call bank N, Name`
imports and the linker generates bank-switch/restore trampolines automatically.

`--asm` and `--optimized-asm` write the linked fixed-bank listings. `--symbols`
writes bank-qualified debugger symbols. The final `.rom` contains every bank;
no separate bank files need to be joined manually.

### Multifile FujiNet APPBANK Projects

Set `target.platform` to `colecovision-fujinet-appbank`. The manifest requires
one Amy `appbank-window` output and accepts `appbank-page` outputs numbered
1 through 11. A page can contain Amy, assembly, or a binary asset and may not
exceed 8192 bytes. The packager writes the `FUJI` claim, reserves the mailbox,
orders all pages, fills omitted page numbers, and adds the neutral anti-MegaCart
page when the natural image length would be 64 KiB.

```json
{
  "target": { "platform": "colecovision-fujinet-appbank" },
  "outputs": [
    { "name": "WINDOW", "type": "appbank-window", "sources": [{ "path": "main.amy", "kind": "amy" }] },
    { "name": "PAGE1", "type": "appbank-page", "page": 1, "sources": [{ "path": "pages/map.bin", "kind": "asset" }] }
  ]
}
```

## Examples

```powershell
# ColecoVision ROM, ASM, symbols and JSON report
node tools/amyc.mjs game.alexis `
  --output build/game.rom `
  --asm build/game.asm `
  --symbols build/game.sym `
  --report-json build/game.json

# Aggressive SGM build with a source feature symbol
node tools/amyc.mjs game.alexis --opt aggressive --hardware sgm1 --define DEBUG --output

# Native ADAM payload
node tools/amyc.mjs app.alexis --target adam-native-program --medium dsk --output

# Multifile 128K MegaCart project
node tools/amyc.mjs megacart-game.amy.json --output build/megacart-game.rom --symbols build/megacart-game.sym
```

Unknown options, invalid values, missing values and extra positional arguments are rejected. Exit code `0` means success, `1` means compilation/assembly failure, and `2` means invalid command-line use.

## Advanced Options

`--report-jr-candidates` does not relax ordinary `asm {}` blocks. It reports each candidate as
opaque, applied by `asm relax`, or protected by `.timed`; use `safe` or a higher profile because
`--opt off` does not run the address-dependent analyzer.

`--disable-opt-pass id` disables one named optimizer pass and may be repeated. `--experimental-record-ix` enables experimental record-array IX generation. These are compiler-development controls, not recommended release defaults.

## Guard report

```sh
node tools/amyc.mjs game.alexis --rom game.rom --asm game.asm --guard-report
```

```text
Guard report (protection the compiler inserted, per source line)
  line 9: copy Row32 count 32 to vram.name + 64
      wrapper: managed VRAM wrapper: VDP interrupt bit cleared and restored around the statement (two register writes) [+6 B at the site, about 503 cycles]
      -> raw copy Row32 count 32 to vram.name + 64
  line 11: vpoke vram.name + 5, V
      marker: $701F marker inside the routine, trailing pad [+0 B at the site, about 90 cycles]
      -> raw vpoke vram.name + 5, V
  ...
  totals: 8 guarded statement(s), 15 B at the sites, 280 B in routines linked once, about 1098 cycles of protection if each runs once; 7 line(s) have a raw form.
```

Kinds: `wrapper` (the managed VRAM wrapper), `marker` (the `$701F` marker, in a
runtime routine or around the two address bytes), `register` (a guarded VDP
register write), `frame-service` (`NO_NMI` held during `play song` and voice
statements), `zero-count` (the test in front of a run-time count), `wait` (the
safe frame wait), and `os7-route` with `guard: false` for statements that
carry no protection but still use the OS7 loop where a raw form exists.

The cycles are tabulated from measurements (GearColeco test core, real OS7,
NTSC): the cost of the protection alone, per execution of the statement. They
are not computed from the program, and they say nothing about how often a line
runs; use the frame profiler for that. Two adjacent wrapped statements share
one wrapper (the compiler drops the pair of calls between them); the totals
count it once and say so.

The listing comments come from a second transpile made on the side and are
carried over to the real listing, so the code that is assembled is the same
with and without the option: a comment line between two instructions would
keep a peephole from pairing them. The line number is the statement's line in
the source after `include` expansion. The report covers single-source builds
through `amyc`; multi-file MegaCart manifests are not covered yet.
