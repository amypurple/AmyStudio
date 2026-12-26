# Amy Studio MegaCart project layout

The reference project follows the proven CVBasic MegaCart organization while keeping banks visible as project files.

- The final physical 16 KB bank is permanently mapped at `$8000-$BFFF`. It contains the cartridge header, startup, NMI, shared runtime, game state, and bank-selection helpers.
- A selected physical bank is mapped at `$C000-$FFBF`. The last 64 bytes, `$FFC0-$FFFF`, are mapper addresses and are not data capacity.
- Reading `$FFC0 + bank` selects a physical bank. This read is a hardware side effect and must never be removed as an apparently unused load.
- Amy logical `BANK 1` corresponds to physical bank 0, matching CVBasic's user-facing numbering.
- Bank-local labels can share `$C000` addresses, so symbols must carry a bank identity. A plain 16-bit pointer is insufficient outside the selected bank.
- NMI code, generic decompression entry points, and code that changes banks belong in the fixed area. Data such as scenes, graphics, dialogue, levels, and music are the safest first banked resources.

The reference uses separate fixed and switchable output files. Amy accepts
`bank rom 128` and `bank select 1`. Selection emits a protected mapper-read
helper that survives every optimization level. A switchable output may contain
ASM, binary data, or restricted bank-local Amy procedures and ROM `data`.

`bank n` is reserved as the section-boundary syntax chosen in the earlier architecture study. The linker, debugger, symbols, breakpoints, trace, and profiler now preserve repeated `$C000` identities as `(bank,address)`. Amy still rejects monolithic `bank n` sections because ordinary Amy source has no relocatable-object ABI; switchable banks must remain separate declared project outputs. This avoids creating a flat ROM that only appears banked.

The project manifest remains authoritative for bank-file ownership and final IDE packaging.

## 64 KB compatibility form

ColecoDS and GearColeco can distinguish a 64 KB MegaCart-style image from the Activision 64 KB mapper when the image has no cartridge header in physical bank 0 and has `55 AA` in the final fixed bank. Amy Studio therefore accepts `bank rom 64` and tests a four-bank image in GearColeco. This is a compatibility format rather than the conservative hardware default: documentation for physical MegaCart boards commonly recommends a 128 KB image, duplicating 64 KB content when necessary.

## Studio project build

The New Project dialog creates one `fixed-bank` output and editable
`switchable-bank` ASM/Amy files in `project.amy.json`. The normal Compile button
assembles those outputs and packages the complete MegaCart ROM. Logical project
bank 1 maps to physical mapper bank 0, matching `bank select 1` and CVBasic.

Multiple ASM source files in one output are assembled together in manifest
order, so only the first file should establish `org $C000`; following files may
continue with labels and data. Bank-local Amy deliberately rejects top-level
execution and mutable global initialization. Public procedures and data are
listed in the output's `exports`, then fixed Amy code may use:

```amy
call bank 2, Bank2Setup
copy Bank2Data from bank 2 count 8 to vram.name
copy Bank2Data from bank 2 count 8 to BankBuffer
decompress mdkrle Bank2Compressed from bank 2 to vram.name + 32
```

These operations use fixed-bank trampolines and restore the caller's bank.
Parameters, function returns, and arbitrary implicit cross-bank references are
still rejected rather than being simulated with unsafe flat addresses.

## Incremental bank builds

Studio fingerprints each declared switchable output from its manifest entry,
source bytes, ROM size, and build configuration. Recompiling an unchanged
project reuses unchanged switchable banks. Editing one bank rebuilds that bank
without recompiling unrelated banks, then conservatively relinks the fixed
bank and packages a fresh final image.

The FILES panel shows the source as `MODIFIED` when its bytes changed and its
output as `STALE` when a dependency changed. The cache lasts for the current
Studio session only. A reload or explicit clean environment remains the
reference build, and automated tests require its ROM to be byte-identical to
the incremental result.

## RAM addresses, table alignment and fixed imports

Use `at` to pin a global to an address in the target's user RAM window,
or `align` to start it on the next power-of-two boundary. An address and
an alignment are alternative placement attributes. Specify the placement
before an optional initializer. Amy checks the full allocation for
overlaps and for available RAM. It counts any gap below the highest
allocation when reporting stack headroom. Stack locals, packed boolean
scalars, records and BCD declarations do not take placement attributes.

```amy
u8 State at $7251
u8 Ring[32] align 256
data Lookup in fixed bytes align 256
    7, 11, 19
end data
```

`data Lookup bytes align 256` aligns a table in the ordinary ROM data
pool. The boundary is a power-of-two literal and alignment padding counts
against the containing window. Add `in fixed` on a ColecoVision fixed-bank
source to keep the table visible during bank switches.

In a multifile MegaCart build, a switchable ASM or Amy source can
declare `import fixed State, Lookup`. The linker supplies absolute
assembler symbols for use in assembly, including an Amy `asm {}` block.
The symbols carry addresses. Use an explicit memory operand to read or
write the bytes. If the fixed build moves an imported symbol, the
dependent bank is rebuilt. An undefined or ambiguous import fails the
link.

```asm
org $C000
import fixed State, Lookup
export Setup
AMY_UPROC_Setup:
    ld a,(Lookup)
    ld (State),a
    ret
```

Fixed Amy code can reach this export with `call bank 1, Setup` when the
file belongs to logical bank 1. A source `export` is equivalent to
listing the name in the bank's manifest `exports`. ASM routines called
with `call bank` use the `AMY_UPROC_` prefix and must follow the banked
procedure calling convention. Fixed ROM and shared RAM remain mapped
while a switchable bank runs.
