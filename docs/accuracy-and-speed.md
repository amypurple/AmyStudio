# Accuracy and Speed: how Amy Studio checks itself

Every layer between what you type or draw and the bytes in the cartridge has an
instrument that measures it. Each one is a single command, prints one PASS line
with its numbers, and fails loudly when a later change makes things worse.

| Layer | Command | What it proves |
| --- | --- | --- |
| Z80 assembler | `node tools/test-z80-opcode-matrix.mjs` | All 808 documented Z80 instructions, built from the opcode tables, assemble to exactly the right bytes; 39 alternate spellings too |
| Amy to Z80 | `node tools/fuzz-amy-compiler.mjs --programs 40 --seed 1` | Random programs give the same RAM in every optimizer profile and match a reference interpreter |
| Autocomplete and help | `node tools/test-amy-snippet-accuracy.mjs` | Every statement the editor suggests, and every statement in the reference, is accepted by the real compiler |
| Autocomplete ranking | `node tools/test-autocomplete-engine.mjs` | Context slots, word matching, placeholders, reach and time per keystroke |
| editors.json scan | `node tools/test-graphics-editor-inference.mjs` | The scan understands VDP uploads; coverage over the whole example library |
| Drawing to graphics data | `node tools/test-picture-accuracy.mjs` | A picture that already obeys the TMS9918A rules converts pixel for pixel in all modes |

The fuzzer needs the ColecoVision BIOS (`AMY_COLECO_BIOS`); the others need
nothing.

## Rules the compiler now guarantees

These came out of the fuzzer. Each line was a real wrong result before.

**Intermediates are 16 bits when a byte would lose something.** When a byte
variable receives a formula in which a division, a remainder or a right shift
is applied to something that contains `+`, `-`, `*` or `<<`, the formula is
computed at 16 bits and only the final store keeps the low byte.

```basic
u8 A = 0
u8 B = 117
sub start:
  A = ((B << 3) >> 1)
  loop forever
end sub
```

`A` is 212 (936 shifted right, low byte), not 84.

**A literal dividend takes the sign of the divisor.** `1885 / V` and
`1885 mod V` with a signed `V` are signed operations.

**A parenthesised constant is a value, never an address.** `if P > (100 + 200)`
compares with 300.

**Compound assignments accept everything the long form accepts.** `F += T`,
`B *= 5131`, `A |= Q` compile whenever `F = F + (T)` does, and a constant wider
than a byte keeps its low byte for a byte target.

**A byte formula no 8-bit path accepts is computed at 16 bits.** `H = G * -11`
and `R = (B mod 2) * 1768` compile and keep the low byte.

**`halt`** stops the Z80 until the next interrupt, as the reference always said.

## Z80 spellings the assembler accepts

Besides the canonical forms: `sub a,b`, `and a,b`, `xor a,b`, `or a,b`,
`cp a,b`; `add b`, `adc b`, `sbc b`; `jp hl`, `jp ix`, `jp iy`; and `(ix)`,
`(iy)` for `(ix+0)`, `(iy+0)`.

## Speed

Assembling was dominated by two loops that re-walked the symbol tables for
every jump and every expression. Both now build their lookup once per pass.
On the largest example the whole build went from 4085 ms to 2884 ms, and the
ROMs of 70 examples are byte for byte the same before and after.

Autocomplete ranking takes about a third of a millisecond per keystroke with
the full catalog and 800 project symbols.
