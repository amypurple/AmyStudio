# Compression / Decompression Suite

## External Sources
- `../z80 compiler/cvdevkit_libs_asm_refactored/compression/` – ZX0, ZX7, LZ4, Exomizer, RLE, APUltra implementations.
- `../AmysCVAssembly/docs/INCBIN_ADVANCED_FEATURES_RESEARCH.md` – Detailed comparison of assemblers supporting inline compression directives.
- `../Novembre/compression-tests/project2/warrior_src/` – Battle-tested VRAM decompressors (ZX0/ZX7/Bitbuster/DANx/LZF/MDK RLE/Pletter) plus sample assets.

## Repository Layout
```
src/
  compression/
    zx0_vram.asm
    zx1_vram.asm
    zx2_vram.asm
    aplib_vram.asm
    megalz_vram.asm
    exomizer_vram.asm
    zx7_vram.asm
    nibble_vram.asm
    bitbuster_vram.asm
    dan1_vram.asm
    dan3_vram.asm
    lzf_vram.asm
    mdkrle_vram.asm
    pletter_vram.asm
assets/
  compressed/
    warrior/
      pattern.zx0
      color.zx7
      pattern.nibble
      color.nibble
```

## Official Studio Codecs

Amy Studio's picture and tile import chooser includes AMYZ, UPKR, MSC1,
DAN1/DAN2/DAN3, ZX0/ZX1/ZX2/ZX7, aPLib, MegaLZ, Exomizer, Pletter, BitBuster,
Nibble, LZF, and MDK-RLE.

### AMYZ

AMYZ is Amy's compression format for direct-to-VRAM asset uploads. Select
**AMYZ** when comparing codecs for an asset or use one of these forms in Amy:

- `decompress amyz Packed to vram.pattern` uses an embedded 15-byte table.
- `decompress amyzt Packed to vram.pattern` uses fixed buckets with no table.
- `decompress amyzshared Packed with table Widths to vram.pattern` uses a shared 15-byte table.
- `decompress amyzfast Packed with table Expanded to vram.pattern` uses an expanded 45-byte table.

`zx1` is byte-compatible with Einar Saukas' official ZX1 standard stream. Amy's 127-byte decoder writes directly to ColecoVision VRAM. Four complete 12,288-byte bitmap pictures pass exact round-trip checks and GearColeco VRAM validation; Warrior and a long-literal stress case also pass every optimizer profile.

`zx2` is byte-compatible with Einar Saukas' official ZX2 v1.1 stream. Its 115-byte direct-to-VRAM decoder is smaller than ZX1, while its 255-byte match window can produce larger payloads. All 22 Pattern/Color tables from the eleven-picture corpus match `zx2.exe` byte for byte and round-trip exactly; Warrior and a synthetic long-literal case pass exact GearColeco VRAM validation under every optimizer profile.

`aplib` uses Amy Studio's browser encoder and a compact 244-byte public-domain SMSlib-derived decoder adapted for plain ColecoVision VRAM addresses. Its size is unchanged across Amy's optimization profiles. The former unrolled decoder was 348 bytes and faster, but used the same raw aPPack-compatible stream. The compact Z80 routine writes directly to VRAM, preserves IX/IY, and requires NMI-safe use like the other LZ VRAM codecs. The official aPLib package and `appack.exe` are test references only and are not redistributed by Amy Studio.

`megalz` uses an independently written JavaScript encoder and decoder for the documented MegaLZ V4/DEC40 stream. Its 162-byte optimized Z80 routine writes directly to VRAM. The JavaScript decoder restores all 22 corpus streams produced by MegaLZ v4.89, while the JavaScript encoder reaches the same optimal size on every table and its streams are accepted by the reference decoder. Warrior passes complete Pattern/Color VRAM validation in GearColeco under all five optimization profiles.

`exomizer` uses an independent JavaScript encoder/decoder for Exomizer 2 raw P0 streams and a 226-byte direct-to-VRAM Z80 decoder. It conditionally reserves a 256-byte-aligned 156-byte work table. Official P0 fixtures and browser-generated streams round-trip exactly; GearColeco validates synthetic data and the complete Warrior Pattern/Color tables under all five optimization profiles. The browser encoder prioritizes deterministic output over matching the official optimizer's ratio, so the chooser measures every candidate and retains RAW whenever compression would grow the project.

`nibble` is the official Studio name for the legacy `DAN0nibble`-derived codec. It uses RLE commands plus 16-value data-stream references, with a 2026 relocatable header for browser project files.

### Related external format: libcv RLE + Huffman

Philipp Klaus Krause's `libcv` / `libcvu` toolchain includes an RLE-plus-Huffman
graphics format with a resource-specific generated model. Amy Studio validates
and documents it as ColecoVision development heritage and comparison evidence;
it is not one of Studio's selectable codecs. A 42-picture exact-round-trip study
found a 4,098-byte median payload, usually ranking 14th or 15th among the measured
methods. A separate compact canonical-model experiment also lost to ZX2 before
decoder cost, so no Amy runtime was adopted.

The quick image-import pass keeps the established fastest candidates. The full "Compare all codecs" pass evaluates the enabled compressors. Browser compression/verification timings are not presented as Z80 decompression speed; the chooser uses a separate `Z80/VDP runtime` class so direct streams are not unfairly compared with LZ codecs that can do VRAM back-copy.

## Workflow
1. Export/compress assets with standalone tools (e.g., `zx0.exe`) or reuse Warrior binaries for validation.
2. Place compressed output + metadata into `assets/compressed/<project>/`.
3. Include the matching decompressor routine and `incbin` the compressed blob from assembly.
4. Document usage by adding a row to `docs/routines/<algo>.md`.

## TODO
- [ ] Port remaining Warrior decompressors (Bitbuster, DANx, Pletter, LZF, MDK-RLE) into sample ROMs or tests.
- [ ] Write wrappers for ZX0/ZX7 packers (PowerShell + Python) inside `tools/compress.py`.
- [ ] Provide benchmarks comparing ratio vs. CPU time for each codec.
