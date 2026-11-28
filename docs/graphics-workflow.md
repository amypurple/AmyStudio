# Amy Studio Graphics Workflow

Amy Studio can import, preview, edit, compress, embed, and use ColecoVision graphics without requiring an external asset directory. External tools such as Amy's CV Paint remain useful, but they are optional inputs rather than the only workflow.

For the complete `editors.json` schema and editor kinds, see [Amy Studio Graphics Editors](amy-graphics-editors-guide.md).

## Choose the graphics model first

The TMS9918 representation determines which files and editor are appropriate:

| Goal | Data | Editor |
|---|---|---|
| 8x8 characters or game tiles | PATTERN, optionally COLOR | `charset` |
| Full screen, menu, board, or level | NAME plus shared PATTERN/COLOR | `tilemap` |
| Small object made from characters | NAME values plus shared PATTERN/COLOR | `frames` or `metatiles` |
| Hardware sprite artwork | sprite PATTERN; color normally comes from attributes | `sprite-patterns` |
| Full Mode 2 bitmap picture | PATTERN and COLOR, optional NAME | `bitmap-screen` |

Do not describe a 7x3 tile boss as a full screen, or a 2x2 NAME-table object as a hardware sprite. The editor must match what the VDP actually displays.

## Import a browser image

1. Open **Files**.
2. Choose **Picture/Graphics** and select an image.
3. Select fit, crop/cover, or stretch.
4. Adjust brightness, saturation, contrast, smoothing, and ordered dithering while watching the final TMS9918 preview.
5. Choose **Convert and compare compression**.
6. Select the smallest total first-use ROM cost, smallest data, or another measured codec candidate.
7. Add the generated PATTERN/COLOR and optional NAME files to the project.

The preview is rendered from the converted TMS9918 tables, not the original image. Browser conversion time is not Z80 decompression time.

## Import existing ColecoVision graphics

The importer and preview paths recognize common Amy/Coleco components and compatible legacy formats, including PATTERN, COLOR, NAME, `.pc`, `.grp`, `.sc2`, ICVGM `.dat`, and PowerPaint-compatible data where identified.

Use matching base names so Files can group picture components:

```text
Title.pattern.zx0
Title.color.zx0
Title.name.raw
```

The NAME component may be omitted for a standard sequential bitmap name table. Game screens and levels normally require their real NAME data.

## Preview project graphics

The purple eye action in **Files** opens a picture or tileset preview when enough components can be identified. Depending on the data, the preview can:

- render a full screen;
- render a tileset and show tile indexes on hover;
- toggle associated sprite attributes;
- use clean, RF, composite, CRT-TV, or CRT-monitor preview filters.

Filters are visual only. They never modify project bytes. Editor grids, selections, and highlights are interface elements and should not be treated as game pixels.

## Create or scan `editors.json`

Open the Studio menu and use:

- **Graphics Editors** to open configured editors;
- **Create editors.json** to create a minimal configuration;
- **Scan/init editors.json** to propose editors from recognizable source blocks and project files.

The scan also follows recognizable VDP uploads in Amy source. It pairs
pattern and color uploads at the same offset, proposes editors for sprite
patterns and NAME-table regions, and lists uploads it could not resolve.
Use the [Object Composer](object-composer.md) for assets that combine
tile art with sprite layers.

Scanning can identify data formats, codecs, dimensions, and straightforward uploads. It cannot infer artistic intent, animation order, sprite layering, collision boxes, blank-tile meaning, or semantics hidden in inline ASM. Edit `editors.json` directly in **Files** to supply those facts.

The file is embedded in the Amy project and included in `.amy.json` exports.

## Edit and save

Current editors support these round trips:

- inline Amy `data ... bytes`, `bitmap8`, or `sprite16` blocks are rewritten in their original source form;
- raw project files are replaced with edited bytes;
- compressed files are decoded, edited, recompressed, then decoded again to verify exact saved bytes;
- multi-source sprite animations return each frame to its original source;
- linked PATTERN and COLOR sources remain separate.

Editor operations include undo/redo and the relevant copy, cut, paste, selection, animation, zoom, grid, pan, or drawing tools for each editor kind.

## Use the files in Amy source

A complete picture can be declared and shown directly:

```basic
picture TitleScreen:
  pattern from "@project/Title.pattern.zx0" codec zx0
  color from "@project/Title.color.zx0" codec zx0
end picture

show picture TitleScreen
```

Use `show picture` for the managed all-in-one path. Use `upload picture` when the game must control NMI, display state, sprites, or update timing itself.

For several consecutive uploads, use one explicit programmer-owned batch:

```basic
nmi off
copy TilePatterns count 2048 to vram.pattern
copy TileColors count 2048 to vram.color
nmi on
```

Amy keeps automatic protection outside the block and elides redundant per-upload
wrappers inside it. Never place `wait` or blocking input inside the batch.

Other graphics files can be declared as assets and copied or decompressed to the appropriate VRAM table. Verify the target address and VDP mode rather than assuming every PATTERN or NAME table starts at the same address.

## Compression decisions

The picture importer can compare enabled codecs on demand. Keep these values separate:

- compressed asset bytes;
- decompressor/library bytes linked on first use;
- total ROM cost;
- expected Z80 decompression family/speed;
- browser compression and verification time.

Raw plus a quick codec subset is evaluated first for responsiveness. Use **Compare all codecs** only when the extra analysis is useful.

The repository also provides a CLI-only TMS9918 bitmap optimizer:

```powershell
node tools/optimize-tms9918-bitmap.mjs --help
```

Lossless mode automatically tests every strategy used by `Graphics` > `Mode 2 Repacker` for each requested codec and preserves every rendered color index. Controlled candidates are explicitly lossy and require visual budgets. The tool writes separate candidates and rejects equal-size or larger results; it does not overwrite the original input.

When code rewrites tiles during play, add `--preserve-tiles 4,12-15,0x20` (decimal or hexadecimal indexes). The CLI restores the original eight PATTERN and COLOR bytes for each protected tile after every candidate repack, so animation code can continue to depend on its original byte representation.

## Verify the result

1. Compile the real project at the intended optimization level.
2. Preview the files to catch grouping or palette mistakes.
3. Run the ROM in **Open ROM / Debugger**.
4. Inspect NAME, PATTERN, COLOR, sprite attributes, and VDP registers when the rendered result differs.
5. Record a checkpoint and visual baseline for deterministic important screens.
6. Test NTSC and PAL timing when decompression or animated loading occurs during gameplay.

An editor preview proves the project bytes can be interpreted. The emulator proves the game uploaded them to the right VRAM tables with the right VDP state.
## Graphics compression refinement

After editing a Graphics II bitmap or tile-screen charset, use `Graphics` > `Mode 2 Repacker`. It compares visually equivalent TMS9918 row encodings using the project's existing compression codec. Apply is enabled only when the displayed color index of every pixel is identical and the compressed PATTERN plus COLOR total is smaller.

For tile screens, keep the normal 2,048-byte 256-character pattern and color tables with a separate NAME table. The repacker optimizes those two charset tables directly; it does not convert them to 6,144-byte bitmap tables.

