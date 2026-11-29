import { createProjectFileCreationAddon } from "./addons/projectFileCreationAddon.js";
import { codecDecodeTimingSortKey, summarizeCodecDecodeTiming } from "./codecDecodeTiming.js?v=20261129-timing-sort";
import { createProjectFileDsoundAddon } from "./addons/projectFileDsoundAddon.js?v=20260918-files-audit";
import { isGraphicsEditorsProjectFile, parseGraphicsEditorsConfig } from "./graphicsEditorMetadata.js?v=20260808-inline-byte-data";
import { inferGraphicsEditorsFromSource, mergeInferredEditors } from "./graphicsEditorInference.js?v=20261127-source-inference";
import { TMS9918_PALETTE, drawTmsTileToContext } from "./graphicsTms9918.js?v=20260724-compact-mode2-colors";
import { isEditableProjectTextPath, openProjectTextEditor } from "./projectFileTextEditor.js?v=20260729-project-asm-editor";
import { inspectProjectSoundFile, inspectSoundTableSource } from "./soundTableInspector.js?v=20260912-song-timeline";
import { buildColecoBassNote, buildColecoEchoTone, buildColecoNoise, buildColecoSoundCommand, buildColecoToneNote, COLECO_NOISE_MODES, describeColecoSoundEvent } from "./colecoSoundNotes.js?v=20260905-sfx-sweeps";
import { previewColecoSoundEvents, scheduleColecoSoundSequence, sliceColecoPreviewEvents, startColecoSoundPreview } from "./colecoSoundPreview.js?v=20260907-selection";
import { connectColecoMidiInput, midiHoldFrames } from "./colecoMidiInput.js?v=20260903-midi-duration";
import { createColecoSoundTerminal, decodeColecoSoundSegment, insertColecoSoundEvents, moveColecoSoundEvent, replaceColecoSoundSegment } from "./colecoSoundSequence.js?v=20260903-sequencer";
import { decodeTinySoundSource, describeTinySoundCommand, insertTinySoundByteAfter, removeTinySoundByte, replaceTinySoundByte, resizeTinySoundNoteSteps, scanTinySoundStreams, tinyDecoratedNoteCode, tinyInstrumentEnvelope, tinyNoteChoices, tinyPlainNoteCode } from "./colecoTinySound.js?v=20260911-tiny-rhythm";
import { addColecoSoundToTableSource, buildColecoSoundTableSource, buildTinySoundStarterSource, colecoSoundAreaAddress, insertColecoSoundPlayback, insertColecoSoundTableSource, insertTinySoundSongPlayback, prepareTinySoundImport } from "./colecoSoundTableBuilder.js?v=20260907-safe-play-insert";
import { buildColecoBiosArrangement, colecoBiosArrangementFrames, scheduleColecoBiosArrangement } from "./colecoBiosArranger.js?v=20260911-offsets";
import { scheduleColecoMusicSong } from "./colecoMusicSong.js?v=20260912-song-timeline";
import { initialAnimationFrameBytes } from "./graphicsEditorBuilder.js?v=20260912-guided-editor-builder";
import { megaCartOutputFingerprint, projectFileContentFingerprint } from "./megaCartProjectBuild.js?v=20261007-incremental-bank1";
import { affectedAmySourcePaths } from "./amySourceBundle.js";

export function createProjectFileUiHelpers({
  els,
  getProject,
  setProjectFiles,
  clearCompiledArtifacts,
  saveProjectToStorage,
  insertTextIntoSource,
  commitProjectSourceText,
  openProjectSourceFile,
  setStatus,
  ensureProjectFilePathCandidate,
  assetNameFromProjectPath,
  normalizeProjectFilePath,
  normalizeProjectFiles,
  fileKindFromPath,
  formatByteSize,
  projectFileBytes,
  bytesToBase64,
  dsoundBytesToPreviewSamples,
  threeChannelPcmBytesToPreviewSamples,
  cvSampleRate,
  detectCodecFromName,
  decompressBytes,
  compressBytes,
  evaluatePictureCompressionCandidates,
  selectPictureCompressionCandidate,
  buildPictureProjectFileEntriesFromCandidate,
  pictureQuickCompressionCodecs,
  imageFileToColecoBitmapTables,
  colecoBitmapTablesToImageData,
  imageFileToPictureProjectFileEntries,
  patternBytesToColecoBitmapTables,
  colorBytesToColecoBitmapTables,
  grpBytesToColecoBitmapTables,
  sc2BytesToColecoBitmapTables,
  isIcvGmDatText,
  icvgmDatTextToColecoTileTables,
  icvgmDatTextToColecoBitmapTables,
  pcBytesToColecoBitmapTables,
  pcFileToPictureProjectFileEntries,
  powerPaintBytesToColecoBitmapTables,
  powerPaintFileToPictureProjectFileEntries,
  isPictureProjectFile,
  pictureComponentFromPath,
  previewPictureProjectFile
}) {
  const TMS_PALETTE = TMS9918_PALETTE;

  const CODEC_Z80_RUNTIME = {
    raw: { rank: 0, label: "direct VRAM upload", note: "No decompressor; largest data." },
    mdkrle: { rank: 1, label: "fast RAM/ROM->VRAM", note: "RLE stream writes directly to VRAM." },
    nibble: { rank: 1, label: "fast RAM/ROM->VRAM", note: "DAN0nibble stream writes directly to VRAM." },
    lzf: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    zx0: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    zx1: { rank: 3, label: "LZ VRAM back-copy", note: "Official ZX1 stream; JS time is not Z80/VDP runtime." },
    zx2: { rank: 3, label: "LZ VRAM back-copy", note: "Official ZX2 stream; compact decoder, 255-byte window." },
    aplib: { rank: 3, label: "LZ VRAM back-copy", note: "Compact stream; JS time is not Z80/VDP runtime." },
    megalz: { rank: 3, label: "LZ VRAM back-copy", note: "DEC40-compatible stream; JS time is not Z80/VDP runtime." },
    exomizer: { rank: 4, label: "table-driven LZ VRAM back-copy", note: "Uses 156 bytes of CPU RAM. Amy Studio reserves its aligned workspace; never overlap it." },
    msc1: { rank: 2, label: "fast ROM/RAM->VRAM sequence copy", note: "Four-byte matches are reread from the compressed stream; no VRAM reads." },
    zx7: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    dan1: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    dan2: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    dan3: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    pletter: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." },
    bitbuster: { rank: 3, label: "LZ VRAM back-copy", note: "JS time is not Z80/VDP runtime." }
  };

  function z80RuntimeForCodec(codec) {
    return CODEC_Z80_RUNTIME[String(codec || "").toLowerCase()] || {
      rank: 9,
      label: "unknown runtime",
      note: "No Z80/VDP runtime class assigned."
    };
  }

  function z80RuntimeForCandidate(candidate) {
    const fallback = z80RuntimeForCodec(candidate?.codec);
    return {
      rank: candidate?.z80RuntimeRank ?? fallback.rank,
      label: candidate?.z80RuntimeLabel || fallback.label,
      note: candidate?.z80RuntimeNote || fallback.note
    };
  }
  function assetSnippetForEntry(entry, assetName) {
    const normalizedPath = normalizeProjectFilePath(entry.path);
    const codec = String(entry?.codec || (["dsound", "tripcm"].includes(entry.kind || fileKindFromPath(entry.path)) ? "raw" : "")).toLowerCase();
    return codec && codec !== "raw"
      ? `asset ${assetName} from "${normalizedPath}" codec ${codec}`
      : `asset ${assetName} from "${normalizedPath}"`;
  }

  function insertProjectFileAssetSnippet(entry) {
    const assetName = assetNameFromProjectPath(entry.path);
    const snippet = assetSnippetForEntry(entry, assetName);
    insertTextIntoSource(snippet, { beforeProcedures: true });
    setStatus(`Inserted asset reference for ${entry.path}.`);
  }

  function insertProjectFilePlaySnippet(entry) {
    const assetName = assetNameFromProjectPath(entry.path);
    const playKind = fileKindFromPath(entry.path) === "voxpcm" ? "voxpcm" : (entry.kind || fileKindFromPath(entry.path));
    const stepSuffix = Number.isFinite(entry?.dsoundStep) && entry.dsoundStep > 0
      ? ` step ${entry.dsoundStep}`
      : "";
    const snippet = [
      assetSnippetForEntry(entry, assetName),
      playKind === "tripcm"
        ? `play tripcm ${assetName}`
        : (playKind === "voxpcm"
          ? `play voxpcm ${assetName}`
          : `play dsound ${assetName}${stepSuffix}`)
    ].join("\n");
    insertTextIntoSource(snippet, { beforeProcedures: true });
    setStatus(`Inserted dsound reference for ${entry.path}.`);
  }

  function pictureGroupNameFromPath(path) {
    const bare = normalizeProjectFilePath(path).slice("@project/".length).replace(/\\/g, "/");
    const file = bare.split("/").pop() || "Picture";
    const withoutCodec = file.replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "");
    const withoutComponent = withoutCodec.replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam)$/i, "");
    return assetNameFromProjectPath(withoutComponent || file);
  }

  function insertProjectFilePictureSnippet(entry) {
    const project = getProject();
    const pictureName = pictureGroupNameFromPath(entry.path);
    const targetPrefix = normalizeProjectFilePath(entry.path)
      .replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "")
      .replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam)$/i, "")
      .toLowerCase();
    const group = (project.projectFiles || []).filter((candidate) => {
      const normalized = normalizeProjectFilePath(candidate.path).toLowerCase();
      const withoutCodec = normalized.replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "");
      return withoutCodec.replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam)$/i, "") === targetPrefix;
    });
    const patternFile = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "pattern");
    const colorFile = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "color");
    const nameFile = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "name");
    const isIcvGmTileGroup = [patternFile, colorFile, nameFile].every((candidate) => String(candidate?.source || "").startsWith("icvgm-"));
    const isRawShortTileGroup = patternFile && colorFile && nameFile
      && projectFileBytes(patternFile).length === 2048
      && projectFileBytes(colorFile).length === 2048
      && projectFileBytes(nameFile).length === 768;
    if (patternFile && colorFile && nameFile && (isIcvGmTileGroup || isRawShortTileGroup)) {
      insertProjectFileTileScreenSnippet(pictureName, { patternFile, colorFile, nameFile });
      return;
    }
    const componentOrder = ["pc", "pattern", "color", "name"];
    const lines = [`picture ${pictureName}:`];
    for (const component of componentOrder) {
      const found = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === component);
      if (!found) continue;
      const codec = String(found.codec || detectCodecFromName?.(found.path) || "raw").toLowerCase();
      if (component === "pc" && codec !== "raw") {
        setStatus("Compressed .pc picture groups can be previewed, but show picture currently needs separate compressed pattern/color files or a raw .pc file.");
        return;
      }
      const componentName = component === "pc" ? "pattern_color" : component;
      lines.push(codec && codec !== "raw"
        ? `  ${componentName} from "${normalizeProjectFilePath(found.path)}" codec ${codec}`
        : `  ${componentName} from "${normalizeProjectFilePath(found.path)}"`);
    }
    lines.push("end picture", "", `show picture ${pictureName}`);
    insertTextIntoSource(lines.join("\n"), { beforeProcedures: true });
    setStatus(`Inserted picture reference for ${pictureName}.`);
  }

  function insertProjectFileTileScreenSnippet(screenName, { patternFile, colorFile, nameFile }) {
    const patternAsset = assetNameFromProjectPath(patternFile.path);
    const colorAsset = assetNameFromProjectPath(colorFile.path);
    const nameAsset = assetNameFromProjectPath(nameFile.path);
    const assetLine = (entry, assetName) => assetSnippetForEntry(entry, assetName);
    const uploadLine = (entry, assetName, target, count) => {
      const codec = String(entry?.codec || detectCodecFromName?.(entry?.path || "") || "raw").toLowerCase();
      return codec && codec !== "raw"
        ? `decompress ${codec} ${assetName} to ${target}`
        : `copy ${assetName} count ${count} to ${target}`;
    };
    const lines = [
      assetLine(patternFile, patternAsset),
      assetLine(colorFile, colorAsset),
      assetLine(nameFile, nameAsset),
      "",
      "tile screen",
      uploadLine(patternFile, patternAsset, "vram.pattern", 2048),
      "duplicate mode 2 text patterns",
      "load mode 2 text colors ColorTable",
      uploadLine(colorFile, colorAsset, "vram.color", 2048),
      uploadLine(nameFile, nameAsset, "vram.name", 768),
      "screen on"
    ];
    insertTextIntoSource(lines.join("\n"), { beforeProcedures: true });
    setStatus(`Inserted tile-screen asset loading for ${screenName}.`);
  }

  function tileGroupPrefix(path) {
    const normalized = normalizeProjectFilePath(path).toLowerCase();
    const withoutCodec = normalized.replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "");
    return withoutCodec.replace(/\.(pattern|pat|chr|color|col|clr|name|nam)$/i, "");
  }

  function pictureTableGroupPrefix(path) {
    const normalized = normalizeProjectFilePath(path).toLowerCase();
    const withoutCodec = normalized.replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "");
    return withoutCodec.replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam)$/i, "");
  }

  function pictureTableGroupForEntry(entry) {
    const project = getProject();
    const explicit = resolveEditorPictureFiles(entry, project.projectFiles || []);
    if (explicit) return explicit;
    const prefix = pictureTableGroupPrefix(entry.path);
    const group = (project.projectFiles || []).filter((candidate) => pictureTableGroupPrefix(candidate.path) === prefix);
    return {
      pcFile: group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "pc"),
      patternFile: group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "pattern"),
      colorFile: group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "color"),
      nameFile: group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "name")
    };
  }

  function resolveEditorPictureFiles(entry, files = getProject().projectFiles || []) {
    const configEntry = files.find((candidate) => isGraphicsEditorsProjectFile(candidate));
    if (!configEntry) return null;
    let config;
    try {
      config = parseGraphicsEditorsConfig(configEntry, projectFileBytes(configEntry));
    } catch {
      return null;
    }
    const normalizedName = (value) => normalizeProjectFilePath(value || "").slice("@project/".length).toLowerCase();
    const entryName = normalizedName(entry?.path);
    const fileForRef = (ref) => {
      const name = typeof ref === "string" ? ref : ref?.name;
      if (!name) return null;
      const wanted = normalizedName(name);
      return files.find((candidate) => normalizedName(candidate.path) === wanted) || null;
    };
    const editor = (config.editors || []).find((candidate) => {
      if (String(candidate?.kind || "").toLowerCase() !== "tilemap") return false;
      const source = candidate.sourceRef || candidate.source || candidate.dataRef || candidate.data || candidate.sourceFile || candidate.dataFile;
      return normalizedName(typeof source === "string" ? source : source?.name) === entryName;
    });
    if (!editor) return null;
    return {
      pcFile: null,
      patternFile: fileForRef(editor.patternRef || editor.pattern || editor.tilesetRef || editor.tilesetFile),
      colorFile: fileForRef(editor.colorRef || editor.color || editor.colorFile),
      nameFile: entry
    };
  }

  function tileGroupForEntry(entry) {
    const project = getProject();
    const prefix = tileGroupPrefix(entry.path);
    const group = (project.projectFiles || []).filter((candidate) => tileGroupPrefix(candidate.path) === prefix);
    const patternFile = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "pattern");
    const colorFile = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "color");
    const nameFile = group.find((candidate) => pictureComponentFromPath?.(candidate.path) === "name");
    if (!patternFile || !colorFile || !nameFile) return null;
    return { patternFile, colorFile, nameFile };
  }

  function canOpenTileEditor(entry) {
    return !!tileGroupForEntry(entry);
  }

  function canExportPc(entry) {
    const group = pictureTableGroupForEntry(entry);
    return !!(group.pcFile || (group.patternFile && group.colorFile));
  }

  function canOpenBitmapEditor(entry) {
    const group = pictureTableGroupForEntry(entry);
    return !!(group.patternFile && group.colorFile);
  }

  function isLinearMode2NameTable(bytes) {
    if (!bytes) return true;
    if (bytes.length < 768) return false;
    for (let index = 0; index < 768; index += 1) {
      if (bytes[index] !== (index & 0xFF)) return false;
    }
    return true;
  }

  async function openProjectBitmapEditor(entry) {
    const group = pictureTableGroupForEntry(entry);
    if (!group.patternFile || !group.colorFile) {
      setStatus("Bitmap editing requires matching pattern and color files.");
      return;
    }
    try {
      const pattern = await decodedProjectBytes(group.patternFile);
      const color = await decodedProjectBytes(group.colorFile);
      const name = group.nameFile ? await decodedProjectBytes(group.nameFile) : null;
      if (pattern.length !== 6144 || color.length !== 6144) {
        throw new Error("direct bitmap editing requires 6144-byte pattern and color tables");
      }
      if (!isLinearMode2NameTable(name)) {
        throw new Error("the NAME table is not the default $00-$FF sequence repeated three times");
      }
      const title = pcFilenameForTableGroup(group).replace(/\.pc$/i, "");
      await graphicsEditors.openBitmapScreenFiles({ name: title || "Bitmap Screen", patternFile: group.patternFile, colorFile: group.colorFile });
    } catch (error) {
      setStatus("Cannot edit bitmap: " + (error.message || error) + ". Preview remains available.");
    }
  }

  async function decodedProjectBytes(entry) {
    const bytes = projectFileBytes(entry);
    const codec = String(entry?.codec || detectCodecFromName?.(entry?.path || "") || "raw").toLowerCase();
    if (!codec || codec === "raw") return bytes;
    if (typeof decompressBytes !== "function") throw new Error(`Cannot decode ${entry.path}: no decompressor available.`);
    return await decompressBytes(codec, bytes);
  }

  async function encodedProjectBytes(entry, bytes) {
    const codec = String(entry?.codec || detectCodecFromName?.(entry?.path || "") || "raw").toLowerCase();
    if (!codec || codec === "raw") return { bytes, codec: undefined };
    if (typeof compressBytes !== "function") throw new Error(`Cannot encode ${entry.path}: no compressor available.`);
    return { bytes: await compressBytes(codec, bytes), codec };
  }

  function drawTileToContext(ctx, pattern, color, tileIndex, x, y, scale, options = {}) {
    drawTmsTileToContext(ctx, pattern, color, tileIndex, x, y, scale, { ...options, palette: TMS_PALETTE });
  }

  function icvgmDatTextFromTileTables({ pattern, color, name }) {
    const h2 = (value) => `$${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`;
    const section = (label, data) => {
      const lines = [];
      for (let offset = 0; offset < data.length; offset += 16) {
        const prefix = offset === 0 ? label.padEnd(8) : "        ";
        const bytes = Array.from(data.slice(offset, offset + 16)).map(h2).join(",");
        lines.push(`${prefix}DB      ${bytes}`);
      }
      return lines;
    };
    return [
      ...section("NAME", name.slice(0, 768)),
      ...section("PATTERN", pattern.slice(0, 2048)),
      ...section("MCOLOR", color.slice(0, 2048))
    ].join("\r\n") + "\r\n";
  }

  function downloadTextFile(filename, text) {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function downloadBinaryFile(filename, bytes) {
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function datFilenameForTileGroup(group) {
    const base = normalizeProjectFilePath(group?.nameFile?.path || group?.patternFile?.path || "tiles")
      .slice("@project/".length)
      .split("/")
      .pop()
      .replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "")
      .replace(/\.(pattern|pat|chr|color|col|clr|name|nam)$/i, "");
    return `${base || "tiles"}.dat`;
  }

  function pcFilenameForTableGroup(group) {
    const sourcePath = group?.pcFile?.path || group?.nameFile?.path || group?.patternFile?.path || "picture";
    const base = normalizeProjectFilePath(sourcePath)
      .slice("@project/".length)
      .split("/")
      .pop()
      .replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "")
      .replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam)$/i, "");
    return `${base || "picture"}.pc`;
  }

  function pcBytesFromPictureTables({ pattern, color, name }) {
    if (pattern.length >= 6144 && color.length >= 6144) {
      const bytes = new Uint8Array(12288);
      bytes.set(pattern.slice(0, 6144), 0);
      bytes.set(color.slice(0, 6144), 6144);
      return bytes;
    }
    if (pattern.length < 2048 || color.length < 2048 || !name || name.length < 768) {
      throw new Error(".pc export needs pattern/color 6144-byte bitmap tables, or pattern=2048, color=2048, name=768 tile tables.");
    }
    const flatPattern = new Uint8Array(6144);
    const flatColor = new Uint8Array(6144);
    for (let charY = 0; charY < 24; charY += 1) {
      for (let charX = 0; charX < 32; charX += 1) {
        const tile = name[charY * 32 + charX] || 0;
        const source = tile * 8;
        const target = charY * 256 + charX * 8;
        for (let row = 0; row < 8; row += 1) {
          flatPattern[target + row] = pattern[source + row] || 0;
          flatColor[target + row] = color[source + row] ?? 0xF0;
        }
      }
    }
    const bytes = new Uint8Array(12288);
    bytes.set(flatPattern, 0);
    bytes.set(flatColor, 6144);
    return bytes;
  }

  function reverseByteBits(byte) {
    let value = byte & 0xFF;
    value = ((value & 0xF0) >> 4) | ((value & 0x0F) << 4);
    value = ((value & 0xCC) >> 2) | ((value & 0x33) << 2);
    value = ((value & 0xAA) >> 1) | ((value & 0x55) << 1);
    return value & 0xFF;
  }

  function rotateTilePatternClockwise(pattern, tileIndex) {
    const source = pattern.slice(tileIndex * 8, tileIndex * 8 + 8);
    for (let y = 0; y < 8; y += 1) {
      let out = 0;
      for (let x = 0; x < 8; x += 1) {
        if (source[7 - x] & (0x80 >> y)) out |= 0x80 >> x;
      }
      pattern[tileIndex * 8 + y] = out;
    }
  }

  async function openProjectTileEditor(entry) {
    const group = tileGroupForEntry(entry);
    if (!group) {
      setStatus(`No complete pattern/color/name tile group found for ${entry.path}.`);
      return;
    }
    try {
      const pattern = new Uint8Array(await decodedProjectBytes(group.patternFile));
      const color = new Uint8Array(await decodedProjectBytes(group.colorFile));
      const name = new Uint8Array(await decodedProjectBytes(group.nameFile));
      if (pattern.length < 2048 || color.length < 2048 || name.length < 768) {
        throw new Error("Tile editor needs raw/decompressed pattern=2048, color=2048, name=768 bytes.");
      }
      await createTileEditorDialog({
        pattern: pattern.slice(0, pattern.length >= 6144 ? 6144 : 2048),
        color: color.slice(0, color.length >= 6144 ? 6144 : 2048),
        name: name.slice(0, 768),
        group
      });
    } catch (error) {
      setStatus(`Tile editor failed for ${entry.path}: ${error?.message || error}`);
    }
  }

  async function exportProjectTileGroupAsDat(entry) {
    const group = tileGroupForEntry(entry);
    if (!group) {
      setStatus(`No complete pattern/color/name tile group found for ${entry.path}.`);
      return;
    }
    try {
      const pattern = new Uint8Array(await decodedProjectBytes(group.patternFile));
      const color = new Uint8Array(await decodedProjectBytes(group.colorFile));
      const name = new Uint8Array(await decodedProjectBytes(group.nameFile));
      if (pattern.length < 2048 || color.length < 2048 || name.length < 768) {
        throw new Error("ICVGM export needs raw/decompressed pattern=2048, color=2048, name=768 bytes.");
      }
      downloadTextFile(datFilenameForTileGroup(group), icvgmDatTextFromTileTables({
        pattern: pattern.slice(0, 2048),
        color: color.slice(0, 2048),
        name: name.slice(0, 768)
      }));
      setStatus(`Exported ${datFilenameForTileGroup(group)}.`);
    } catch (error) {
      setStatus(`ICVGM export failed for ${entry.path}: ${error?.message || error}`);
    }
  }

  async function exportProjectGroupAsPc(entry) {
    const group = pictureTableGroupForEntry(entry);
    if (!group.pcFile && (!group.patternFile || !group.colorFile)) {
      setStatus(`No pattern/color table group found for ${entry.path}.`);
      return;
    }
    try {
      if (group.pcFile && pictureComponentFromPath?.(entry.path) === "pc") {
        const pcBytes = new Uint8Array(await decodedProjectBytes(group.pcFile));
        if (pcBytes.length < 12288) throw new Error(`.pc export needs 12288 bytes; got ${pcBytes.length}.`);
        downloadBinaryFile(pcFilenameForTableGroup(group), pcBytes.slice(0, 12288));
        setStatus(`Exported ${pcFilenameForTableGroup(group)}.`);
        return;
      }
      const pattern = new Uint8Array(await decodedProjectBytes(group.patternFile));
      const color = new Uint8Array(await decodedProjectBytes(group.colorFile));
      const name = group.nameFile ? new Uint8Array(await decodedProjectBytes(group.nameFile)) : null;
      const pcBytes = pcBytesFromPictureTables({ pattern, color, name });
      downloadBinaryFile(pcFilenameForTableGroup(group), pcBytes);
      setStatus(`Exported ${pcFilenameForTableGroup(group)}.`);
    } catch (error) {
      setStatus(`PC export failed for ${entry.path}: ${error?.message || error}`);
    }
  }

  async function createTileEditorDialog({ pattern, color, name, group }) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "tile-editor-modal";
      const panel = document.createElement("div");
      panel.className = "tile-editor-modal__panel";

      const header = document.createElement("div");
      header.className = "tile-editor-modal__header";
      const title = document.createElement("h2");
      title.textContent = "ICVGM Tile Editor";
      const close = document.createElement("button");
      close.type = "button";
      close.className = "graphics-editor-modal__close";
      close.textContent = "✕";
      close.title = "Close";
      close.setAttribute("aria-label", "Close");
      header.appendChild(title);
      header.appendChild(close);
      panel.appendChild(header);

      const help = document.createElement("p");
      help.className = "hint";
      help.textContent = "Screen NAME, charset PATTERN, row colors, and direct hex bytes. Pick a character from the charset, edit it, then stamp it on the screen map.";
      panel.appendChild(help);

      const body = document.createElement("div");
      body.className = "tile-editor-modal__body";
      const left = document.createElement("div");
      left.className = "tile-editor-modal__left tile-editor-screen-area";
      const right = document.createElement("div");
      right.className = "tile-editor-modal__right tile-editor-inspector";
      const bottom = document.createElement("div");
      bottom.className = "tile-editor-charset-area";

      const makeEditorPanel = (headingText, detailText, className = "") => {
        const section = document.createElement("section");
        section.className = `tile-editor-panel${className ? ` ${className}` : ""}`;
        const heading = document.createElement("h3");
        heading.textContent = headingText;
        section.appendChild(heading);
        if (detailText) {
          const detail = document.createElement("p");
          detail.className = "tile-editor-panel__hint";
          detail.textContent = detailText;
          section.appendChild(detail);
        }
        return section;
      };

      const makeArrowButton = (label, className, title) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.className = `tile-editor-arrow ${className}`;
        button.title = title;
        button.setAttribute("aria-label", title);
        return button;
      };

      const screenCanvas = document.createElement("canvas");
      screenCanvas.width = 512;
      screenCanvas.height = 384;
      screenCanvas.className = "tile-editor-screen";
      const screenWrap = document.createElement("div");
      screenWrap.className = "tile-editor-screen-wrap";
      const screenPickButton = makeArrowButton("⌕", "tile-editor-screen-tool tile-editor-screen-tool--pick", "Pipette: select the character stored at the clicked screen cell.");
      const screenShiftUpButton = makeArrowButton("▲", "tile-editor-screen-arrow tile-editor-screen-arrow--up", "Shift the screen NAME table up.");
      const screenShiftDownButton = makeArrowButton("▼", "tile-editor-screen-arrow tile-editor-screen-arrow--down", "Shift the screen NAME table down.");
      const screenShiftLeftButton = makeArrowButton("◀", "tile-editor-screen-arrow tile-editor-screen-arrow--left", "Shift the screen NAME table left.");
      const screenShiftRightButton = makeArrowButton("▶", "tile-editor-screen-arrow tile-editor-screen-arrow--right", "Shift the screen NAME table right.");
      const screenHoverLabel = document.createElement("div");
      screenHoverLabel.className = "tile-editor-readout";
      screenHoverLabel.textContent = "Screen: hover a cell to see its character.";
      const gridCanvas = document.createElement("canvas");
      gridCanvas.width = 512;
      gridCanvas.height = 128;
      gridCanvas.className = "tile-editor-grid";
      const screenPanel = makeEditorPanel("Screen / NAME table", "Top-left ICVGM screen result. Hover tells which character is really stored at that cell.");
      screenWrap.appendChild(screenPickButton);
      screenWrap.appendChild(screenShiftUpButton);
      screenWrap.appendChild(screenShiftLeftButton);
      screenWrap.appendChild(screenCanvas);
      screenWrap.appendChild(screenShiftRightButton);
      screenWrap.appendChild(screenShiftDownButton);
      screenPanel.appendChild(screenWrap);
      screenPanel.appendChild(screenHoverLabel);
      const charsetPanel = makeEditorPanel("Charset / PATTERN table", "ICVGM layout: 32 columns by 8 rows, 256 characters total.");
      const charsetBanks = document.createElement("div");
      charsetBanks.className = "tile-editor-bank-tabs";
      charsetPanel.appendChild(charsetBanks);
      charsetPanel.appendChild(gridCanvas);
      left.appendChild(screenPanel);
      bottom.appendChild(charsetPanel);

      const selectedLabel = document.createElement("div");
      selectedLabel.className = "tile-editor-modal__selected";
      const editCanvas = document.createElement("canvas");
      editCanvas.width = 256;
      editCanvas.height = 256;
      editCanvas.className = "tile-editor-edit";
      const characterGridWrap = document.createElement("div");
      characterGridWrap.className = "tile-editor-character-grid-wrap";
      const shiftUpButton = makeArrowButton("▲", "tile-editor-arrow--up", "Shift character pixels up.");
      const shiftDownButton = makeArrowButton("▼", "tile-editor-arrow--down", "Shift character pixels down.");
      const shiftLeftButton = makeArrowButton("◀", "tile-editor-arrow--left", "Shift character pixels left.");
      const shiftRightButton = makeArrowButton("▶", "tile-editor-arrow--right", "Shift character pixels right.");
      const colorStrip = document.createElement("div");
      colorStrip.className = "tile-editor-color-strip";
      const topColorControls = document.createElement("div");
      topColorControls.className = "tile-editor-top-colors";
      const topFgButton = document.createElement("button");
      topFgButton.type = "button";
      topFgButton.title = "Current foreground color. Click to target FG; double-click to copy this FG/BG to all rows.";
      const topBgButton = document.createElement("button");
      topBgButton.type = "button";
      topBgButton.title = "Current background color. Click to target BG; double-click to copy this FG/BG to all rows.";
      topColorControls.appendChild(topFgButton);
      topColorControls.appendChild(topBgButton);
      const toolControls = document.createElement("div");
      toolControls.className = "tile-editor-toolbar";
      const rowControls = document.createElement("div");
      rowControls.className = "tile-editor-rows";
      const hexEditor = document.createElement("textarea");
      hexEditor.className = "tile-editor-hex";
      hexEditor.rows = 8;
      hexEditor.spellcheck = false;
      hexEditor.title = "Edit the 8 pattern bytes for the selected character. Accepts hex as 00, $00, or 0x00.";
      const characterPanel = makeEditorPanel("Character", "Foreground/background, row colors, 8x8 pixels, hex bytes, and transforms in one ICVGM-style block.");
      const characterStage = document.createElement("div");
      characterStage.className = "tile-editor-character-stage";
      characterPanel.appendChild(topColorControls);
      characterPanel.appendChild(selectedLabel);
      characterStage.appendChild(colorStrip);
      characterStage.appendChild(rowControls);
      characterGridWrap.appendChild(shiftUpButton);
      characterGridWrap.appendChild(shiftLeftButton);
      characterGridWrap.appendChild(editCanvas);
      characterGridWrap.appendChild(shiftRightButton);
      characterGridWrap.appendChild(shiftDownButton);
      characterStage.appendChild(characterGridWrap);
      characterStage.appendChild(hexEditor);
      characterPanel.appendChild(characterStage);
      const spritesPanel = document.createElement("details");
      spritesPanel.className = "tile-editor-panel tile-editor-sprites";
      const spritesSummary = document.createElement("summary");
      spritesSummary.textContent = "Sprites mockup";
      const spritesHint = document.createElement("p");
      spritesHint.className = "tile-editor-panel__hint";
      spritesHint.textContent = "Collapsed like ICVGM. This needs the ICVGM sprite pattern and sprite attribute tables so title screens and mockups can preview sprites with the ColecoVision 4-sprites-per-scanline limit.";
      const spriteCanvas = document.createElement("canvas");
      spriteCanvas.width = 256;
      spriteCanvas.height = 256;
      spriteCanvas.className = "tile-editor-sprite-canvas";
      const spriteCtx = spriteCanvas.getContext("2d");
      spriteCtx.fillStyle = "#05080c";
      spriteCtx.fillRect(0, 0, spriteCanvas.width, spriteCanvas.height);
      spriteCtx.fillStyle = "#f2f5d0";
      spriteCtx.font = "14px sans-serif";
      spriteCtx.fillText("16x16 sprite editor", 48, 116);
      spriteCtx.fillText("next ICVGM pass", 58, 138);
      spritesPanel.appendChild(spritesSummary);
      spritesPanel.appendChild(spritesHint);
      spritesPanel.appendChild(spriteCanvas);
      characterPanel.appendChild(toolControls);
      right.appendChild(characterPanel);
      right.appendChild(spritesPanel);

      const actions = document.createElement("div");
      actions.className = "tile-editor-modal__actions";
      const save = document.createElement("button");
      save.type = "button";
      save.className = "button--primary";
      save.textContent = "Save project tables";
      const exportDat = document.createElement("button");
      exportDat.type = "button";
      exportDat.textContent = "Export ICVGM .dat";
      const exportPc = document.createElement("button");
      exportPc.type = "button";
      exportPc.textContent = "Export ICVGM .pc";
      const insert = document.createElement("button");
      insert.type = "button";
      insert.textContent = "Use in source";
      insert.title = "Insert Amy code that loads these project tables into VRAM.";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      actions.appendChild(save);
      actions.appendChild(exportDat);
      actions.appendChild(exportPc);
      actions.appendChild(insert);

      body.appendChild(left);
      body.appendChild(right);
      body.appendChild(bottom);
      const statusBar = document.createElement("div");
      statusBar.className = "tile-editor-statusbar";
      const statusPosition = document.createElement("span");
      const statusTile = document.createElement("span");
      const statusColors = document.createElement("span");
      const statusTool = document.createElement("span");
      statusBar.append(statusPosition, statusTile, statusColors, statusTool);
      panel.appendChild(body);
      panel.appendChild(statusBar);
      panel.appendChild(actions);
      overlay.appendChild(panel);
      document.body.appendChild(overlay);

      let selectedTile = name[0] || 0;
      const bankCount = pattern.length >= 6144 && color.length >= 6144 ? 3 : 1;
      let selectedBank = 0;
      let selectedRow = 0;
      let drawTool = "toggle";
      let mapTool = "select";
      let paletteTarget = "fg";
      let tileClipboard = null;
      let lineStart = null;
      let drawActionActive = false;
      let mapActionActive = false;
      let statusArea = "Screen";
      let statusCol = 0;
      let statusLine = 0;
      const undoStack = [];
      const redoStack = [];
      let dirty = false;

      const makeToolButton = (label, title, onClick) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        if (title) button.title = title;
        button.addEventListener("click", onClick);
        return button;
      };

      const tableTile = (tile = selectedTile) => selectedBank * 256 + tile;
      const patternHexForTile = (tile) => Array.from(pattern.slice(tableTile(tile) * 8, tableTile(tile) * 8 + 8))
        .map((value) => `$${value.toString(16).padStart(2, "0").toUpperCase()}`)
        .join("\n");

      const renderHexEditor = () => {
        if (document.activeElement === hexEditor) return;
        hexEditor.value = patternHexForTile(selectedTile);
      };

      const parsePatternHexEditor = () => {
        const tokens = hexEditor.value
          .replace(/;.*$/gm, " ")
          .replace(/#.*$/gm, " ")
          .match(/(?:0x|\$)?[0-9a-fA-F]{1,2}/g) || [];
        if (tokens.length < 8) {
          setStatus("Hex editor needs 8 bytes for the selected character.");
          renderHexEditor();
          return;
        }
        const bytes = tokens.slice(0, 8).map((token) => {
          const clean = token.replace(/^0x/i, "").replace(/^\$/, "");
          return parseInt(clean, 16) & 0xFF;
        });
        const base = tableTile() * 8;
        if (bytes.every((value, index) => pattern[base + index] === value)) {
          renderHexEditor();
          return;
        }
        pushUndo();
        pattern.set(bytes, base);
        dirty = true;
        renderAll();
      };

      const snapshotTables = () => ({
        pattern: pattern.slice(),
        color: color.slice(),
        name: name.slice(),
        selectedTile,
        selectedBank,
        selectedRow
      });

      const restoreSnapshot = (snapshot) => {
        pattern.set(snapshot.pattern);
        color.set(snapshot.color);
        name.set(snapshot.name);
        selectedTile = snapshot.selectedTile;
        selectedBank = snapshot.selectedBank || 0;
        selectedRow = snapshot.selectedRow;
        lineStart = null;
        dirty = true;
        renderAll();
      };

      const pushUndo = () => {
        undoStack.push(snapshotTables());
        if (undoStack.length > 40) undoStack.shift();
        redoStack.length = 0;
      };

      const undo = () => {
        const snapshot = undoStack.pop();
        if (!snapshot) return;
        redoStack.push(snapshotTables());
        restoreSnapshot(snapshot);
      };

      const redo = () => {
        const snapshot = redoStack.pop();
        if (!snapshot) return;
        undoStack.push(snapshotTables());
        restoreSnapshot(snapshot);
      };

      const setPatternPixel = (tile, x, y, value) => {
        const offset = tile * 8 + y;
        const mask = 0x80 >> x;
        if (value) pattern[offset] |= mask;
        else pattern[offset] &= ~mask;
      };

      const getPatternPixel = (tile, x, y) => ((pattern[tile * 8 + y] || 0) & (0x80 >> x)) ? 1 : 0;

      const drawPatternLine = (tile, x0, y0, x1, y1, value) => {
        let dx = Math.abs(x1 - x0);
        let sx = x0 < x1 ? 1 : -1;
        let dy = -Math.abs(y1 - y0);
        let sy = y0 < y1 ? 1 : -1;
        let err = dx + dy;
        for (;;) {
          setPatternPixel(tile, x0, y0, value);
          if (x0 === x1 && y0 === y1) break;
          const e2 = 2 * err;
          if (e2 >= dy) {
            err += dy;
            x0 += sx;
          }
          if (e2 <= dx) {
            err += dx;
            y0 += sy;
          }
        }
      };

      const floodFillPattern = (tile, x, y, value) => {
        const target = getPatternPixel(tile, x, y);
        if (target === value) return;
        const stack = [[x, y]];
        while (stack.length) {
          const [cx, cy] = stack.pop();
          if (cx < 0 || cx > 7 || cy < 0 || cy > 7 || getPatternPixel(tile, cx, cy) !== target) continue;
          setPatternPixel(tile, cx, cy, value);
          stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
        }
      };

      const shiftTilePattern = (tile, dx, dy) => {
        const oldRows = Array.from(pattern.slice(tile * 8, tile * 8 + 8));
        const nextRows = new Array(8).fill(0);
        for (let y = 0; y < 8; y += 1) {
          for (let x = 0; x < 8; x += 1) {
            const sourceX = (x - dx + 8) & 7;
            const sourceY = (y - dy + 8) & 7;
            if (oldRows[sourceY] & (0x80 >> sourceX)) nextRows[y] |= 0x80 >> x;
          }
        }
        pattern.set(nextRows, tile * 8);
      };

      const stampTileAt = (col, row) => {
        const offset = row * 32 + col;
        if (name[offset] === selectedTile) return false;
        name[offset] = selectedTile;
        return true;
      };

      const shiftNameTable = (dx, dy) => {
        const oldName = Array.from(name);
        for (let row = 0; row < 24; row += 1) {
          for (let col = 0; col < 32; col += 1) {
            const sourceCol = (col - dx + 32) % 32;
            const sourceRow = (row - dy + 24) % 24;
            name[row * 32 + col] = oldName[sourceRow * 32 + sourceCol] || 0;
          }
        }
      };

      const renderToolControls = () => {
        toolControls.textContent = "";
        const drawGroup = document.createElement("div");
        drawGroup.className = "tile-editor-toolbar__group";
        const mapGroup = document.createElement("div");
        mapGroup.className = "tile-editor-toolbar__group";
        const opsGroup = document.createElement("div");
        opsGroup.className = "tile-editor-toolbar__group";
        const drawButton = makeToolButton("Draw", "Set pixels on the tile editor.", () => { drawTool = "draw"; renderToolControls(); });
        const eraseButton = makeToolButton("Erase", "Clear pixels on the tile editor.", () => { drawTool = "erase"; renderToolControls(); });
        const toggleButton = makeToolButton("Toggle", "Flip pixels on the tile editor.", () => { drawTool = "toggle"; renderToolControls(); });
        const fillButton = makeToolButton("Fill", "Flood-fill connected pixels inside the selected tile.", () => { drawTool = "fill"; lineStart = null; renderToolControls(); });
        const lineButton = makeToolButton("Line", "Click two points in the tile editor to draw a line.", () => { drawTool = "line"; lineStart = null; renderToolControls(); });
        for (const [button, value] of [[drawButton, "draw"], [eraseButton, "erase"], [toggleButton, "toggle"], [fillButton, "fill"], [lineButton, "line"]]) {
          button.classList.toggle("is-active", drawTool === value);
          drawGroup.appendChild(button);
        }
        const selectMapButton = makeToolButton("Pick map", "Click the screen preview to select the tile used there.", () => { mapTool = "select"; renderToolControls(); });
        const stampMapButton = makeToolButton("Stamp map", "Click or drag the screen preview to place the selected tile in the NAME table.", () => { mapTool = "stamp"; renderToolControls(); });
        for (const [button, value] of [[selectMapButton, "select"], [stampMapButton, "stamp"]]) {
          button.classList.toggle("is-active", mapTool === value);
          mapGroup.appendChild(button);
        }
        mapGroup.appendChild(makeToolButton("Fill map", "Fill the whole NAME table with the selected tile.", () => {
          pushUndo();
          name.fill(selectedTile);
          dirty = true;
          renderAll();
        }));
        mapGroup.appendChild(makeToolButton("Clear map", "Fill the NAME table with tile 0.", () => {
          pushUndo();
          name.fill(0);
          dirty = true;
          renderAll();
        }));
        const undoButton = makeToolButton("Undo", "Undo the last tile-editor change.", undo);
        const redoButton = makeToolButton("Redo", "Redo the last undone tile-editor change.", redo);
        undoButton.disabled = !undoStack.length;
        redoButton.disabled = !redoStack.length;
        opsGroup.appendChild(undoButton);
        opsGroup.appendChild(redoButton);
        opsGroup.appendChild(makeToolButton("Clear", "Clear the selected tile pattern.", () => {
          pushUndo();
          pattern.fill(0, tableTile() * 8, tableTile() * 8 + 8);
          dirty = true;
          renderAll();
        }));
        opsGroup.appendChild(makeToolButton("Inv", "Invert the selected tile pattern.", () => {
          pushUndo();
          for (let row = 0; row < 8; row += 1) pattern[tableTile() * 8 + row] ^= 0xFF;
          dirty = true;
          renderAll();
        }));
        opsGroup.appendChild(makeToolButton("Flip H", "Mirror the selected tile horizontally.", () => {
          pushUndo();
          for (let row = 0; row < 8; row += 1) pattern[tableTile() * 8 + row] = reverseByteBits(pattern[tableTile() * 8 + row]);
          dirty = true;
          renderAll();
        }));
        opsGroup.appendChild(makeToolButton("Flip V", "Mirror the selected tile vertically.", () => {
          pushUndo();
          const base = tableTile() * 8;
          for (let row = 0; row < 4; row += 1) {
            const tmp = pattern[base + row];
            pattern[base + row] = pattern[base + 7 - row];
            pattern[base + 7 - row] = tmp;
          }
          dirty = true;
          renderAll();
        }));
        opsGroup.appendChild(makeToolButton("Rot 90", "Rotate the selected tile pattern clockwise.", () => {
          pushUndo();
          rotateTilePatternClockwise(pattern, tableTile());
          dirty = true;
          renderAll();
        }));
        opsGroup.appendChild(makeToolButton("Copy", "Copy selected tile pattern and colors.", () => {
          tileClipboard = {
            pattern: pattern.slice(tableTile() * 8, tableTile() * 8 + 8),
            color: color.slice(tableTile() * 8, tableTile() * 8 + 8)
          };
          setStatus(`Copied tile ${selectedTile}.`);
          renderToolControls();
        }));
        const pasteButton = makeToolButton("Paste", "Paste copied tile pattern and colors into selected tile.", () => {
          if (!tileClipboard) return;
          pushUndo();
          pattern.set(tileClipboard.pattern, tableTile() * 8);
          color.set(tileClipboard.color, tableTile() * 8);
          dirty = true;
          renderAll();
        });
        pasteButton.disabled = !tileClipboard;
        opsGroup.appendChild(pasteButton);
        toolControls.appendChild(drawGroup);
        toolControls.appendChild(mapGroup);
        toolControls.appendChild(opsGroup);
      };

      const renderScreen = () => {
        const ctx = screenCanvas.getContext("2d");
        ctx.clearRect(0, 0, screenCanvas.width, screenCanvas.height);
        for (let row = 0; row < 24; row += 1) {
          for (let col = 0; col < 32; col += 1) {
            const tile = name[row * 32 + col] || 0;
            drawTileToContext(ctx, pattern, color, Math.min(bankCount - 1, row >> 3) * 256 + tile, col * 16, row * 16, 2);
          }
        }
      };

      const renderGrid = () => {
        const ctx = gridCanvas.getContext("2d");
        ctx.clearRect(0, 0, gridCanvas.width, gridCanvas.height);
        for (let tile = 0; tile < 256; tile += 1) {
          const x = (tile & 31) * 16;
          const y = (tile >> 5) * 16;
          drawTileToContext(ctx, pattern, color, tableTile(tile), x, y, 2);
          if (tile === selectedTile) {
            ctx.strokeStyle = "#ffd15c";
            ctx.lineWidth = 3;
            ctx.strokeRect(x + 1.5, y + 1.5, 13, 13);
          }
        }
      };

      const renderEditor = () => {
        const packed = color[tableTile() * 8 + selectedRow] ?? 0xF0;
        selectedLabel.textContent = "";
        const nav = document.createElement("div");
        nav.className = "tile-editor-nav";
        const prev = makeToolButton("Prev", "Previous tile.", () => {
          selectedTile = (selectedTile + 255) & 0xFF;
          selectedRow = 0;
          renderAll();
        });
        const next = makeToolButton("Next", "Next tile.", () => {
          selectedTile = (selectedTile + 1) & 0xFF;
          selectedRow = 0;
          renderAll();
        });
        const input = document.createElement("input");
        input.type = "number";
        input.min = "0";
        input.max = "255";
        input.value = String(selectedTile);
        input.title = "Selected tile index.";
        input.addEventListener("change", () => {
          selectedTile = Math.max(0, Math.min(255, Number(input.value) | 0));
          selectedRow = 0;
          renderAll();
        });
        const label = document.createElement("span");
        label.textContent = `Tile $${selectedTile.toString(16).padStart(2, "0").toUpperCase()} · row ${selectedRow} · FG ${(packed >> 4) & 15} / BG ${packed & 15}`;
        nav.appendChild(prev);
        nav.appendChild(input);
        nav.appendChild(next);
        nav.appendChild(label);
        selectedLabel.appendChild(nav);
        const ctx = editCanvas.getContext("2d");
        ctx.clearRect(0, 0, editCanvas.width, editCanvas.height);
        drawTileToContext(ctx, pattern, color, tableTile(), 0, 0, 32);
        ctx.strokeStyle = "#ffd15c";
        ctx.lineWidth = 4;
        ctx.strokeRect(0, selectedRow * 32 + 2, 256, 28);
      };

      const renderPalette = () => {
        colorStrip.textContent = "";
        const packed = color[tableTile() * 8 + selectedRow] ?? 0xF0;
        const currentFg = (packed >> 4) & 15;
        const currentBg = packed & 15;
        topFgButton.style.background = TMS_PALETTE[currentFg] || "#000";
        topFgButton.classList.toggle("is-active", paletteTarget === "fg");
        topFgButton.textContent = "FG";
        topBgButton.style.background = TMS_PALETTE[currentBg] || "#000";
        topBgButton.classList.toggle("is-active", paletteTarget === "bg");
        topBgButton.textContent = "BG";
        for (let i = 0; i < 16; i += 1) {
          const swatch = document.createElement("button");
          swatch.type = "button";
          swatch.title = `TMS color ${i} for selected row ${paletteTarget.toUpperCase()}`;
          swatch.style.background = TMS_PALETTE[i] || "#000";
          swatch.addEventListener("click", () => {
            const base = tableTile() * 8 + selectedRow;
            const oldPacked = color[base] ?? 0xF0;
            pushUndo();
            color[base] = paletteTarget === "fg"
              ? ((i & 15) << 4) | (oldPacked & 15)
              : (oldPacked & 0xF0) | (i & 15);
            dirty = true;
            renderAll();
          });
          colorStrip.appendChild(swatch);
        }
      };

      topFgButton.addEventListener("click", () => {
        paletteTarget = "fg";
        renderPalette();
      });
      topBgButton.addEventListener("click", () => {
        paletteTarget = "bg";
        renderPalette();
      });
      const applySelectedRowColorsToTile = () => {
        pushUndo();
        const rowColor = color[tableTile() * 8 + selectedRow] ?? 0xF0;
        color.fill(rowColor, tableTile() * 8, tableTile() * 8 + 8);
        dirty = true;
        renderAll();
      };
      topFgButton.addEventListener("dblclick", applySelectedRowColorsToTile);
      topBgButton.addEventListener("dblclick", applySelectedRowColorsToTile);

      const renderRows = () => {
        rowControls.textContent = "";
        const base = tableTile() * 8;
        for (let row = 0; row < 8; row += 1) {
          const packed = color[base + row] ?? 0xF0;
          const line = document.createElement("div");
          line.className = `tile-editor-row${row === selectedRow ? " tile-editor-row--active" : ""}`;
          const rowButton = document.createElement("button");
          rowButton.type = "button";
          rowButton.textContent = `Row ${row}`;
          rowButton.addEventListener("click", () => {
            selectedRow = row;
            renderAll();
          });
          const fgValue = (packed >> 4) & 0x0F;
          const bgValue = packed & 0x0F;
          const fg = document.createElement("button");
          fg.type = "button";
          fg.className = "tile-editor-row-color tile-editor-row-color--fg";
          fg.title = `Row ${row} foreground ${fgValue}`;
          fg.style.background = TMS_PALETTE[fgValue] || "#000";
          fg.textContent = String(row);
          fg.addEventListener("click", () => {
            selectedRow = row;
            paletteTarget = "fg";
            renderAll();
          });
          const bg = document.createElement("button");
          bg.type = "button";
          bg.className = "tile-editor-row-color tile-editor-row-color--bg";
          bg.title = `Row ${row} background ${bgValue}`;
          bg.style.background = TMS_PALETTE[bgValue] || "#000";
          bg.addEventListener("click", () => {
            selectedRow = row;
            paletteTarget = "bg";
            renderAll();
          });
          line.appendChild(rowButton);
          line.appendChild(fg);
          line.appendChild(bg);
          rowControls.appendChild(line);
        }
      };

      const renderAll = () => {
        charsetBanks.textContent = "";
        if (bankCount > 1) {
          for (let bank = 0; bank < bankCount; bank += 1) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = `Tileset ${bank + 1} · rows ${bank * 8}-${bank * 8 + 7}`;
            button.classList.toggle("is-active", bank === selectedBank);
            button.addEventListener("click", () => { selectedBank = bank; renderAll(); });
            charsetBanks.appendChild(button);
          }
        }
        renderToolControls();
        renderScreen();
        renderGrid();
        renderEditor();
        renderHexEditor();
        renderPalette();
        renderRows();
        const packed = color[tableTile() * 8 + selectedRow] ?? 0xF0;
        statusPosition.textContent = `${statusArea}  X=${statusCol}  Y=${statusLine}`;
        statusTile.textContent = `Bank ${selectedBank + 1}  Tile ${selectedTile} ($${selectedTile.toString(16).padStart(2, "0").toUpperCase()})  Row ${selectedRow}`;
        statusColors.textContent = `FG ${(packed >> 4) & 15}  BG ${packed & 15}`;
        statusTool.textContent = `Map: ${mapTool}  Pixel: ${drawTool}`;
      };

      const screenPointerToCell = (event) => {
        const rect = screenCanvas.getBoundingClientRect();
        const col = Math.max(0, Math.min(31, Math.floor(((event.clientX - rect.left) / rect.width) * 32)));
        const row = Math.max(0, Math.min(23, Math.floor(((event.clientY - rect.top) / rect.height) * 24)));
        return { col, row };
      };

      const handleScreenPaint = (event) => {
        const { col, row } = screenPointerToCell(event);
        const tile = name[row * 32 + col] || 0;
        screenHoverLabel.textContent = `Screen ${col},${row} -> C=${tile} ($${tile.toString(16).padStart(2, "0").toUpperCase()})`;
        if (mapTool === "stamp") {
          if (!mapActionActive) {
            pushUndo();
            mapActionActive = true;
          }
          dirty = stampTileAt(col, row) || dirty;
        } else {
          selectedTile = name[row * 32 + col] || 0;
          selectedBank = Math.min(bankCount - 1, row >> 3);
          selectedRow = 0;
          setStatus(`Picked screen ${col},${row}: character ${selectedTile} ($${selectedTile.toString(16).padStart(2, "0").toUpperCase()}) for editing.`);
        }
        renderAll();
      };

      const handleScreenHover = (event) => {
        const { col, row } = screenPointerToCell(event);
        const tile = name[row * 32 + col] || 0;
        statusArea = "Screen";
        statusCol = col;
        statusLine = row;
        statusPosition.textContent = `Screen  X=${col}  Y=${row}`;
        statusTile.textContent = `Tile ${tile} ($${tile.toString(16).padStart(2, "0").toUpperCase()})`;
        screenHoverLabel.textContent = `Screen ${col},${row} -> C=${tile} ($${tile.toString(16).padStart(2, "0").toUpperCase()})`;
      };

      screenCanvas.addEventListener("click", handleScreenPaint);
      screenCanvas.addEventListener("mousedown", () => { mapActionActive = false; });
      screenCanvas.addEventListener("mousemove", (event) => {
        handleScreenHover(event);
        if (mapTool !== "stamp" || event.buttons !== 1) return;
        handleScreenPaint(event);
      });
      screenPickButton.addEventListener("click", () => {
        mapTool = "select";
        setStatus("Pipette active: click the screen to identify and edit that character.");
        renderToolControls();
      });
      const shiftScreenNameTable = (dx, dy) => {
        pushUndo();
        shiftNameTable(dx, dy);
        dirty = true;
        renderAll();
      };
      screenShiftUpButton.addEventListener("click", () => shiftScreenNameTable(0, -1));
      screenShiftDownButton.addEventListener("click", () => shiftScreenNameTable(0, 1));
      screenShiftLeftButton.addEventListener("click", () => shiftScreenNameTable(-1, 0));
      screenShiftRightButton.addEventListener("click", () => shiftScreenNameTable(1, 0));

      gridCanvas.addEventListener("click", (event) => {
        const rect = gridCanvas.getBoundingClientRect();
        const col = Math.max(0, Math.min(31, Math.floor(((event.clientX - rect.left) / rect.width) * 32)));
        const row = Math.max(0, Math.min(7, Math.floor(((event.clientY - rect.top) / rect.height) * 8)));
        selectedTile = row * 32 + col;
        selectedRow = 0;
        statusArea = "Charset";
        statusCol = col;
        statusLine = row;
        renderAll();
      });
      gridCanvas.addEventListener("mousemove", (event) => {
        const rect = gridCanvas.getBoundingClientRect();
        const col = Math.max(0, Math.min(31, Math.floor(((event.clientX - rect.left) / rect.width) * 32)));
        const row = Math.max(0, Math.min(7, Math.floor(((event.clientY - rect.top) / rect.height) * 8)));
        const tile = row * 32 + col;
        statusArea = "Charset";
        statusCol = col;
        statusLine = row;
        statusPosition.textContent = `Charset  X=${col}  Y=${row}`;
        statusTile.textContent = `Tile ${tile} ($${tile.toString(16).padStart(2, "0").toUpperCase()})`;
      });

      const editPointerToPixel = (event) => {
        const rect = editCanvas.getBoundingClientRect();
        const bit = Math.max(0, Math.min(7, Math.floor(((event.clientX - rect.left) / rect.width) * 8)));
        const row = Math.max(0, Math.min(7, Math.floor(((event.clientY - rect.top) / rect.height) * 8)));
        return { bit, row };
      };

      const drawTilePixel = (event) => {
        const { bit, row } = editPointerToPixel(event);
        if (drawTool === "line") {
          if (!lineStart) {
            lineStart = { bit, row };
            selectedRow = row;
            renderAll();
            return;
          }
          pushUndo();
          drawPatternLine(tableTile(), lineStart.bit, lineStart.row, bit, row, 1);
          lineStart = null;
        } else {
          if (!drawActionActive) {
            pushUndo();
            drawActionActive = true;
          }
          const value = drawTool === "erase" ? 0 : 1;
          if (drawTool === "fill") floodFillPattern(tableTile(), bit, row, value);
          else if (drawTool === "toggle") setPatternPixel(tableTile(), bit, row, getPatternPixel(tableTile(), bit, row) ? 0 : 1);
          else setPatternPixel(tableTile(), bit, row, value);
        }
        selectedRow = row;
        dirty = true;
        renderAll();
      };

      editCanvas.addEventListener("mousedown", () => { drawActionActive = false; });
      editCanvas.addEventListener("click", drawTilePixel);
      editCanvas.addEventListener("mousemove", (event) => {
        if (event.buttons !== 1 || drawTool === "line" || drawTool === "fill") return;
        drawTilePixel(event);
      });
      const shiftSelectedTile = (dx, dy) => {
        pushUndo();
        shiftTilePattern(tableTile(), dx, dy);
        dirty = true;
        renderAll();
      };
      shiftUpButton.addEventListener("click", () => shiftSelectedTile(0, -1));
      shiftDownButton.addEventListener("click", () => shiftSelectedTile(0, 1));
      shiftLeftButton.addEventListener("click", () => shiftSelectedTile(-1, 0));
      shiftRightButton.addEventListener("click", () => shiftSelectedTile(1, 0));
      hexEditor.addEventListener("change", parsePatternHexEditor);
      hexEditor.addEventListener("blur", parsePatternHexEditor);
      const stopPointerActions = () => {
        drawActionActive = false;
        mapActionActive = false;
      };
      window.addEventListener("mouseup", stopPointerActions);

      const closeDialog = () => {
        window.removeEventListener("mouseup", stopPointerActions);
        overlay.remove();
        resolve(dirty);
      };
      close.addEventListener("click", closeDialog);
      cancel.addEventListener("click", closeDialog);
      insert.addEventListener("click", () => insertProjectFileTileScreenSnippet("TileScreen", group));
      exportDat.addEventListener("click", () => {
        downloadTextFile(datFilenameForTileGroup(group), icvgmDatTextFromTileTables({ pattern, color, name }));
        setStatus("Exported ICVGM .dat from current tile tables.");
      });
      exportPc.addEventListener("click", () => {
        downloadBinaryFile(pcFilenameForTableGroup(group), pcBytesFromPictureTables({ pattern, color, name }));
        setStatus("Exported .pc from current tile screen.");
      });
      save.addEventListener("click", async () => {
        try {
          const encodedPattern = await encodedProjectBytes(group.patternFile, pattern);
          const encodedColor = await encodedProjectBytes(group.colorFile, color);
          const encodedName = await encodedProjectBytes(group.nameFile, name);
          upsertProjectFile({
            ...group.patternFile,
            base64: bytesToBase64(encodedPattern.bytes),
            codec: encodedPattern.codec
          });
          upsertProjectFile({
            ...group.colorFile,
            base64: bytesToBase64(encodedColor.bytes),
            codec: encodedColor.codec
          });
          upsertProjectFile({
            ...group.nameFile,
            base64: bytesToBase64(encodedName.bytes),
            codec: encodedName.codec
          });
          dirty = false;
          setStatus("Saved tile tables back to project files.");
        } catch (error) {
          setStatus(`Saving tile tables failed: ${error?.message || error}`);
        }
      });

      renderAll();
    });
  }

  async function previewProjectFilePicture(entry) {
    try {
      await previewPictureProjectFile(entry, getProject().projectFiles || [], {
        projectFileBytes,
        decompressBytes,
        detectCodecFromName,
        resolvePictureFiles: resolveEditorPictureFiles
      });
      setStatus(`Showing picture preview for ${entry.path}.`);
    } catch (error) {
      setStatus(`Picture preview failed for ${entry.path}: ${error?.message || error}`);
    }
  }

  function formatSignedBytes(bytes) {
    const value = Number(bytes) || 0;
    return value >= 0 ? `saves ${formatByteSize(value)}` : `costs ${formatByteSize(-value)}`;
  }

  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function createPictureImportOptionsChooser(file) {
    if (typeof document === "undefined") {
      return { resize: "fit", brightness: 0, contrast: 0, saturation: 0, gamma: 100, ditherMode: "error-diffusion", ditherAmount: 75, imageSmoothing: true };
    }
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "picture-import-modal";

      const panel = document.createElement("div");
      panel.className = "picture-import-modal__panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-labelledby", "picture-import-title");

      const header = document.createElement("header");
      header.className = "picture-import-modal__header";
      const heading = document.createElement("div");
      const title = document.createElement("h2");
      title.id = "picture-import-title";
      title.textContent = "PICTURE / GRAPHICS IMPORT";
      const filename = document.createElement("div");
      filename.className = "picture-import-modal__filename";
      filename.textContent = file.name;
      heading.append(title, filename);
      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "picture-import-modal__close";
      closeButton.textContent = "✕";
      closeButton.title = "Close";
      closeButton.setAttribute("aria-label", "Close picture import");
      header.append(heading, closeButton);
      panel.appendChild(header);

      const help = document.createElement("p");
      help.className = "picture-import-modal__help";
      help.textContent = "Choose fit and CV Paint-style color conversion before Coleco/TMS9918 compression. The preview is the final pattern/color result.";
      panel.appendChild(help);

      const body = document.createElement("div");
      body.className = "picture-import-modal__body";

      const form = document.createElement("div");
      form.className = "picture-import-modal__controls";

      const makeLabel = (text) => {
        const label = document.createElement("label");
        label.className = "picture-import-modal__field";
        label.textContent = text;
        return label;
      };

      const resizeLabel = makeLabel("Image fit");
      const resize = document.createElement("select");
      for (const [value, text] of [
        ["fit", "Fit inside 256x192, preserve aspect ratio"],
        ["cover", "Crop to fill 256x192, preserve aspect ratio"],
        ["stretch", "Stretch to 256x192"]
      ]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = text;
        resize.appendChild(option);
      }
      resizeLabel.appendChild(resize);
      form.appendChild(resizeLabel);

      const makeRange = (text, min, max, value) => {
        const label = makeLabel(`${text}: ${value}`);
        const input = document.createElement("input");
        input.type = "range";
        input.min = String(min);
        input.max = String(max);
        input.value = String(value);
        input.addEventListener("input", () => {
          label.firstChild.textContent = `${text}: ${input.value}`;
        });
        label.appendChild(input);
        return { label, input };
      };

      const brightness = makeRange("Brightness", -100, 100, 0);
      const contrast = makeRange("Contrast", -100, 100, 0);
      const saturation = makeRange("Saturation", -100, 100, 0);
      const gamma = makeRange("Gamma", 10, 400, 100);
      form.appendChild(brightness.label);
      form.appendChild(contrast.label);
      form.appendChild(saturation.label);
      form.appendChild(gamma.label);

      const ditherLabel = makeLabel("Dithering");
      const ditherMode = document.createElement("select");
      for (const [value, text] of [
        ["error-diffusion", "Error diffusion (CV Paint row 8x1)"],
        ["ordered-4x4", "Ordered Bayer 4x4"],
        ["ordered-2x2", "Ordered Bayer 2x2"],
        ["ordered-8x8", "Ordered Bayer 8x8"],
        ["none", "None / best pair per row"]
      ]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = text;
        ditherMode.appendChild(option);
      }
      ditherLabel.appendChild(ditherMode);
      form.appendChild(ditherLabel);

      const ditherAmount = makeRange("Dithering %", 0, 100, 75);
      form.appendChild(ditherAmount.label);

      const smoothingLabel = document.createElement("label");
      smoothingLabel.className = "picture-import-modal__check";
      const smoothing = document.createElement("input");
      smoothing.type = "checkbox";
      smoothing.checked = true;
      smoothingLabel.appendChild(smoothing);
      smoothingLabel.appendChild(document.createTextNode("Smooth resize"));
      form.appendChild(smoothingLabel);

      const previewWrap = document.createElement("div");
      previewWrap.className = "picture-import-modal__preview";
      const previewTitle = document.createElement("strong");
      previewTitle.textContent = "ColecoVision preview";
      const previewCanvas = document.createElement("canvas");
      previewCanvas.className = "picture-import-modal__canvas";
      previewCanvas.width = 512;
      previewCanvas.height = 384;
      const previewStatus = document.createElement("small");
      previewStatus.textContent = "Rendering preview...";
      previewWrap.appendChild(previewTitle);
      previewWrap.appendChild(previewCanvas);
      previewWrap.appendChild(previewStatus);

      body.appendChild(form);
      body.appendChild(previewWrap);
      panel.appendChild(body);

      let previewTimer = 0;
      let previewSeq = 0;
      const currentOptions = () => ({
        resize: resize.value,
        brightness: Number(brightness.input.value),
        contrast: Number(contrast.input.value),
        saturation: Number(saturation.input.value),
        gamma: Number(gamma.input.value),
        ditherMode: ditherMode.value,
        ditherAmount: Number(ditherAmount.input.value),
        imageSmoothing: smoothing.checked
      });
      const renderPreview = () => {
        clearTimeout(previewTimer);
        const seq = ++previewSeq;
        previewStatus.textContent = "Rendering preview...";
        previewTimer = setTimeout(async () => {
          try {
            const tables = await imageFileToColecoBitmapTables(file, currentOptions());
            if (seq !== previewSeq) return;
            const preview = colecoBitmapTablesToImageData ? await colecoBitmapTablesToImageData(tables) : null;
            if (!preview) throw new Error("Preview renderer is unavailable.");
            const temp = document.createElement("canvas");
            temp.width = preview.width;
            temp.height = preview.height;
            temp.getContext("2d").putImageData(new ImageData(preview.data, preview.width, preview.height), 0, 0);
            const ctx = previewCanvas.getContext("2d");
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
            ctx.drawImage(temp, 0, 0, previewCanvas.width, previewCanvas.height);
            previewStatus.textContent = "Preview shows the final Coleco pattern/color result before compression.";
          } catch (error) {
            if (seq === previewSeq) previewStatus.textContent = `Preview failed: ${error?.message || error}`;
          }
        }, 250);
      };

      const actions = document.createElement("div");
      actions.className = "picture-import-modal__actions";

      const closeWith = (value) => {
        document.removeEventListener("keydown", onKeyDown);
        overlay.remove();
        resolve(value);
      };
      const onKeyDown = (event) => {
        if (event.key === "Escape") closeWith(null);
      };
      closeButton.addEventListener("click", () => closeWith(null));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) closeWith(null);
      });
      document.addEventListener("keydown", onKeyDown);
      const convert = document.createElement("button");
      convert.type = "button";
      convert.className = "picture-import-modal__convert";
      convert.textContent = "Convert and compare compression";
      convert.addEventListener("click", () => closeWith({
        ...currentOptions()
      }));
      actions.appendChild(convert);

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "picture-import-modal__cancel";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => closeWith(null));
      actions.appendChild(cancel);
      panel.appendChild(actions);

      overlay.appendChild(panel);
      document.body.appendChild(overlay);
      for (const control of [resize, brightness.input, contrast.input, saturation.input, gamma.input, ditherMode, ditherAmount.input, smoothing]) {
        control.addEventListener("input", renderPreview);
        control.addEventListener("change", renderPreview);
      }
      renderPreview();
    });
  }

  async function evaluatePictureCompressionCandidatesWithWorkers(tables, codecs) {
    const requestedCodecs = Array.isArray(codecs) && codecs.length
      ? codecs
      : ["raw", "mdkrle", "nibble", "zx0", "zx1", "zx2", "aplib", "megalz", "exomizer", "msc1", "zx7", "dan2", "dan1", "dan3", "pletter", "bitbuster", "lzf"];
    if (typeof Worker === "undefined" || typeof URL === "undefined") {
      return evaluatePictureCompressionCandidates(tables, { codecs: requestedCodecs, compressBytes, decompressBytes });
    }
    const rawCodecs = requestedCodecs.filter((codec) => codec === "raw");
    const workerCodecs = requestedCodecs.filter((codec) => codec !== "raw");
    const rawCandidates = rawCodecs.length
      ? await evaluatePictureCompressionCandidates(tables, { codecs: rawCodecs, compressBytes, decompressBytes })
      : [];
    const workerUrl = new URL("./pictureCompressionWorker.js?v=20261129-z80-timing", import.meta.url);
    const jobs = workerCodecs.map((codec, index) => new Promise((resolve) => {
      const worker = new Worker(workerUrl, { type: "module" });
      const id = `${Date.now()}-${index}-${codec}`;
      worker.onmessage = (event) => {
        worker.terminate();
        resolve(event.data?.candidate || { codec, label: codec, error: "Worker returned no candidate." });
      };
      worker.onerror = (event) => {
        worker.terminate();
        resolve({ codec, label: codec, error: event?.message || "Worker compression failed." });
      };
      worker.postMessage({
        id,
        codec,
        pattern: tables.pattern.buffer.slice(tables.pattern.byteOffset, tables.pattern.byteOffset + tables.pattern.byteLength),
        color: tables.color.buffer.slice(tables.color.byteOffset, tables.color.byteOffset + tables.color.byteLength)
      });
    }));
    return [...rawCandidates, ...(await Promise.all(jobs))];
  }

  async function evaluateCompressionComponentsWithWorkers({ components, codecs, optionByCodec, fallbackEvaluate }) {
    const requestedCodecs = Array.isArray(codecs) && codecs.length
      ? codecs
      : Array.from(optionByCodec.keys());
    if (typeof Worker === "undefined" || typeof URL === "undefined") {
      return fallbackEvaluate(requestedCodecs);
    }
    const rawCodecs = requestedCodecs.filter((codec) => codec === "raw");
    const workerCodecs = requestedCodecs.filter((codec) => codec !== "raw");
    const rawCandidates = rawCodecs.length ? await fallbackEvaluate(rawCodecs) : [];
    const workerUrl = new URL("./pictureCompressionWorker.js?v=20261129-z80-timing", import.meta.url);
    const jobs = workerCodecs.map((codec, index) => new Promise((resolve) => {
      const option = optionByCodec.get(codec);
      if (!option) {
        resolve({ codec, label: codec, error: "Unknown compression codec." });
        return;
      }
      const worker = new Worker(workerUrl, { type: "module" });
      const id = `${Date.now()}-${index}-${codec}`;
      worker.onmessage = (event) => {
        worker.terminate();
        resolve(event.data?.candidate || { codec, label: option.label || codec, error: "Worker returned no candidate." });
      };
      worker.onerror = (event) => {
        worker.terminate();
        resolve({ ...option, error: event?.message || "Worker compression failed." });
      };
      worker.postMessage({
        id,
        codec,
        option,
        components: components.map(([name, bytes]) => {
          const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
          return {
            name,
            bytes: input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength)
          };
        })
      });
    }));
    return [...rawCandidates, ...(await Promise.all(jobs))];
  }

  function createPictureCompressionChooser(file, candidates, options = {}) {
    if (typeof document === "undefined") {
      return selectPictureCompressionCandidate?.(candidates, "smallest-total") || candidates.find((candidate) => !candidate.error);
    }
    const rawLabel = options.rawLabel || "Raw picture data is 12 KB";
    const titleLabel = options.title || "picture compression";
    const usable = candidates.filter((candidate) => !candidate.error);
    if (!usable.length) return null;
    return new Promise((resolve) => {
      let sortMode = "total";
      const overlay = document.createElement("div");
      overlay.className = "picture-compression-modal";

      const panel = document.createElement("div");
      panel.className = "picture-compression-modal__panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-labelledby", "picture-compression-title");

      const header = document.createElement("header");
      header.className = "picture-compression-modal__header";
      const heading = document.createElement("div");
      const title = document.createElement("h2");
      title.id = "picture-compression-title";
      title.textContent = "PICTURE / GRAPHICS IMPORT";
      const filename = document.createElement("div");
      filename.className = "picture-compression-modal__filename";
      filename.textContent = `${file.name} · ${titleLabel}`;
      heading.append(title, filename);
      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "picture-compression-modal__close";
      closeButton.textContent = "✕";
      closeButton.title = "Close";
      closeButton.setAttribute("aria-label", "Close picture import");
      header.append(heading, closeButton);
      panel.appendChild(header);

      const content = document.createElement("div");
      content.className = "picture-compression-modal__content";
      panel.appendChild(content);

      const bestTotal = selectPictureCompressionCandidate?.(usable, "smallest-total");
      const bestData = selectPictureCompressionCandidate?.(usable, "smallest-data");
      const summary = document.createElement("p");
      summary.textContent = `${rawLabel}. Pick a card, or use the quick buttons for the smallest first-use total or smallest data only. Browser ms are verification timings; Z80/VDP runtime is ranked by codec family.`;
      summary.className = "picture-compression-modal__summary";
      content.appendChild(summary);

      const closeWith = (candidate) => {
        document.removeEventListener("keydown", onKeyDown);
        overlay.remove();
        resolve(candidate || null);
      };
      const onKeyDown = (event) => {
        if (event.key === "Escape") closeWith(null);
      };
      closeButton.addEventListener("click", () => closeWith(null));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) closeWith(null);
      });
      document.addEventListener("keydown", onKeyDown);

      const quick = document.createElement("div");
      quick.className = "picture-compression-modal__quick";
      for (const item of [
        { label: `Best total: ${bestTotal?.label || "n/a"}`, candidate: bestTotal },
        { label: `Smallest data: ${bestData?.label || "n/a"}`, candidate: bestData },
        { label: "Raw/no compression", candidate: usable.find((candidate) => candidate.codec === "raw") || usable[0] }
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = item.label;
        button.className = "picture-compression-modal__quick-button";
        button.addEventListener("click", () => closeWith(item.candidate));
        quick.appendChild(button);
      }
      content.appendChild(quick);

      const sortBar = document.createElement("div");
      sortBar.className = "picture-compression-modal__sort";
      const sortLabel = document.createElement("span");
      sortLabel.textContent = "Sort:";
      sortBar.appendChild(sortLabel);
      const sortButtons = [
        { mode: "total", label: "Total ROM" },
        { mode: "data", label: "Data only" },
        { mode: "compress", label: "Compress speed" },
        { mode: "runtime", label: "Z80/VDP runtime class" },
        { mode: "z80-direct", label: "Z80: Direct to VRAM" },
        { mode: "z80-ram", label: "Z80: Decode to RAM" },
        { mode: "z80-ram-upload", label: "Z80: RAM + upload" }
      ];
      content.appendChild(sortBar);

      const grid = document.createElement("div");
      grid.className = "picture-compression-modal__grid";
      const sortedCandidates = () => {
        const sorted = [...candidates];
        const valueFor = (candidate) => {
          if (candidate.error) return Number.POSITIVE_INFINITY;
          if (sortMode === "data") return candidate.dataBytes;
          if (sortMode === "compress") return candidate.compressionMs ?? Number.POSITIVE_INFINITY;
          if (sortMode === "runtime") return z80RuntimeForCandidate(candidate).rank;
          if (sortMode.startsWith("z80-")) return codecDecodeTimingSortKey(candidate, sortMode.slice(4));
          return candidate.totalFirstUseBytes;
        };
        return sorted.sort((a, b) => valueFor(a) - valueFor(b) || (a.dataBytes ?? 0) - (b.dataBytes ?? 0));
      };
      const renderGrid = () => {
        grid.textContent = "";
        for (const button of sortBar.querySelectorAll("button")) {
          button.classList.toggle("is-active", button.dataset.sortMode === sortMode);
        }
        for (const candidate of sortedCandidates()) {
          const card = document.createElement("button");
          card.type = "button";
          card.className = `picture-compression-card${candidate.error ? " picture-compression-card--error" : ""}`;
          card.disabled = !!candidate.error;
          const badge = candidate === bestTotal ? "BEST TOTAL" : (candidate === bestData ? "SMALLEST DATA" : "");
          const runtime = z80RuntimeForCandidate(candidate);
          const timing = candidate.z80DecodeTiming || {};
          const timingLines = [["direct", "Direct to VRAM"], ["ram", "Decode to RAM"], ["ram-upload", "RAM + VRAM upload"]]
            .filter(([path]) => Number.isSafeInteger(timing[path]?.totalCycles))
            .map(([path, label]) => {
              const { totalCycles, target, stagingBytes, evidence } = timing[path];
              const buffer = stagingBytes ? `; ${formatByteSize(stagingBytes)} buffer` : "";
              return `<small title="${escapeHtml(`${target}; ${evidence}`)}">${label}: ~${totalCycles.toLocaleString()} T${buffer} (Z80)</small><br>`;
            }).join("");
          card.innerHTML = candidate.error
            ? `<strong>${escapeHtml(candidate.label)}</strong><br><small>${escapeHtml(candidate.error)}</small>`
            : `<strong>${escapeHtml(candidate.label)}</strong> ${badge ? `<small>${badge}</small>` : ""}<br>` +
              `Pattern: ${formatByteSize(candidate.patternBytes)}<br>` +
              `Color: ${formatByteSize(candidate.colorBytes)}<br>` +
              (Number.isFinite(candidate.nameBytes) ? `Name: ${formatByteSize(candidate.nameBytes)}<br>` : "") +
              `Data: ${formatByteSize(candidate.dataBytes)}<br>` +
              `Routine: ${formatByteSize(candidate.routineBytes)}<br>` +
              `<strong>Total: ${formatByteSize(candidate.totalFirstUseBytes)}</strong><br>` +
              `<small>Compress JS: ${(candidate.compressionMs || 0).toFixed(1)} ms</small><br>` +
              `<small>Verify JS: ${(candidate.decompressionMs || 0).toFixed(1)} ms</small><br>` +
              `<small title="${escapeHtml(runtime.note)}">Z80/VDP: ${escapeHtml(runtime.label)}</small><br>` +
              timingLines +
              `<small>${formatSignedBytes(candidate.totalSavingsBytes)} vs raw first use</small><br>` +
              `<small>${escapeHtml(candidate.description || "")}</small>`;
          card.addEventListener("click", () => closeWith(candidate));
          grid.appendChild(card);
        }
      };
      for (const item of sortButtons) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.sortMode = item.mode;
        button.textContent = item.label;
        button.addEventListener("click", () => {
          sortMode = item.mode;
          renderGrid();
        });
        sortBar.appendChild(button);
      }
      renderGrid();
      content.appendChild(grid);

      const footer = document.createElement("footer");
      footer.className = "picture-compression-modal__footer";
      if (options.allowCompareAll) {
        const compareAll = document.createElement("button");
        compareAll.type = "button";
        compareAll.textContent = "Compare all codecs";
        compareAll.className = "picture-compression-modal__secondary";
        compareAll.addEventListener("click", () => closeWith({ action: "compareAll" }));
        footer.appendChild(compareAll);
      }
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      cancel.className = "picture-compression-modal__cancel";
      cancel.addEventListener("click", () => closeWith(null));
      footer.appendChild(cancel);
      panel.appendChild(footer);

      overlay.appendChild(panel);
      document.body.appendChild(overlay);
    });
  }

  function createPictureCompressionProgressDialog(file, message) {
    if (typeof document === "undefined") return { close() {} };
    const overlay = document.createElement("div");
    overlay.className = "picture-compression-modal";
    const panel = document.createElement("div");
    panel.className = "picture-compression-modal__panel picture-compression-modal__panel--progress";
    panel.setAttribute("role", "status");
    panel.setAttribute("aria-live", "polite");
    const header = document.createElement("header");
    header.className = "picture-compression-modal__header";
    const heading = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = "ANALYZING COMPRESSION";
    const filename = document.createElement("div");
    filename.className = "picture-compression-modal__filename";
    filename.textContent = file.name;
    heading.append(title, filename);
    header.appendChild(heading);
    const body = document.createElement("p");
    body.className = "picture-compression-modal__progress-message";
    body.textContent = message || "Compression workers are running. This can take a few seconds for slower codecs.";
    const activity = document.createElement("div");
    activity.className = "picture-compression-modal__activity";
    activity.setAttribute("aria-hidden", "true");
    panel.append(header, body, activity);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    return {
      close() { overlay.remove(); },
      setMessage(nextMessage) { body.textContent = nextMessage; }
    };
  }
  async function buildPictureEntriesFromTablesWithChoice(file, tables, source) {
    const includeNameTable = !!tables.includeNameTable || !isDefaultPictureNameTable(tables.name);
    if (typeof evaluatePictureCompressionCandidates !== "function" || typeof buildPictureProjectFileEntriesFromCandidate !== "function") {
      const builder = source === "pcToPicture"
        ? pcFileToPictureProjectFileEntries
        : (source === "powerPaintToPicture" ? powerPaintFileToPictureProjectFileEntries : imageFileToPictureProjectFileEntries);
      return builder(file, { codec: "raw", resize: "fit" });
    }
    setStatus(`Evaluating picture compression candidates for ${file.name}...`);
    const quickCodecs = Array.isArray(pictureQuickCompressionCodecs) && pictureQuickCompressionCodecs.length
      ? pictureQuickCompressionCodecs
      : ["raw", "mdkrle", "nibble", "bitbuster", "zx7", "dan1"];
    const candidates = await evaluatePictureCompressionCandidatesWithWorkers(tables, quickCodecs);
    let selected = await createPictureCompressionChooser(file, candidates, { allowCompareAll: true });
    if (selected?.action === "compareAll") {
      setStatus(`Evaluating all picture compression codecs for ${file.name}...`);
      const progress = createPictureCompressionProgressDialog(file, "Running all compression codecs in parallel workers...");
      try {
        const allCandidates = await evaluatePictureCompressionCandidatesWithWorkers(tables, undefined);
        progress.close();
        selected = await createPictureCompressionChooser(file, allCandidates, { allowCompareAll: false });
      } catch (error) {
        progress.setMessage(`Full comparison failed: ${error?.message || error}`);
        setStatus(`Full picture compression comparison failed for ${file.name}: ${error?.message || error}`);
        return [];
      }
    }
    if (!selected) return [];
    return buildPictureProjectFileEntriesFromCandidate(file?.name || "picture", selected, {
      source,
      includeNameTable,
      nameTable: tables.name
    });
  }

  const tileTableCompressionOptions = [
    { codec: "raw", label: "Raw", description: "No decompressor, largest data, simplest runtime.", routineBytes: 0, extension: "" },
    { codec: "mdkrle", label: "RLE", description: "Tiny 46-byte routine; often good for maps and repeated tiles.", routineBytes: 46, extension: "rle" },
    { codec: "nibble", label: "Nibble", description: "DAN0nibble-derived fast RLE/data-stream codec; useful for quick testing on picture and tile data.", routineBytes: 115, extension: "nibble" },
    { codec: "zx0", label: "ZX0", description: "Strong compression with a compact 133-byte routine.", routineBytes: 133, extension: "zx0" },
    { codec: "zx1", label: "ZX1", description: "Official ZX1 compression with a compact 127-byte direct-VRAM routine.", routineBytes: 127, extension: "zx1" },
    { codec: "zx2", label: "ZX2", description: "Official ZX2 compression with a compact 115-byte direct-VRAM routine.", routineBytes: 115, extension: "zx2" },
    { codec: "aplib", label: "aPLib Compact", description: "Strong aPPack-compatible compression with a compact direct-VRAM routine.", routineBytes: 244, extension: "aplib" },
    { codec: "megalz", label: "MegaLZ", description: "DEC40-compatible compression with a compact direct-VRAM routine.", routineBytes: 162, extension: "mlz" },
    { codec: "exomizer", label: "Exomizer 2", description: "Strong compression; also uses 156 bytes of CPU RAM reserved by Amy Studio.", routineBytes: 226, extension: "exo" },
    { codec: "upkr", label: "UPKR", description: "Very strong arithmetic compression; slow to decode and uses 322 bytes of aligned CPU RAM reserved by Amy Studio.", routineBytes: 221, extension: "upkr" },
    { codec: "msc1", label: "MSC1", description: "Fast four-byte sequence compression without VRAM back-copy reads.", routineBytes: 68, extension: "msc1" },
    { codec: "zx7", label: "ZX7", description: "Older LZ compressor, useful as a comparison point.", routineBytes: 136, extension: "zx7" },
    { codec: "dan2", label: "DAN2", description: "DAN2 LZ codec; good candidate for Coleco table data.", routineBytes: 212, extension: "dan2" },
    { codec: "dan1", label: "DAN1", description: "Legacy DAN family baseline.", routineBytes: 205, extension: "dan1" },
    { codec: "dan3", label: "DAN3", description: "Full DAN3 search for the smallest result; slower to compress, with the same decompressor.", routineBytes: 205, extension: "dan3" },
    { codec: "pletter", label: "Pletter", description: "Classic MSX/Coleco-friendly LZ compressor.", routineBytes: 212, extension: "pletter" },
    { codec: "bitbuster", label: "BitBuster 1.2", description: "Classic BitBuster stream; Amy source uses codec bitbuster.", routineBytes: 166, extension: "bitbuster" },
    { codec: "lzf", label: "LZF", description: "Fast LZ family candidate.", routineBytes: 117, extension: "lzf" }
  ];

  async function evaluateTileTableCompressionCandidates(tables, codecs) {
    const requested = Array.isArray(codecs) && codecs.length
      ? codecs
      : tileTableCompressionOptions.map((option) => option.codec);
    const optionByCodec = new Map(tileTableCompressionOptions.map((option) => [option.codec, option]));
    const now = () => (typeof performance !== "undefined" && typeof performance.now === "function") ? performance.now() : Date.now();
    const components = [
      ["pattern", tables.pattern],
      ["color", tables.color],
      ["name", tables.name]
    ];
    const candidates = [];
    for (const codec of requested) {
      const option = optionByCodec.get(codec);
      if (!option) continue;
      try {
        const encoded = {};
        let dataBytes = 0;
        let compressionMs = 0;
        let decompressionMs = 0;
        for (const [component, bytes] of components) {
          const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
          if (codec === "raw") {
            encoded[component] = input;
            dataBytes += input.length;
            continue;
          }
          if (typeof compressBytes !== "function") throw new Error("No compressor available.");
          const started = now();
          const compressed = new Uint8Array(await compressBytes(codec, input));
          compressionMs += now() - started;
          if (typeof decompressBytes === "function") {
            const decompressStarted = now();
            const roundtrip = new Uint8Array(await decompressBytes(codec, compressed));
            decompressionMs += now() - decompressStarted;
            if (roundtrip.length !== input.length || roundtrip.some((value, index) => value !== input[index])) {
              throw new Error(`${component} roundtrip decompression did not match source bytes.`);
            }
          }
          encoded[component] = compressed;
          dataBytes += compressed.length;
        }
        const rawBytes = (tables.pattern?.length || 0) + (tables.color?.length || 0) + (tables.name?.length || 0);
        candidates.push({
          ...option,
          patternBytes: encoded.pattern.length,
          colorBytes: encoded.color.length,
          nameBytes: encoded.name.length,
          dataBytes,
          totalFirstUseBytes: dataBytes + option.routineBytes,
          dataSavingsBytes: rawBytes - dataBytes,
          totalSavingsBytes: rawBytes - dataBytes - option.routineBytes,
          compressionMs,
          decompressionMs,
          z80DecodeTiming: summarizeCodecDecodeTiming(codec, components.map(([name, bytes]) => ({
            name, bytes: encoded[name], outputBytes: bytes?.length || 0
          }))),
          z80RuntimeRank: z80RuntimeForCodec(codec).rank,
          z80RuntimeLabel: z80RuntimeForCodec(codec).label,
          z80RuntimeNote: z80RuntimeForCodec(codec).note,
          verified: true,
          components: encoded
        });
      } catch (error) {
        candidates.push({
          ...option,
          error: error?.message || String(error)
        });
      }
    }
    return candidates;
  }

  async function buildTileTableEntriesFromTablesWithChoice(file, tables) {
    setStatus(`Evaluating charset/tile compression candidates for ${file.name}...`);
    const quickCodecs = Array.isArray(pictureQuickCompressionCodecs) && pictureQuickCompressionCodecs.length
      ? pictureQuickCompressionCodecs
      : ["raw", "mdkrle", "nibble", "bitbuster", "zx7", "dan1"];
    const optionByCodec = new Map(tileTableCompressionOptions.map((option) => [option.codec, option]));
    const components = [
      ["pattern", tables.pattern],
      ["color", tables.color],
      ["name", tables.name]
    ];
    const evaluateTileWithWorkers = (codecs) => evaluateCompressionComponentsWithWorkers({
      components,
      codecs,
      optionByCodec,
      fallbackEvaluate: (requested) => evaluateTileTableCompressionCandidates(tables, requested)
    });
    const quickCandidates = await evaluateTileWithWorkers(quickCodecs);
    let selected = await createPictureCompressionChooser(file, quickCandidates, {
      allowCompareAll: true,
      title: "charset/tile compression",
      rawLabel: "Raw charset/tile data is 4.75 KB"
    });
    if (selected?.action === "compareAll") {
      setStatus(`Evaluating all charset/tile compression codecs for ${file.name}...`);
      const progress = createPictureCompressionProgressDialog(file, "Running all charset/tile compression codecs in parallel workers...");
      try {
        const allCandidates = await evaluateTileWithWorkers(undefined);
        progress.close();
        selected = await createPictureCompressionChooser(file, allCandidates, {
          allowCompareAll: false,
          title: "charset/tile compression",
          rawLabel: "Raw charset/tile data is 4.75 KB"
        });
      } catch (error) {
        progress.setMessage(`Full charset/tile comparison failed: ${error?.message || error}`);
        setStatus(`Full charset/tile compression comparison failed for ${file.name}: ${error?.message || error}`);
        return [];
      }
    }
    if (!selected || selected.error) return [];
    const baseName = String(file?.name || "icvgm-screen.dat")
      .replace(/\.[^.\\/]+$/, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "icvgm-screen";
    const extension = selected.extension || "";
    return ["pattern", "color", "name"].map((component) => ({
      path: extension ? `${baseName}.${component}.${extension}` : `${baseName}.${component}`,
      bytes: selected.components[component],
      codec: selected.codec === "raw" ? "raw" : selected.codec
    }));
  }

  function buildSpriteTableEntries(file, tables, sourcePrefix = tables?.sourceFormat || "sprite") {
    const baseName = String(file?.name || "icvgm-screen.dat")
      .replace(/\.[^.\\/]+$/, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "icvgm-screen";
    const entries = [];
    if (tables?.spritePattern?.length) {
      entries.push({
        path: `${baseName}.sprpat`,
        bytes: tables.spritePattern,
        kind: "sprite",
        source: `${sourcePrefix}:sprpat`
      });
    }
    if (tables?.spriteColor?.length) {
      entries.push({
        path: `${baseName}.sprcolor`,
        bytes: tables.spriteColor,
        kind: "sprite",
        source: `${sourcePrefix}:sprcolor`
      });
    }
    if (tables?.spriteAttributes?.length) {
      entries.push({
        path: `${baseName}.sprattr`,
        bytes: tables.spriteAttributes,
        kind: "sprite",
        source: `${sourcePrefix}:sprattr`
      });
    }
    return entries;
  }

  function isDefaultPictureNameTable(name) {
    if (!name || name.length < 768) return false;
    for (let index = 0; index < 768; index += 1) {
      if ((name[index] & 0xFF) !== (index & 0xFF)) return false;
    }
    return true;
  }


  function dispatchProjectFileUpdated(path) {
    window.dispatchEvent(new CustomEvent("amy-project-file-updated", { detail: { path } }));
  }

  function upsertProjectFile(entry) {
    const project = getProject();
    const nextPath = normalizeProjectFilePath(entry.path);
    const existing = (project.projectFiles || []).filter((file) => normalizeProjectFilePath(file.path).toLowerCase() !== nextPath.toLowerCase());
    setProjectFiles(normalizeProjectFiles([...existing, { ...entry, path: nextPath }]));
    clearCompiledArtifacts();
    saveProjectToStorage(getProject());
    renderProjectFiles();
    dispatchProjectFileUpdated(nextPath);
  }

  function removeProjectFile(path) {
    const project = getProject();
    const target = normalizeProjectFilePath(path).toLowerCase();
    setProjectFiles(normalizeProjectFiles((project.projectFiles || []).filter((entry) => normalizeProjectFilePath(entry.path).toLowerCase() !== target)));
    clearCompiledArtifacts();
    saveProjectToStorage(getProject());
    renderProjectFiles();
  }

  function projectFileText(entry) {
    return new TextDecoder("utf-8", { fatal: false }).decode(projectFileBytes(entry));
  }

  function openProjectFileTextEditor(entry) {
    if (isEditableProjectTextPath(entry?.path) && openProjectSourceFile) {
      openProjectSourceFile(entry);
      return;
    }
    openProjectTextEditor({
      entry,
      text: projectFileText(entry),
      setStatus,
      onSave(value) {
        const bytes = new TextEncoder().encode(value);
        upsertProjectFile({
          ...entry,
          path: entry.path,
          kind: entry.kind || fileKindFromPath(entry.path),
          base64: bytesToBase64(bytes)
        });
      }
    });
  }

  function openProjectFileJsonEditor(entry) {
    const originalText = projectFileText(entry);
    let dirty = false;

    const overlay = document.createElement("div");
    overlay.className = "graphics-editor-modal-backdrop";
    const panel = document.createElement("section");
    panel.className = "graphics-editor-modal graphics-editor-json-modal";

    const header = document.createElement("div");
    header.className = "graphics-editor-modal__header";
    const title = document.createElement("h3");
    title.textContent = entry.path || "editors.json";
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "graphics-editor-modal__close";
    closeButton.textContent = "✕";
    closeButton.title = "Close";
    closeButton.setAttribute("aria-label", "Close");
    header.append(title, closeButton);

    const hint = document.createElement("p");
    hint.className = "graphics-editor-modal__note";
    hint.textContent = "Direct editor config. Save validates JSON and the Amy Studio graphics editor schema before replacing the project file.";

    const textarea = document.createElement("textarea");
    textarea.className = "graphics-editor-json-modal__textarea";
    textarea.spellcheck = false;
    textarea.value = originalText;
    textarea.addEventListener("input", () => { dirty = textarea.value !== originalText; });

    const errorBox = document.createElement("div");
    errorBox.className = "graphics-editor-json-modal__error";
    errorBox.hidden = true;

    const actions = document.createElement("div");
    actions.className = "graphics-editor-json-modal__actions";

    const formatButton = document.createElement("button");
    formatButton.type = "button";
    formatButton.textContent = "Format";

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save";

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";
    actions.append(formatButton, saveButton, cancelButton);

    function showError(message) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }

    function validateText(value) {
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch (error) {
        throw new Error("Invalid JSON: " + error.message);
      }
      const bytes = new TextEncoder().encode(JSON.stringify(parsed, null, 2));
      parseGraphicsEditorsConfig({ ...entry, path: entry.path || "editors.json" }, bytes);
      return { parsed, bytes };
    }

    function closeEditor() {
      if (dirty && !window.confirm("Discard unsaved editors.json changes?")) return;
      overlay.remove();
    }

    formatButton.addEventListener("click", () => {
      try {
        const { parsed } = validateText(textarea.value);
        textarea.value = JSON.stringify(parsed, null, 2);
        dirty = textarea.value !== originalText;
        errorBox.hidden = true;
      } catch (error) {
        showError(error.message || String(error));
      }
    });

    saveButton.addEventListener("click", () => {
      try {
        const { parsed } = validateText(textarea.value);
        const bytes = new TextEncoder().encode(JSON.stringify(parsed, null, 2));
        upsertProjectFile({
          ...entry,
          path: entry.path || "editors.json",
          kind: entry.kind || "editor-config",
          base64: bytesToBase64(bytes)
        });
        dirty = false;
        overlay.remove();
        setStatus("Saved " + (entry.path || "editors.json") + ".");
      } catch (error) {
        showError(error.message || String(error));
      }
    });

    closeButton.addEventListener("click", closeEditor);
    cancelButton.addEventListener("click", closeEditor);

    panel.append(header, hint, textarea, errorBox, actions);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    textarea.focus();
  }


  let graphicsEditorUiPromise = null;
  function loadGraphicsEditorUi() {
    if (!graphicsEditorUiPromise) {
      graphicsEditorUiPromise = import("./graphicsEditors.js?v=20260916-scenery-path-fix").then((module) => module.createGraphicsEditorUi({
        TMS_PALETTE,
        getProject,
        normalizeProjectFilePath,
        assetNameFromProjectPath,
        projectFileBytes,
        bytesToBase64,
        detectCodecFromName,
        decompressBytes,
        compressBytes,
        commitProjectSourceText,
        upsertProjectFile,
        saveGraphicsEditorSetup,
        setStatus
      }));
    }
    return graphicsEditorUiPromise;
  }

  const graphicsEditors = {
    async openGraphicsEditorsConfig(...args) {
      try {
        return (await loadGraphicsEditorUi()).openGraphicsEditorsConfig(...args);
      } catch (error) {
        setStatus(error.message || "Cannot open graphics editors.");
      }
    },
    async openGraphicsEditorFromConfig(...args) {
      try {
        return (await loadGraphicsEditorUi()).openGraphicsEditorFromConfig(...args);
      } catch (error) {
        setStatus(error.message || "Cannot open graphics editor.");
      }
    },
    async openBitmapScreenFiles(...args) {
      try {
        return (await loadGraphicsEditorUi()).openBitmapScreenFiles(...args);
      } catch (error) {
        setStatus(error.message || "Cannot open bitmap editor.");
      }
    }
  };

  function editorsJsonEntry() {
    return (getProject().projectFiles || []).find((entry) => isGraphicsEditorsProjectFile(entry)) || null;
  }

  function makeEditorsJsonBytes(config) {
    return new TextEncoder().encode(JSON.stringify(config, null, 2));
  }

  function upsertEditorsJson(config, statusText) {
    const existing = editorsJsonEntry();
    const bytes = makeEditorsJsonBytes(config);
    parseGraphicsEditorsConfig({ path: existing?.path || "editors.json" }, bytes);
    upsertProjectFile({
      ...(existing || {}),
      path: existing?.path || "editors.json",
      kind: existing?.kind || "editor-config",
      base64: bytesToBase64(bytes)
    });
    setStatus(statusText || "Updated editors.json.");
    return { ...(existing || {}), path: existing?.path || "editors.json", kind: existing?.kind || "editor-config", base64: bytesToBase64(bytes) };
  }

  function createNewAmySourceFile() {
    const project = getProject();
    const requested = window.prompt("Amy source file name", "src/module.amy");
    if (requested === null) return;
    const clean = String(requested).trim().replace(/\\/g, "/");
    if (!clean) {
      setStatus("Amy source file creation cancelled: enter a file name.");
      return;
    }
    const withExtension = /\.(?:amy|alexis)$/i.test(clean) ? clean : `${clean}.amy`;
    const path = normalizeProjectFilePath(withExtension);
    if ((project.projectFiles || []).some((entry) => normalizeProjectFilePath(entry.path).toLowerCase() === path.toLowerCase())) {
      setStatus(`Cannot create ${path}: that project file already exists.`);
      return;
    }
    const base = path.split("/").pop().replace(/\.(?:amy|alexis)$/i, "");
    const symbol = base.replace(/[^A-Za-z0-9]+/g, "_").replace(/^\d/, "_$&") || "Module";
    const source = [`' ${base} Amy module`, `sub ${symbol}_Init:`, "  return", "end sub", ""].join("\n");
    upsertProjectFile({
      path,
      base64: bytesToBase64(new TextEncoder().encode(source)),
      kind: "amy-source",
      source: "created"
    });
    insertTextIntoSource(`include amy "${path}"`, { beforeProcedures: true });
    openProjectSourceFile?.({ path });
    setStatus(`Created ${path} and included it in the main Amy source.`);
  }

  function renameProjectFile(entry) {
    const project = getProject();
    const oldPath = normalizeProjectFilePath(entry.path);
    const requested = window.prompt("Rename project file", oldPath.slice("@project/".length));
    if (requested === null) return;
    const newPath = normalizeProjectFilePath(requested);
    if (!newPath || newPath.toLowerCase() === oldPath.toLowerCase()) return;
    if ((project.projectFiles || []).some((candidate) => normalizeProjectFilePath(candidate.path).toLowerCase() === newPath.toLowerCase())) {
      setStatus(`Cannot rename ${oldPath}: ${newPath} already exists.`);
      return;
    }
    const nextFiles = (project.projectFiles || []).map((candidate) =>
      normalizeProjectFilePath(candidate.path).toLowerCase() === oldPath.toLowerCase()
        ? { ...candidate, path: newPath, kind: fileKindFromPath(newPath) }
        : candidate);
    setProjectFiles(normalizeProjectFiles(nextFiles));
    const escaped = oldPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    project.sourceText = String(project.sourceText || "").replace(new RegExp(`([\"'])${escaped}\\1`, "gi"), `"${newPath}"`);
    if (els.sourceEditor) els.sourceEditor.value = project.sourceText;
    clearCompiledArtifacts();
    saveProjectToStorage(project);
    renderProjectFiles();
    dispatchProjectFileUpdated(newPath);
    setStatus(`Renamed ${oldPath} to ${newPath}.`);
  }

  function sourceReferencesProjectFile(entry) {
    const source = String(getProject()?.sourceText || "").replace(/\\/g, "/").toLowerCase();
    const path = normalizeProjectFilePath(entry?.path || "").toLowerCase();
    const bare = path.slice("@project/".length);
    return source.includes(`"${path}"`) || source.includes(`'${path}'`)
      || source.includes(`"${bare}"`) || source.includes(`'${bare}'`);
  }

  function graphicsEditorBindings(files) {
    const configEntry = files.find((candidate) => isGraphicsEditorsProjectFile(candidate));
    if (!configEntry) return { configEntry: null, config: null, byPath: new Map() };
    try {
      const config = parseGraphicsEditorsConfig(configEntry, projectFileBytes(configEntry));
      const byPath = new Map();
      const addRef = (ref, editor) => {
        if (!ref || (typeof ref === "object" && ref.from !== "file")) return;
        const name = typeof ref === "string" ? ref : ref.name;
        const path = normalizeProjectFilePath(name || "").toLowerCase();
        if (!path) return;
        if (!byPath.has(path)) byPath.set(path, []);
        if (!byPath.get(path).some((item) => item.name === editor.name)) byPath.get(path).push(editor);
      };
      for (const editor of config.editors || []) {
        [editor.tilesetRef, editor.patternRef, editor.colorRef, editor.sourceRef, editor.source,
          editor.dataRef, editor.data,
          ...(editor.patternRefs || []), ...(editor.colorRefs || [])].forEach((ref) => addRef(ref, editor));
      }
      return { configEntry, config, byPath };
    } catch {
      return { configEntry, config: null, byPath: new Map() };
    }
  }

  async function pictureActionCapabilities(entry) {
    const group = pictureTableGroupForEntry(entry);
    const pc = group.pcFile ? await decodedProjectBytes(group.pcFile) : null;
    const pattern = group.patternFile ? await decodedProjectBytes(group.patternFile) : null;
    const color = group.colorFile ? await decodedProjectBytes(group.colorFile) : null;
    const name = group.nameFile ? await decodedProjectBytes(group.nameFile) : null;
    const bitmap = pattern?.length === 6144 && color?.length === 6144 && isLinearMode2NameTable(name);
    const tiles = pattern?.length >= 2048 && color?.length >= 2048 && name?.length >= 768;
    const packed = pc?.length >= 12288;
    return { bitmap, tiles, preview: bitmap || tiles || packed, exportPc: bitmap || tiles || packed };
  }

  function appendGeneratedByteDataBlock(source, name, bytes) {
    if (sourceHasAmyDataBlock(name)) return source;
    const values = Array.from(bytes, (value) => "$" + value.toString(16).toUpperCase().padStart(2, "0"));
    const rows = [];
    for (let index = 0; index < values.length; index += 16) rows.push("  " + values.slice(index, index + 16).join(","));
    const block = "data " + name + " bytes\n" + rows.join("\n") + "\nend data";
    const trimmed = String(source || "").replace(/\s*$/, "");
    return trimmed ? trimmed + "\n\n" + block + "\n" : block + "\n";
  }

  function saveGraphicsEditorSetup(entry, previousName, editor) {
    const currentEntry = editorsJsonEntry() || entry;
    const config = currentEntry
      ? parseGraphicsEditorsConfig(currentEntry, projectFileBytes(currentEntry))
      : { version: 1, editors: [] };
    const wanted = String(previousName || "").trim().toLowerCase();
    const index = wanted ? config.editors.findIndex((item) => String(item.name || "").trim().toLowerCase() === wanted) : -1;
    const editors = config.editors.map((item) => ({ ...item }));
    if (index >= 0) editors[index] = editor;
    else editors.push(editor);

    let source = String(getProject().sourceText || "");
    const [width, height] = editor.animation.frameSize;
    for (let frameIndex = 0; frameIndex < editor.frameEntries.length; frameIndex += 1) {
      source = appendGeneratedByteDataBlock(source, editor.frameEntries[frameIndex], initialAnimationFrameBytes({
        baseTile: editor.baseTile,
        tileCount: editor.tileCount,
        width,
        height,
        frameIndex
      }));
    }
    if (source !== String(getProject().sourceText || "")) commitProjectSourceText(source);
    return upsertEditorsJson({ ...config, version: 1, editors }, index >= 0 ? "Updated graphics editor setup." : "Created graphics editor setup.");
  }

  function projectFileBaseWithoutCodec(path) {
    return normalizeProjectFilePath(path)
      .slice("@project/".length)
      .replace(/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble)$/i, "");
  }

  function editorNameFromBase(base) {
    return String(base || "Editor")
      .replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam|sprpat|sprcolor|sprattr)$/i, "")
      .replace(/[\/_-]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase())
      .trim() || "Editor";
  }
  function parseInlineByteDataBlocksForEditors() {
    const source = String(getProject().sourceText || "");
    const blocks = [];
    const re = /data\s+([A-Za-z_][A-Za-z0-9_]*)\s+bytes\s*\n([\s\S]*?)\n\s*end\s+data/gi;
    let match;
    while ((match = re.exec(source))) {
      const name = match[1];
      const body = match[2] || "";
      let count = 0;
      const tokens = body.replace(/'.*$/gm, "").replace(/,/g, " ").split(/\s+/).filter(Boolean);
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        let value = null;
        if (/^\$[0-9a-f]+$/i.test(token)) value = parseInt(token.slice(1), 16);
        else if (/^0x[0-9a-f]+$/i.test(token)) value = parseInt(token.slice(2), 16);
        else if (/^[0-9]+$/.test(token)) value = parseInt(token, 10);
        if (value == null || value < 0 || value > 255) continue;
        if (/^count$/i.test(tokens[i + 1] || "")) {
          const rawCount = tokens[i + 2] || "";
          let repeat = null;
          if (/^\$[0-9a-f]+$/i.test(rawCount)) repeat = parseInt(rawCount.slice(1), 16);
          else if (/^0x[0-9a-f]+$/i.test(rawCount)) repeat = parseInt(rawCount.slice(2), 16);
          else if (/^[0-9]+$/.test(rawCount)) repeat = parseInt(rawCount, 10);
          count += Number.isInteger(repeat) ? repeat : 1;
          i += 2;
        } else {
          count += 1;
        }
      }
      blocks.push({ name, count });
    }
    return blocks;
  }

  function firstPatternColorRefs() {
    const files = getProject().projectFiles || [];
    const pattern = files.find((entry) => /\.(pattern|pat|chr)(\.|$)/i.test(normalizeProjectFilePath(entry.path)));
    const color = files.find((entry) => /\.(color|col|clr)(\.|$)/i.test(normalizeProjectFilePath(entry.path)));
    return {
      patternRef: pattern ? { from: "file", name: normalizeProjectFilePath(pattern.path).slice("@project/".length) } : null,
      colorRef: color ? { from: "file", name: normalizeProjectFilePath(color.path).slice("@project/".length) } : null
    };
  }


  function inferEditorsFromProjectFiles() {
    const files = getProject().projectFiles || [];
    const byBase = new Map();
    for (const entry of files) {
      if (isGraphicsEditorsProjectFile(entry)) continue;
      const normalized = normalizeProjectFilePath(entry.path).slice("@project/".length);
      const noCodec = projectFileBaseWithoutCodec(entry.path);
      const base = noCodec.replace(/\.(pc|pattern|pat|chr|color|col|clr|name|nam|sprpat|sprcolor|sprattr)$/i, "");
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push({ entry, normalized, noCodec });
    }
    const editors = [];
    for (const [base, group] of byBase) {
      const find = (re) => group.find((item) => re.test(item.noCodec));
      const pattern = find(/\.(pattern|pat|chr)$/i);
      const color = find(/\.(color|col|clr)$/i);
      const name = find(/\.(name|nam)$/i);
      const pc = find(/\.pc$/i);
      const sprpat = find(/\.sprpat$/i);
      const sprcolor = find(/\.sprcolor$/i);
      if (pattern && color) {
        editors.push({
          name: editorNameFromBase(base) + " Charset",
          kind: "charset",
          canvas: [16, 16],
          screenAt: [0, 0],
          patternRef: { from: "file", name: pattern.normalized },
          colorRef: { from: "file", name: color.normalized },
          tileRange: [0, Math.max(0, Math.floor(projectFileBytes(pattern.entry).length / 8) - 1)]
        });
      }
      if (sprpat) {
        editors.push({
          name: editorNameFromBase(base) + " Sprites",
          kind: "sprite-patterns",
          patternRef: { from: "file", name: sprpat.normalized },
          colorRef: sprcolor ? { from: "file", name: sprcolor.normalized } : undefined,
          spriteSize: [16, 16],
          spriteCount: Math.max(1, Math.floor(projectFileBytes(sprpat.entry).length / 32)),
          basePattern: 0,
          sourceBasePattern: 0
        });
      }
    }
    const inlineBlocks = parseInlineByteDataBlocksForEditors();
    const tilemapBlocks = inlineBlocks.filter((block) => [768, 399, 360, 384].includes(block.count));
    if (tilemapBlocks.length) {
      const refs = firstPatternColorRefs();
      const groups = new Map();
      for (const block of tilemapBlocks) {
        const size = block.count === 399 ? "19x21" : (block.count === 360 ? "18x20" : (block.count === 384 ? "32x12" : "32x24"));
        if (!groups.has(size)) groups.set(size, []);
        groups.get(size).push(block.name);
      }
      for (const [size, names] of groups) {
        const [w, h] = size.split("x").map((value) => parseInt(value, 10));
        const editor = {
          name: "Inline Tilemaps " + size,
          kind: "tilemap",
          canvas: [w, h],
          screenAt: [0, 0],
          entries: names,
          blankTile: 0
        };
        if (refs.patternRef) editor.patternRef = refs.patternRef;
        if (refs.colorRef) editor.colorRef = refs.colorRef;
        editors.push(editor);
      }
    }
    return editors;
  }


  function sourceHasAmyDataBlock(name) {
    const escaped = String(name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(^|\\n)\\s*data\\s+" + escaped + "\\s+bytes\\b", "i").test(String(getProject().sourceText || ""));
  }

  function appendStarterByteDataBlock(name, byteValue, count) {
    if (sourceHasAmyDataBlock(name)) return;
    const source = String(getProject().sourceText || "").replace(/\s*$/, "");
    const block = "data " + name + " bytes\n  $" + (byteValue & 0xFF).toString(16).toUpperCase().padStart(2, "0") + " count " + count + "\nend data";
    commitProjectSourceText(source ? source + "\n\n" + block + "\n" : block + "\n");
  }

  function ensureStarterGraphicsEditorData() {
    const patternPath = "starter.pattern";
    const hasPattern = (getProject().projectFiles || []).some((entry) => normalizeProjectFilePath(entry.path).toLowerCase() === normalizeProjectFilePath(patternPath).toLowerCase());
    if (!hasPattern) {
      upsertProjectFile({
        path: patternPath,
        kind: "pattern",
        base64: bytesToBase64(new Uint8Array(2048))
      });
    }
    appendStarterByteDataBlock("UntitledNameTable", 0x20, 32 * 24);
  }


  function isLegacyEmptyStarterConfig(config) {
    const editors = Array.isArray(config?.editors) ? config.editors : [];
    if (editors.length !== 1) return false;
    const editor = editors[0];
    return String(editor?.kind || "").toLowerCase() === "tilemap"
      && String(editor?.name || "").toLowerCase() === "untitled tilemap"
      && (!Array.isArray(editor.entries) || editor.entries.length === 0)
      && !editor.patternRef
      && !editor.pattern
      && !editor.patternFile
      && !editor.tilesetRef
      && !editor.tileset
      && !editor.tilesetFile;
  }


  function isUsableStarterGraphicsConfig(config) {
    const editors = Array.isArray(config?.editors) ? config.editors : [];
    return editors.some((editor) => String(editor?.kind || "").toLowerCase() === "tilemap"
      && Array.isArray(editor.entries)
      && editor.entries.includes("UntitledNameTable")
      && String(editor.patternRef?.name || editor.patternFile || "").toLowerCase() === "starter.pattern");
  }
  function migrateLegacyEmptyStarterEditorsJson(entry) {
    const config = parseGraphicsEditorsConfig(entry, projectFileBytes(entry));
    if (isUsableStarterGraphicsConfig(config)) { ensureStarterGraphicsEditorData(); return entry; }
    if (!isLegacyEmptyStarterConfig(config)) return entry;
    ensureStarterGraphicsEditorData();
    return upsertEditorsJson({
      version: 1,
      editors: [
        {
          name: "Untitled Name Table",
          kind: "tilemap",
          canvas: [32, 24],
          screenAt: [0, 0],
          patternRef: { from: "file", name: "starter.pattern" },
          entries: ["UntitledNameTable"],
          blankTile: 32,
          addEntry: { prefix: "UntitledNameTable" }
        }
      ]
    }, "Updated old empty editors.json starter into a usable graphics editor config.");
  }
  function createEditorsJsonProjectFile({ open = false } = {}) {
    const existing = editorsJsonEntry();
    if (existing && !window.confirm("editors.json already exists. Replace it with a usable starter config?")) return;
    ensureStarterGraphicsEditorData();
    const entry = upsertEditorsJson({
      version: 1,
      editors: [
        {
          name: "Untitled Name Table",
          kind: "tilemap",
          canvas: [32, 24],
          screenAt: [0, 0],
          patternRef: { from: "file", name: "starter.pattern" },
          entries: ["UntitledNameTable"],
          blankTile: 32,
          addEntry: { prefix: "UntitledNameTable" }
        }
      ]
    }, "Created usable editors.json starter config.");
    if (open) graphicsEditors.openGraphicsEditorsConfig(entry);
  }
  function scanEditorsJsonProjectFile({ open = false } = {}) {
    // Two sources of truth: what the program uploads to the VDP (most
    // reliable) and, for files the program does not mention, their names.
    const project = getProject();
    const fromSource = inferGraphicsEditorsFromSource(project.sourceText || "", {
      files: (project.projectFiles || []).filter((file) => !isGraphicsEditorsProjectFile(file)).map((file) => {
        const codec = String(file.codec || "raw").toLowerCase();
        return {
          name: normalizeProjectFilePath(file.path).slice("@project/".length),
          length: codec === "raw" && !/\.(zx0|zx1|zx2|zx7|aplib|mlz|megalz|exo|exomizer|upkr|upk|msc1|dan1|dan2|dan3|pletter|plet5|lzf|rle|mdkrle|bitbuster|nibble|amyz)$/i.test(file.path)
            ? projectFileBytes(file).length
            : null
        };
      })
    });
    const inferred = [...fromSource.editors, ...mergeInferredEditors(fromSource.editors, inferEditorsFromProjectFiles())];
    const unresolved = fromSource.skipped.map((item) => ({ line: item.line, statement: item.text, reason: item.reason }));
    const unresolvedText = unresolved.length
      ? " " + unresolved.length + " upload" + (unresolved.length === 1 ? "" : "s") + " could not be mapped (listed under \"unresolved\" in editors.json)."
      : "";
    const existing = editorsJsonEntry();
    if (!inferred.length && !existing) {
      createEditorsJsonProjectFile({ open });
      setStatus("No graphics uploads or graphics files found. Created a starter editors.json." + unresolvedText);
      return;
    }
    let editors = inferred;
    let added = inferred.length;
    let raw = {};
    if (existing) {
      let config;
      try {
        const bytes = projectFileBytes(existing);
        config = parseGraphicsEditorsConfig(existing, bytes);
        raw = JSON.parse(new TextDecoder().decode(bytes));
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          throw new Error("Expected an editors.json object.");
        }
      } catch (error) {
        setStatus(`editors.json was not changed: ${error.message || error}`);
        return;
      }
      const additions = mergeInferredEditors(Array.isArray(raw.editors) ? raw.editors : config.editors, inferred);
      if (!additions.length && JSON.stringify(raw.unresolved) === JSON.stringify(unresolved.length ? unresolved : undefined)) {
        setStatus("editors.json already covers every graphics upload found in the program." + unresolvedText);
        if (open) graphicsEditors.openGraphicsEditorsConfig(existing);
        return;
      }
      editors = [...(Array.isArray(raw.editors) ? raw.editors : config.editors), ...additions];
      added = additions.length;
    }
    const config = { ...raw, version: raw.version ?? 1, editors };
    if (unresolved.length) config.unresolved = unresolved;
    else delete config.unresolved;
    const message = added
      ? (existing ? "Added " : "Created editors.json with ") + added + " editor" + (added === 1 ? "" : "s") + " found in the program."
      : "Updated editors.json scan diagnostics.";
    const entry = upsertEditorsJson(config, message + unresolvedText);
    if (open) graphicsEditors.openGraphicsEditorsConfig(entry);
  }


  function syncGraphicsEditorsMenuState() {
    const button = els.btnOpenGraphicsEditors;
    if (!button) return;
    const hasEditorsJson = Boolean(editorsJsonEntry());
    button.disabled = !hasEditorsJson;
    button.title = hasEditorsJson
      ? "Open graphics editors defined in editors.json."
      : "Add editors.json or use Scan/init editors.json first.";
  }
  function openGraphicsEditorsFromProject() {
    setStatus("Opening graphics editors...");
    const existing = editorsJsonEntry();
    if (existing) {
      try {
        const entry = migrateLegacyEmptyStarterEditorsJson(existing);
        graphicsEditors.openGraphicsEditorsConfig(entry);
      } catch (error) {
        setStatus("Cannot open editors.json: " + (error.message || error) + ". Opening JSON editor.");
        openProjectFileJsonEditor(existing);
      }
      return;
    }
    scanEditorsJsonProjectFile({ open: true });
  }


  function makeProjectFilePreviewButton(entry, onPreview) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-button--preview project-file__preview";
    button.title = `Preview ${entry.path}`;
    button.setAttribute("aria-label", `Preview ${entry.path}`);
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
    button.addEventListener("click", onPreview);
    return button;
  }
  function setProjectFileActionIcon(button, icon, label) {
    const paths = {
      edit: '<path d="M4 20l4-1 11-11-3-3L5 16zM14 7l3 3"/>',
      sound: '<path d="M9 18V6l10-2v12M9 10l10-2M6 18a3 2 0 1 1-6 0 3 2 0 1 1 6 0Zm13-2a3 2 0 1 1-6 0 3 2 0 1 1 6 0Z"/>',
      remove: '<path d="M5 7h14M9 7V4h6v3M8 7l1 13h6l1-13M10 10v7M14 10v7"/>'
    };
    button.classList.add("project-file__icon-action");
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[icon] || ""}</svg>`;
  }
  function soundInspectionForEntry(entry) {
    return inspectProjectSoundFile(entry, projectFileBytes(entry));
  }
  function inspectSourceSoundTables(source) {
    const analysis = inspectSoundTableSource(source);
    return analysis.tables.length ? analysis : null;
  }
  function openSourceSoundTableCreator(sourceText) {
    const overlay = document.createElement("div");
    overlay.className = "graphics-editor-modal-backdrop";
    const panel = document.createElement("section");
    panel.className = "graphics-editor-modal graphics-editor-json-modal sound-table-creator-modal";
    const header = document.createElement("div");
    header.className = "graphics-editor-modal__header";
    const title = document.createElement("h3");
    title.textContent = "New Sound Table";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "graphics-editor-modal__close";
    close.textContent = "✕";
    close.setAttribute("aria-label", "Close sound table creator");
    header.append(title, close);
    const note = document.createElement("p");
    note.className = "graphics-editor-modal__note";
    note.textContent = "Background music is kept first, beginning at slot 1 ($702B). Put effects in later slots; effects sharing a slot interrupt each other.";
    const newTinyButton = document.createElement("button");
    newTinyButton.type = "button";
    newTinyButton.textContent = "+ Tiny music";
    newTinyButton.title = "Create a separate Tiny Sound music table";
    newTinyButton.addEventListener("click", () => {
      overlay.remove();
      openTinySoundImportDialog({ initialText: buildTinySoundStarterSource(), initialName: "MySong", creating: true });
    });
    const settings = document.createElement("div");
    settings.className = "sound-table-creator__settings";
    const tableLabel = document.createElement("label");
    tableLabel.textContent = "Table name";
    const tableName = document.createElement("input");
    tableName.value = "GameSoundTable";
    tableLabel.appendChild(tableName);
    const areaLabel = document.createElement("label");
    areaLabel.textContent = "Sound slots";
    const areaCount = document.createElement("select");
    for (let count = 1; count <= 8; count += 1) {
      const option = document.createElement("option");
      option.value = String(count);
      option.textContent = String(count);
      if (count === 6) option.selected = true;
      areaCount.appendChild(option);
    }
    areaLabel.appendChild(areaCount);
    settings.append(tableLabel, areaLabel);
    const rows = document.createElement("div");
    rows.className = "sound-table-creator__rows";
    const preview = document.createElement("pre");
    preview.className = "sound-table-creator__preview";
    const previewDetails = document.createElement("details");
    const previewSummary = document.createElement("summary");
    previewSummary.textContent = "Generated Amy source";
    previewDetails.append(previewSummary, preview);
    previewDetails.hidden = true;
    const message = document.createElement("p");
    message.className = "graphics-editor-json-modal__error";
    const actions = document.createElement("div");
    actions.className = "graphics-editor-json-modal__actions";
    const addMusic = document.createElement("button");
    addMusic.type = "button";
    addMusic.textContent = "+ BIOS music";
    const addSfx = document.createElement("button");
    addSfx.type = "button";
    addSfx.textContent = "+ BIOS sound";
    const create = document.createElement("button");
    create.type = "button";
    create.textContent = "Create table";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    actions.append(addMusic, addSfx, create, cancel);
    let nextMusic = 1;
    let nextSfx = 1;
    let built = null;
    function addRow(role) {
      const row = document.createElement("div");
      row.className = "sound-table-creator__row";
      row.dataset.role = role;
      const name = document.createElement("input");
      name.setAttribute("aria-label", "Sound name");
      name.value = role === "music" ? `MusicVoice${nextMusic++}` : `SoundEffect${nextSfx++}`;
      const roleText = document.createElement("span");
      roleText.textContent = role === "music" ? "Music" : "SFX";
      const slot = document.createElement("select");
      slot.setAttribute("aria-label", "Sound slot");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "−";
      remove.title = "Remove sound";
      remove.setAttribute("aria-label", "Remove sound");
      remove.addEventListener("click", () => { row.remove(); update(); });
      row.append(name, roleText, slot, remove);
      const firstSfx = role === "music" ? [...rows.children].find((item) => item.dataset.role === "sfx") : null;
      if (firstSfx) rows.insertBefore(row, firstSfx);
      else rows.appendChild(row);
      for (const item of rows.children) refreshSlots(item);
      if (firstSfx && firstSfx.querySelector("select").value === "1") {
        firstSfx.querySelector("select").value = areaCount.value;
      }
      update();
      previewDetails.hidden = false;
      previewDetails.open = true;
    }
    function refreshSlots(row, role = row.dataset.role) {
      const slot = row.querySelector("select");
      const previous = Number(slot.value);
      slot.textContent = "";
      const count = Number(areaCount.value);
      for (let index = 1; index <= count; index += 1) {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = `Slot ${index}`;
        slot.appendChild(option);
      }
      const firstEntry = row === rows.firstElementChild;
      slot.value = String(previous >= 1 && previous <= count ? previous : firstEntry ? 1 : role === "music" ? Math.min(rows.querySelectorAll('[data-role="music"]').length, count) : count);
      slot.disabled = firstEntry;
    }
    function update() {
      if (!rows.children.length) {
        built = null;
        preview.textContent = "";
        previewDetails.hidden = true;
        message.className = "graphics-editor-modal__note";
        message.hidden = false;
        message.textContent = "Add BIOS music or a BIOS sound effect.";
        create.disabled = true;
        return;
      }
      try {
        built = buildColecoSoundTableSource({
          tableName: tableName.value.trim(),
          areaCount: Number(areaCount.value),
          sounds: [...rows.children].map((row) => ({
            name: row.querySelector("input").value.trim(),
            role: row.dataset.role,
            slot: Number(row.querySelector("select").value)
          }))
        });
        preview.textContent = `${built.setup}\n\n${built.asm}`;
        previewDetails.hidden = false;
        message.className = "graphics-editor-json-modal__error";
        message.hidden = true;
        if (built.sharedSlots.length) {
          message.hidden = false;
          message.textContent = built.sharedSlots.map((shared) => `Slot ${shared.slot} is shared: ${shared.names.join(", ")}. These sounds interrupt each other.`).join(" ");
        }
        create.disabled = false;
      } catch (error) {
        built = null;
        preview.textContent = "";
        message.className = "graphics-editor-json-modal__error";
        message.hidden = false;
        message.textContent = error.message;
        create.disabled = true;
      }
    }
    areaCount.addEventListener("change", () => { for (const row of rows.children) refreshSlots(row); update(); });
    settings.addEventListener("input", update);
    rows.addEventListener("input", update);
    addMusic.addEventListener("click", () => addRow("music"));
    addSfx.addEventListener("click", () => addRow("sfx"));
    const dismiss = () => overlay.remove();
    close.addEventListener("click", dismiss);
    cancel.addEventListener("click", dismiss);
    overlay.addEventListener("click", (event) => { if (event.target === overlay) dismiss(); });
    create.addEventListener("click", () => {
      if (!built) return;
      try {
        const updatedSource = insertColecoSoundTableSource(els.sourceEditor.value, built);
        commitProjectSourceText(updatedSource);
        setStatus(`Created ${tableName.value.trim()}.`);
        dismiss();
        const updatedAnalysis = inspectSourceSoundTables(updatedSource);
        if (updatedAnalysis) openSourceSoundInspector(updatedAnalysis);
      } catch (error) {
        message.hidden = false;
        message.textContent = error.message || String(error);
      }
    });
    update();
    panel.append(header, note, newTinyButton, settings, rows, actions, message, previewDetails);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
  }
  function openSourceSoundInspector(analysis) {
    openProjectSoundInspector({ path: "Amy source" }, analysis);
  }
  // Import an existing, already-encoded Tiny Sound (SPECIAL-04) .asm/.inc file: paste or
  // pick a file, preview what it decodes to, pick which stream is channel 1/2, attach it to
  // the project, and wire up "set sound table"/"play song" when it's safe to do so
  // automatically (no sound table installed yet). Deliberately does not attempt to convert
  // CVBasic MUSIC blocks, MIDI, or any other format - only real Tiny Sound bytes this
  // project's own decoder can already prove valid via decodeTinySoundSource.
  function openTinySoundImportDialog({ onImported, initialText = "", initialName = "MyMusic", creating = false } = {}) {
    const existingDialog = document.querySelector(".tiny-import-modal");
    if (existingDialog) {
      existingDialog.querySelector("input, textarea, button")?.focus();
      return;
    }
    let activeSoundPreview = null;
    let inserting = false;
    const backdrop = document.createElement("div");
    backdrop.className = "graphics-editor-modal-backdrop";
    const dialog = document.createElement("section");
    dialog.className = "graphics-editor-modal graphics-editor-json-modal tiny-import-modal";
    const header = document.createElement("div");
    header.className = "graphics-editor-modal__header";
    const title = document.createElement("h3");
    title.textContent = creating ? "New Tiny Song" : "Import Tiny Sound";
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "graphics-editor-modal__close";
    closeButton.textContent = "✕";
    closeButton.setAttribute("aria-label", "Close Tiny Sound import");
    header.append(title, closeButton);
    const note = document.createElement("p");
    note.className = "graphics-editor-modal__note";
    note.textContent = creating
      ? "Start with two editable Tiny Sound channels. Name the song, insert it, then edit and audition its notes in the sequencer."
      : "Paste or pick an existing Tiny Sound (SPECIAL-04) .asm/.inc file - the kind produced by a real Tiny Sound tracker/exporter. This does not convert MIDI, CVBasic, or any other music format; only real, already-encoded Tiny Sound streams are accepted.";

    const pasteLabel = document.createElement("label");
    pasteLabel.className = "tiny-import__field";
    pasteLabel.textContent = "Paste ASM";
    const textarea = document.createElement("textarea");
    textarea.rows = 8;
    textarea.className = "tiny-import__textarea";
    pasteLabel.appendChild(textarea);

    const fileRow = document.createElement("div");
    fileRow.className = "tiny-import__file-row";
    const fileLabel = document.createElement("label");
    fileLabel.textContent = "...or pick a file";
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".asm,.inc,.s,.txt";
    fileLabel.appendChild(fileInput);
    fileRow.appendChild(fileLabel);

    const scanStatus = document.createElement("p");
    scanStatus.className = "tiny-import__status";
    scanStatus.textContent = "Paste or pick a file to scan for Tiny Sound streams.";

    const pickers = document.createElement("div");
    pickers.className = "tiny-import__pickers";
    const ch1Label = document.createElement("label");
    ch1Label.textContent = "Channel 1 stream";
    const ch1Select = document.createElement("select");
    ch1Select.disabled = true;
    ch1Label.appendChild(ch1Select);
    const ch2Label = document.createElement("label");
    ch2Label.textContent = "Channel 2 stream";
    const ch2Select = document.createElement("select");
    ch2Select.disabled = true;
    ch2Label.appendChild(ch2Select);
    pickers.append(ch1Label, ch2Label);

    const regionLabel = document.createElement("label");
    regionLabel.textContent = "Region";
    const regionSelect = document.createElement("select");
    regionSelect.append(new Option("NTSC", "NTSC"), new Option("PAL", "PAL"));
    regionLabel.appendChild(regionSelect);

    const nameLabel = document.createElement("label");
    nameLabel.textContent = "Song name";
    const nameInput = document.createElement("input");
    const songNameInUse = (candidate) => {
      const symbolPattern = new RegExp(`(?:^|\\n)\\s*${candidate}_(?:table|song|ch[12])\\s*:`, "i");
      return symbolPattern.test(els.sourceEditor.value)
        || (getProject().projectFiles || []).some((entry) => symbolPattern.test(projectFileText(entry)));
    };
    let uniqueName = initialName;
    for (let suffix = 2; songNameInUse(uniqueName); suffix += 1) uniqueName = `${initialName}${suffix}`;
    nameInput.value = uniqueName;
    nameLabel.appendChild(nameInput);

    const fileNameLabel = document.createElement("label");
    fileNameLabel.textContent = "Attach as file";
    const fileNameInput = document.createElement("input");
    fileNameLabel.appendChild(fileNameInput);
    let fileNameEdited = false;
    fileNameInput.addEventListener("input", () => { fileNameEdited = true; });
    const syncFileName = () => {
      if (fileNameEdited) return;
      const slug = (nameInput.value || "mymusic").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "mymusic";
      fileNameInput.value = `${slug}-tiny-music.asm`;
    };
    syncFileName();
    nameInput.addEventListener("input", syncFileName);

    const previewInfo = document.createElement("p");
    previewInfo.className = "tiny-import__preview-info";
    const errorMessage = document.createElement("p");
    errorMessage.className = "graphics-editor-json-modal__error";
    errorMessage.hidden = true;

    const sourceSoundAnalysis = inspectSoundTableSource(els.sourceEditor.value);
    const projectFileHasTable = (getProject().projectFiles || []).some((entry) =>
      inspectSoundTableSource(projectFileText(entry)).tables.length > 0);
    const hasExistingTable = sourceSoundAnalysis.tables.length > 0 || projectFileHasTable;
    const hasOrphanTableSetup = !hasExistingTable && /(?:^|\n)\s*set\s+sound\s+table\b/i.test(els.sourceEditor.value);
    const tableStatus = document.createElement("p");
    tableStatus.className = "tiny-import__status tiny-import__table-status";
    tableStatus.textContent = hasExistingTable
      ? "This project already uses a sound table. Import will attach a separate table without activating it. The exact setup and play lines will be left as comments in SOURCE."
      : hasOrphanTableSetup
        ? "The current sound-table setup has no matching table data. It will be replaced by this complete Tiny Sound table."
        : "No sound table yet - import will create one and start it automatically after \"sub start:\".";

    const actions = document.createElement("div");
    actions.className = "graphics-editor-json-modal__actions";
    const previewButton = document.createElement("button");
    previewButton.type = "button";
    previewButton.textContent = "▶ Preview";
    previewButton.disabled = true;
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";
    const insertButton = document.createElement("button");
    insertButton.type = "button";
    insertButton.textContent = "Insert";
    insertButton.disabled = true;
    actions.append(previewButton, cancelButton, insertButton);

    let scanned = [];
    function rebuildSelect(select, wantChannel) {
      const current = select.value;
      select.innerHTML = "";
      select.appendChild(new Option("(none)", ""));
      for (const item of scanned.filter((candidate) => candidate.channel === wantChannel)) {
        select.appendChild(new Option(item.label, item.label));
      }
      const preferred = scanned.find((item) => item.channel === wantChannel && item.label === current) || scanned.find((item) => item.channel === wantChannel);
      select.value = preferred ? preferred.label : "";
      select.disabled = scanned.length === 0;
    }
    function pickedChannels() {
      const channels = [];
      if (ch1Select.value) channels.push({ number: 1, label: ch1Select.value });
      if (ch2Select.value) channels.push({ number: 2, label: ch2Select.value });
      return channels;
    }
    function updatePreview() {
      errorMessage.hidden = true;
      const channels = pickedChannels();
      insertButton.disabled = true;
      previewButton.disabled = true;
      if (!channels.length) { previewInfo.textContent = ""; return; }
      try {
        const decoded = channels.map((channel) => ({ ...channel, decoded: decodeTinySoundSource(textarea.value, channel.label, { region: regionSelect.value }) }));
        const durationFrames = Math.max(...decoded.map((item) => item.decoded.totalFrames));
        const seconds = (durationFrames / (regionSelect.value === "PAL" ? 50 : 60)).toFixed(2);
        previewInfo.textContent = decoded.map((item) => `Channel ${item.number}: ${item.decoded.commands.length} commands, ${item.decoded.totalFrames} frames, ${item.decoded.loop ? "loops" : "no loop marker"}`).join(" · ") + ` · plays ~${seconds}s`;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nameInput.value || "")) { previewInfo.textContent += " · song name must be a plain identifier (letters, digits, _)"; return; }
        insertButton.disabled = false;
        previewButton.disabled = false;
      } catch (error) {
        previewInfo.textContent = `Can't preview yet: ${error.message || error}`;
      }
    }
    function rescan() {
      scanned = scanTinySoundStreams(textarea.value);
      scanStatus.textContent = scanned.length
        ? `Found ${scanned.length} Tiny Sound stream${scanned.length === 1 ? "" : "s"}.`
        : (textarea.value.trim() ? "No Tiny Sound streams found in this text." : "Paste or pick a file to scan for Tiny Sound streams.");
      rebuildSelect(ch1Select, 1);
      rebuildSelect(ch2Select, 2);
      updatePreview();
    }
    textarea.addEventListener("input", rescan);
    ch1Select.addEventListener("change", updatePreview);
    ch2Select.addEventListener("change", updatePreview);
    regionSelect.addEventListener("change", updatePreview);
    nameInput.addEventListener("input", updatePreview);
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      textarea.value = await file.text();
      rescan();
    });

    previewButton.addEventListener("click", async () => {
      try {
        await activeSoundPreview?.stop();
        const channels = pickedChannels();
        const events = channels.flatMap((channel) => decodeTinySoundSource(textarea.value, channel.label, { region: regionSelect.value }).previewEvents);
        const playback = await startColecoSoundPreview(events, { region: regionSelect.value });
        activeSoundPreview = playback;
        await playback.done;
        if (activeSoundPreview === playback) activeSoundPreview = null;
      } catch (error) {
        errorMessage.hidden = false;
        errorMessage.textContent = error.message || String(error);
      }
    });
    insertButton.addEventListener("click", () => {
      if (inserting) return;
      inserting = true;
      insertButton.disabled = true;
      try {
        const channels = pickedChannels();
        if (!channels.length) throw new Error("Pick at least one Tiny Sound channel stream.");
        const decoded = channels.map((channel) => decodeTinySoundSource(textarea.value, channel.label, { region: regionSelect.value }));
        const durationFrames = Math.min(0x7fff, Math.max(...decoded.map((item) => item.totalFrames)));
        const name = nameInput.value.trim();
        const symbolPattern = new RegExp(`(?:^|\\n)\\s*${name}_(?:table|song|ch[12])\\s*:`, "i");
        const symbolExists = symbolPattern.test(els.sourceEditor.value)
          || (getProject().projectFiles || []).some((entry) => symbolPattern.test(projectFileText(entry)));
        if (symbolExists) throw new Error(`Tiny Sound name ${name} is already used. Choose another song name.`);
        const { fileText, built } = prepareTinySoundImport({ fileText: textarea.value, name, channels, durationFrames });
        // ensureProjectFilePathCandidate/normalizeProjectFilePath already return the
        // canonical "@project/..." form - re-wrapping it below would double the prefix.
        const filePath = ensureProjectFilePathCandidate(fileNameInput.value.trim() || `${name.toLowerCase()}-tiny-music.asm`);
        const fileBase64 = bytesToBase64(new TextEncoder().encode(fileText));
        upsertProjectFile({ path: filePath, base64: fileBase64, kind: "asm", source: "imported" });
        let amySource = els.sourceEditor.value;
        const includeLine = `include "${filePath}"`;
        if (!amySource.includes(includeLine)) {
          amySource = `${amySource.replace(/\s*$/, "")}\n\n${includeLine}\n`;
        }
        if (!hasExistingTable) {
          if (hasOrphanTableSetup) {
            amySource = amySource.replace(/^\s*set\s+sound\s+table\s+[A-Za-z_][A-Za-z0-9_]*\s+areas\s+\d+\s*(?:'[^\r\n]*)?\r?\n?/gim, "");
          }
          amySource = insertTinySoundSongPlayback(amySource, built, { installTable: true });
          commitProjectSourceText(amySource);
          setStatus(`Imported "${name}" - sound table installed and playing via "${built.play}".`);
        } else {
          amySource = `${amySource.replace(/\s*$/, "")}\n\n' Imported Tiny Sound is inactive; place these commands where needed:\n' ${built.setup}\n' ${built.play}\n`;
          commitProjectSourceText(amySource);
          setStatus(`Imported "${name}" as an inactive table; setup instructions were added to SOURCE.`);
        }
        const newEntry = { path: filePath, base64: fileBase64 };
        const newAnalysis = soundInspectionForEntry(newEntry);
        backdrop.remove();
        if (newAnalysis) openProjectSoundInspector(newEntry, newAnalysis, { openSequencerFor: name });
        onImported?.({ filePath, name, built });
      } catch (error) {
        inserting = false;
        updatePreview();
        errorMessage.hidden = false;
        errorMessage.textContent = error.message || String(error);
      }
    });
    const closeImportDialog = () => { activeSoundPreview?.stop(); backdrop.remove(); };
    closeButton.addEventListener("click", closeImportDialog);
    cancelButton.addEventListener("click", closeImportDialog);
    backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeImportDialog(); });

    dialog.append(header, note, pasteLabel, fileRow, scanStatus, pickers, regionLabel, nameLabel, fileNameLabel, previewInfo, tableStatus, errorMessage, actions);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    if (initialText) {
      textarea.value = initialText;
      rescan();
    }
    textarea.focus();
  }

  function openProjectSoundInspector(entry, analysis, { openSequencerFor = "" } = {}) {
    let activeSoundPreview = null;
    let soundPreviewStop = Promise.resolve();
    const stopActiveSoundPreview = () => {
      const playback = activeSoundPreview;
      activeSoundPreview = null;
      if (playback) soundPreviewStop = soundPreviewStop.then(() => playback.stop());
      return soundPreviewStop;
    };
    const overlay = document.createElement("div");
    overlay.className = "graphics-editor-modal-backdrop";
    const panel = document.createElement("section");
    panel.className = "graphics-editor-modal graphics-editor-json-modal sound-table-inspector-modal";
    const header = document.createElement("div");
    header.className = "graphics-editor-modal__header";
    const title = document.createElement("h3");
    title.textContent = `Sound & Music · ${entry.path}`;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "graphics-editor-modal__close";
    close.textContent = "✕";
    close.title = "Close";
    close.setAttribute("aria-label", "Close sound-table inspector");
    header.append(title, close);
    const note = document.createElement("p");
    note.className = "graphics-editor-modal__note";
    note.textContent = "Select a sound to listen or edit. Looping music keeps playing: use mute all for every voice, or stop sound N for one table entry.";
    const viewTabs = document.createElement("div");
    viewTabs.className = "sound-workspace-tabs";
    const technicalToggle = document.createElement("button");
    technicalToggle.type = "button";
    technicalToggle.textContent = "Technical";
    const addTableButton = document.createElement("button");
    addTableButton.type = "button";
    addTableButton.textContent = "Tables";
    addTableButton.classList.add("is-active");
    addTableButton.title = "View the current sound tables";
    const addSoundButton = document.createElement("button");
    addSoundButton.type = "button";
    addSoundButton.textContent = "+ BIOS sound";
    const addMusicButton = document.createElement("button");
    addMusicButton.type = "button";
    addMusicButton.textContent = "+ BIOS music";
    const newTinyButton = document.createElement("button");
    newTinyButton.type = "button";
    const inspectingTinyTable = analysis.tables.some((table) => table.entries.some((sound) => sound.stream?.format === "tiny"));
    newTinyButton.textContent = "+ Tiny music";
    newTinyButton.title = "Create a separate Tiny Sound music table";
    newTinyButton.addEventListener("click", () => openTinySoundImportDialog({ initialText: buildTinySoundStarterSource(), initialName: "MySong", creating: true }));
    const os7ScoreButton = document.createElement("button");
    os7ScoreButton.type = "button";
    os7ScoreButton.textContent = "OS7 score tool";
    os7ScoreButton.title = "Download the four-voice text-score composer and a validated example";
    os7ScoreButton.addEventListener("click", () => {
      const backdrop = document.createElement("div");
      backdrop.className = "graphics-editor-modal-backdrop";
      const dialog = document.createElement("section");
      dialog.className = "graphics-editor-modal graphics-editor-json-modal sound-add-modal";
      const dialogHeader = document.createElement("div");
      dialogHeader.className = "graphics-editor-modal__header";
      const dialogTitle = document.createElement("h3");
      dialogTitle.textContent = "OS7 four-voice score tool";
      const dialogClose = document.createElement("button");
      dialogClose.type = "button";
      dialogClose.className = "graphics-editor-modal__close";
      dialogClose.textContent = "✕";
      dialogClose.setAttribute("aria-label", "Close OS7 score tool information");
      dialogHeader.append(dialogTitle, dialogClose);
      const description = document.createElement("p");
      description.className = "graphics-editor-modal__note";
      description.textContent = "Compose three tone voices plus drums, or two tones plus tone-3-driven noise bass. The tool emits an Amy sound table, reports ROM bytes and duration, and can render WAV/JSON previews. Generated music starts in the lowest OS7 areas so later effects retain priority.";
      const command = document.createElement("pre");
      command.textContent = "python os7music.py threetone-march.txt -o music.alexis --wav music.wav";
      const caution = document.createElement("p");
      caution.className = "graphics-editor-modal__note";
      caution.textContent = "This is an advanced external composer. Review the generated table in Sound & Music, then validate the final ROM with the real OS7 BIOS. Importing it never replaces an existing game or soundtrack automatically.";
      const actions = document.createElement("div");
      actions.className = "graphics-editor-json-modal__actions";
      const toolLink = document.createElement("a");
      toolLink.href = "../tools/audio/os7music.py";
      toolLink.download = "os7music.py";
      toolLink.textContent = "Download composer";
      toolLink.className = "button--primary";
      const exampleLink = document.createElement("a");
      exampleLink.href = "../tools/fixtures/os7-music/threetone-march.txt";
      exampleLink.download = "threetone-march.txt";
      exampleLink.textContent = "Download example";
      const dismiss = () => backdrop.remove();
      dialogClose.addEventListener("click", dismiss);
      backdrop.addEventListener("click", (event) => { if (event.target === backdrop) dismiss(); });
      actions.append(toolLink, exampleLink);
      dialog.append(dialogHeader, description, command, caution, actions);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);
    });
    viewTabs.append(addTableButton, addSoundButton, addMusicButton);
    viewTabs.appendChild(newTinyButton);
    viewTabs.appendChild(os7ScoreButton);
    viewTabs.appendChild(technicalToggle);
    const builder = document.createElement("section");
    builder.className = "graphics-editor-modal__item sound-command-builder";
    builder.hidden = true;
    const builderHeading = document.createElement("strong");
    builderHeading.textContent = "Command composer";
    const builderHeader = document.createElement("div");
    builderHeader.className = "sound-command-builder__header";
    const controls = document.createElement("div");
    controls.className = "sound-command-builder__controls";
    const fields = [
      ["Mode", "select", ["Tone", "Tone period", "Bass", "Noise", "Rest"], "Tone"],
      ["Note", "select", ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"], "A"],
      ["Octave", "number", null, "4"],
      ["Period", "number", null, "254"],
      ["Channel", "number", null, "1"],
      ["Volume", "number", null, "15"],
      ["Frames", "number", null, "12"],
      ["Tail frames", "number", null, "8"],
      ["Noise", "select", COLECO_NOISE_MODES.map((name, index) => `${index}: ${name}`), `4: ${COLECO_NOISE_MODES[4]}`],
      ["Region", "select", ["NTSC", "PAL"], "NTSC"],
      ["Envelope", "select", ["Steady", "Fade out", "Echo tail", "Custom sweep"], "Steady"],
      ["Pitch sweep", "select", ["Off", "On"], "Off"],
      ["Pitch step", "number", null, "0"],
      ["Pitch every", "number", null, "1"],
      ["Pitch first", "number", null, "1"],
      ["Volume step", "number", null, "1"],
      ["Volume count", "number", null, "1"],
      ["Volume every", "number", null, "1"],
      ["Volume first", "number", null, "1"]
    ];
    const inputs = {};
    const fieldLabels = {};
    for (const [labelText, kind, choices, initial] of fields) {
      const label = document.createElement("label");
      label.textContent = labelText;
      label.dataset.soundField = labelText.toLowerCase();
      const input = document.createElement(kind === "select" ? "select" : "input");
      if (kind !== "select") input.type = kind;
      if (labelText === "Octave") { input.min = "0"; input.max = "8"; }
      if (labelText === "Channel") { input.min = "1"; input.max = "3"; }
      if (labelText === "Period") { input.min = "1"; input.max = "1023"; }
      if (labelText === "Mode") input.style.width = "126px";
      if (labelText === "Volume") { input.min = "0"; input.max = "15"; }
      if (labelText === "Frames") { input.min = "1"; input.max = "256"; }
      if (labelText === "Pitch step") { input.min = "-128"; input.max = "127"; }
      if (["Pitch every", "Pitch first", "Volume step", "Volume count", "Volume every", "Volume first"].includes(labelText)) {
        input.min = labelText === "Volume step" ? "0" : "1";
        input.max = labelText === "Volume step" ? "15" : "16";
      }
      if (choices) {
        for (const choice of choices) {
          const option = document.createElement("option");
          option.value = choice;
          option.textContent = choice;
          input.appendChild(option);
        }
      }
      input.value = initial;
      inputs[labelText.toLowerCase()] = input;
      fieldLabels[labelText.toLowerCase()] = label;
      label.appendChild(input);
      controls.appendChild(label);
    }
    const playPreview = document.createElement("button");
    playPreview.type = "button";
    playPreview.textContent = "▶ Listen";
    playPreview.title = "Preview through SN76489-compatible synthesis";
    const midiButton = document.createElement("button");
    midiButton.type = "button";
    midiButton.textContent = "MIDI";
    midiButton.title = "Connect a Web MIDI keyboard";
    const builderActions = document.createElement("div");
    builderActions.className = "sound-command-builder__actions";
    const applyComposer = document.createElement("button");
    applyComposer.type = "button";
    applyComposer.textContent = "Apply changes";
    applyComposer.title = "Apply these fields to the selected sound command";
    applyComposer.hidden = true;
    applyComposer.disabled = true;
    let applyComposerChange = null;
    let selectedComposerIsTerminal = false;
    applyComposer.addEventListener("click", () => applyComposerChange?.());
    builderActions.append(midiButton, playPreview, applyComposer);
    builderHeader.append(builderHeading, builderActions);
    const midiStatus = document.createElement("span");
    midiStatus.className = "sound-command-builder__midi-status";
    midiStatus.textContent = "MIDI keyboard not connected.";
    const preview = document.createElement("pre");
    const previewDescription = document.createElement("span");
    let currentPreview = null;
    let midiConnection = null;
    let activeMidiRecorder = null;
    const midiNoteStarts = new Map();
    let lastMidiNote = null;
    function updateVisibleToneFields() {
      const mode = inputs.mode.value;
      const pitched = mode === "Tone" || mode === "Bass";
      fieldLabels.note.hidden = !pitched;
      fieldLabels.octave.hidden = !pitched;
      fieldLabels.period.hidden = mode !== "Tone period";
      fieldLabels.channel.hidden = mode !== "Tone" && mode !== "Tone period" && mode !== "Rest";
      fieldLabels.volume.hidden = mode === "Rest";
      fieldLabels.noise.hidden = mode !== "Noise";
      fieldLabels.envelope.hidden = mode === "Rest";
      fieldLabels["tail frames"].hidden = mode === "Rest" || inputs.envelope.value !== "Echo tail";
      const sweepCapable = mode === "Tone" || mode === "Tone period" || mode === "Noise";
      const pitchSweep = sweepCapable && inputs["pitch sweep"].value === "On";
      fieldLabels["pitch sweep"].hidden = !sweepCapable;
      fieldLabels["pitch step"].hidden = !pitchSweep;
      fieldLabels["pitch every"].hidden = !pitchSweep;
      fieldLabels["pitch first"].hidden = !pitchSweep;
      const volumeSweep = sweepCapable && inputs.envelope.value === "Custom sweep";
      fieldLabels["volume step"].hidden = !volumeSweep;
      fieldLabels["volume count"].hidden = !volumeSweep;
      fieldLabels["volume every"].hidden = !volumeSweep;
      fieldLabels["volume first"].hidden = !volumeSweep;
      fieldLabels.frames.firstChild.nodeValue = inputs.envelope.value === "Echo tail"
        ? "Main frames"
        : pitchSweep ? "Sweep count" : "Frames";
    }
    function updateTonePreview() {
      try {
        updateVisibleToneFields();
        const options = {
          note: inputs.note.value,
          octave: Number(inputs.octave.value),
          channel: Number(inputs.channel.value),
          period: inputs.mode.value === "Tone period" ? Number(inputs.period.value) : null,
          volume: Number(inputs.volume.value),
          length: Number(inputs.frames.value),
          noise: Number.parseInt(inputs.noise.value, 10),
          region: inputs.region.value,
          fade: inputs.envelope.value === "Fade out"
        };
        const frequencySweep = inputs["pitch sweep"].value === "On" ? {
          step: Number(inputs["pitch step"].value),
          stepLength: Number(inputs["pitch every"].value),
          firstLength: Number(inputs["pitch first"].value)
        } : null;
        const volumeSweep = inputs.envelope.value === "Custom sweep" ? {
          step: Number(inputs["volume step"].value),
          count: Number(inputs["volume count"].value),
          stepLength: Number(inputs["volume every"].value),
          firstLength: Number(inputs["volume first"].value)
        } : null;
        const result = inputs.mode.value === "Rest"
          ? (() => {
              const channel = Number(inputs.channel.value);
              const length = Number(inputs.frames.value);
              if (!Number.isInteger(channel) || channel < 0 || channel > 3) throw new Error("Rest channel must be 0..3.");
              if (!Number.isInteger(length) || (length > 31 && length !== 256) || length < 1) {
                throw new Error("A BIOS rest must last 1..31 or 256 frames.");
              }
              const event = { type: "rest", channel, length, bytes: [(channel << 6) | 0x20 | (length === 256 ? 0 : length)] };
              return { asm: `$${event.bytes[0].toString(16).toUpperCase().padStart(2, "0")}`, description: describeColecoSoundEvent(event), event };
            })()
          : (inputs.mode.value === "Tone" || inputs.mode.value === "Tone period" || inputs.mode.value === "Noise") && (frequencySweep || volumeSweep)
            ? buildColecoSoundCommand({ ...options, mode: inputs.mode.value, frequencySweep, volumeSweep })
          : inputs.mode.value === "Tone period"
            ? buildColecoSoundCommand({ ...options, mode: inputs.mode.value })
          : inputs.envelope.value === "Echo tail" && inputs.mode.value === "Tone"
          ? buildColecoEchoTone({ ...options, mainFrames: options.length, tailFrames: Number(inputs["tail frames"].value) })
          : inputs.envelope.value === "Echo tail"
            ? (() => { throw new Error("Echo tail currently applies to Tone mode."); })()
          : inputs.mode.value === "Bass"
          ? buildColecoBassNote(options)
          : inputs.mode.value === "Noise"
            ? buildColecoNoise(options)
            : buildColecoToneNote(options);
        preview.textContent = result.asm;
        previewDescription.textContent = result.description;
        currentPreview = result.events || [result.event];
        playPreview.disabled = false;
      } catch (error) {
        preview.textContent = "Invalid command";
        previewDescription.textContent = error.message;
        currentPreview = null;
        playPreview.disabled = true;
      }
    }
    playPreview.addEventListener("click", async () => {
      if (!currentPreview) return;
      playPreview.disabled = true;
      playPreview.textContent = "Playing...";
      try {
        await previewColecoSoundEvents(currentPreview, { region: inputs.region.value });
      } catch (error) {
        previewDescription.textContent = error.message;
      } finally {
        playPreview.disabled = false;
        playPreview.textContent = "▶ Listen";
      }
    });
    midiButton.addEventListener("click", async () => {
      if (midiConnection) {
        midiConnection.disconnect();
        midiConnection = null;
        midiButton.textContent = "MIDI";
        midiStatus.textContent = "MIDI keyboard not connected.";
        return;
      }
      midiButton.disabled = true;
      midiStatus.textContent = "Waiting for MIDI permission...";
      try {
        midiConnection = await connectColecoMidiInput((message) => {
          if (message.octave < 0 || message.octave > 8) return;
          if (message.on) {
            inputs.mode.value = "Tone";
            inputs.note.value = message.note;
            inputs.octave.value = String(message.octave);
            inputs.volume.value = String(message.volume);
            midiNoteStarts.set(message.noteNumber, performance.now());
            lastMidiNote = message.noteNumber;
            updateTonePreview();
            midiStatus.textContent = `MIDI: holding ${message.note}${message.octave}...`;
            return;
          }
          const startedAt = midiNoteStarts.get(message.noteNumber);
          midiNoteStarts.delete(message.noteNumber);
          if (startedAt == null || lastMidiNote !== message.noteNumber) return;
          const maximum = inputs.envelope.value === "Echo tail" ? 16 : 256;
          const frames = midiHoldFrames(performance.now() - startedAt, inputs.region.value, maximum);
          inputs.frames.value = String(frames);
          updateTonePreview();
          midiStatus.textContent = `MIDI: ${message.note}${message.octave} captured as ${frames} frame${frames === 1 ? "" : "s"}.`;
          if (activeMidiRecorder && currentPreview) activeMidiRecorder(currentPreview);
          if (!playPreview.disabled) playPreview.click();
        });
        midiButton.textContent = "MIDI On";
        midiStatus.textContent = midiConnection.names.length
          ? `MIDI: ${midiConnection.names.join(", ")}`
          : "MIDI enabled; connect or switch on a keyboard.";
      } catch (error) {
        midiStatus.textContent = error.message;
      } finally {
        midiButton.disabled = false;
      }
    });
    controls.addEventListener("input", () => {
      updateTonePreview();
      applyComposer.disabled = selectedComposerIsTerminal || !applyComposerChange || !currentPreview?.length;
    });
    updateTonePreview();
    builder.append(builderHeader, midiStatus, controls, preview, previewDescription);
    function saveSoundSource(source) {
      if (entry.path === "Amy source") {
        commitProjectSourceText(source);
        setStatus("Saved sound sequence to Amy source.");
        return;
      }
      upsertProjectFile({
        ...entry,
        text: undefined,
        base64: bytesToBase64(new TextEncoder().encode(source))
      });
      setStatus(`Saved sound sequence to ${entry.path}.`);
    }
    function openAddSoundDialog(initialRole = "sfx") {
      const backdrop = document.createElement("div");
      backdrop.className = "graphics-editor-modal-backdrop";
      const dialog = document.createElement("section");
      dialog.className = "graphics-editor-modal graphics-editor-json-modal sound-add-modal";
      const dialogHeader = document.createElement("div");
      dialogHeader.className = "graphics-editor-modal__header";
      const dialogTitle = document.createElement("h3");
      dialogTitle.textContent = "Add Sound";
      const dialogClose = document.createElement("button");
      dialogClose.type = "button";
      dialogClose.className = "graphics-editor-modal__close";
      dialogClose.textContent = "✕";
      dialogHeader.append(dialogTitle, dialogClose);
      const fields = document.createElement("div");
      fields.className = "sound-add-modal__fields";
      const makeField = (caption, control) => {
        const label = document.createElement("label");
        label.textContent = caption;
        label.appendChild(control);
        fields.appendChild(label);
        return control;
      };
      const table = makeField("Table", document.createElement("select"));
      for (const item of analysis.tables) {
        const option = document.createElement("option");
        option.value = item.name;
        option.textContent = item.name;
        table.appendChild(option);
      }
      const name = makeField("Sound name", document.createElement("input"));
      name.value = "NewSound";
      const role = makeField("Role", document.createElement("select"));
      for (const [value, caption] of [["music", "BIOS music voice"], ["sfx", "BIOS sound effect"]]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = caption;
        role.appendChild(option);
      }
      role.value = initialRole;
      const slot = makeField("BIOS slot", document.createElement("select"));
      const installedAreas = (tableName) => Number(analysis.source.match(new RegExp(`set\\s+sound\\s+table\\s+${tableName}\\s+areas\\s+(\\d+)`, "i"))?.[1]) || 8;
      const refreshSlots = () => {
        const previous = Number(slot.value);
        const count = installedAreas(table.value);
        slot.textContent = "";
        for (let index = 1; index <= count; index += 1) {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = `Slot ${index} · $${colecoSoundAreaAddress(index).toString(16).toUpperCase()}`;
          slot.appendChild(option);
        }
        slot.value = String(previous >= 1 && previous <= count ? previous : role.value === "music" ? 1 : count);
      };
      const warning = document.createElement("p");
      warning.className = "graphics-editor-modal__note";
      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.textContent = initialRole === "music" ? "Add music" : "Add sound";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      const actions = document.createElement("div");
      actions.className = "graphics-editor-json-modal__actions";
      actions.append(confirm, cancel);
      const updateWarning = () => {
        const selectedTable = analysis.tables.find((item) => item.name === table.value);
        const occupants = selectedTable?.entries.filter((entry) => entry.area === Number(slot.value)).map((entry) => entry.label) || [];
        warning.textContent = occupants.length
          ? `Shared with ${occupants.join(", ")}. Playing one of these sounds interrupts the others.`
          : "This slot is currently free in the selected table.";
      };
      table.addEventListener("change", () => { refreshSlots(); updateWarning(); });
      role.addEventListener("change", () => { refreshSlots(); updateWarning(); });
      slot.addEventListener("change", updateWarning);
      const dismiss = () => backdrop.remove();
      dialogClose.addEventListener("click", dismiss);
      cancel.addEventListener("click", dismiss);
      confirm.addEventListener("click", () => {
        try {
          const source = addColecoSoundToTableSource(analysis.source, {
            tableName: table.value,
            soundName: name.value.trim(),
            role: role.value,
            slot: Number(slot.value)
          });
          saveSoundSource(source);
          setStatus(`Added ${name.value.trim()} to ${table.value}.`);
          dismiss();
          closeInspector();
          const updatedAnalysis = inspectSoundTableSource(source);
          if (updatedAnalysis.tables.length) openProjectSoundInspector(entry, updatedAnalysis);
        } catch (error) {
          warning.textContent = error.message;
        }
      });
      refreshSlots();
      updateWarning();
      dialog.append(dialogHeader, fields, warning, actions);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);
      name.focus();
      name.select();
    }
    addSoundButton.addEventListener("click", () => openAddSoundDialog("sfx"));
    addMusicButton.addEventListener("click", () => openAddSoundDialog("music"));
    function openTinyPairSequencer(sound, pairedSound) {
      const voices = [sound, pairedSound];
      let totalFrames = Math.max(...voices.map((voice) => voice.stream.tiny.totalFrames));
      const pixelsPerFrame = Math.max(2.5, Math.min(4, 900 / Math.max(totalFrames, 1)));
      let laneHeight = Math.max(180, Math.ceil(totalFrames * pixelsPerFrame));
      const backdrop = document.createElement("div");
      backdrop.className = "graphics-editor-modal-backdrop";
      const sequencer = document.createElement("section");
      sequencer.className = "graphics-editor-modal graphics-editor-json-modal tiny-pair-sequencer-modal";
      const sequencerHeader = document.createElement("div");
      sequencerHeader.className = "graphics-editor-modal__header";
      const sequencerTitle = document.createElement("h3");
      sequencerTitle.textContent = `Music sequencer · ${sound.label.replace(/_ch1$/i, "")}`;
      const sequencerClose = document.createElement("button");
      sequencerClose.type = "button";
      sequencerClose.className = "graphics-editor-modal__close";
      sequencerClose.textContent = "✕";
      sequencerClose.setAttribute("aria-label", "Close music sequencer");
      sequencerHeader.append(sequencerTitle, sequencerClose);
      const summary = document.createElement("p");
      summary.className = "graphics-editor-modal__note";
      summary.textContent = `2 channels · ${totalFrames} frames · ${(totalFrames / (inputs.region.value === "PAL" ? 50 : 60)).toFixed(2)} s ${inputs.region.value} · independent tempo · notes and envelopes are editable`;
      const renderBar = document.createElement("div");
      renderBar.className = "tiny-pair-sequencer__render-bar";
      const regionLabel = document.createElement("label");
      regionLabel.textContent = "Playback";
      const regionSelect = document.createElement("select");
      regionSelect.append(new Option("NTSC · 60 Hz", "NTSC"), new Option("PAL · 50 Hz", "PAL"));
      regionSelect.value = inputs.region.value;
      regionLabel.appendChild(regionSelect);
      const regionHint = document.createElement("span");
      regionHint.textContent = "Tempo is measured in video frames.";
      renderBar.append(regionLabel, regionHint);
      const nibbleValue = (value) => value === 16 ? 0 : value & 0x0f;
      const addNumber = (labelText, value, min, max) => {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "number";
        input.min = String(min);
        input.max = String(max);
        input.value = String(value);
        label.appendChild(input);
        return { label, input };
      };
      const statusLine = document.createElement("p");
      statusLine.className = "tiny-pair-sequencer__status";
      statusLine.textContent = "Click a note or a channel heading to edit it inline.";
      // One shared floating popover, positioned beside whatever block/heading was clicked,
      // reused for both note-pitch edits and channel-instrument-envelope edits (per Amy's
      // request to consolidate the two separate above-timeline panels this replaces).
      const popover = document.createElement("div");
      popover.className = "tiny-pair-sequencer__popover hidden";
      popover.hidden = true;
      const popoverTitle = document.createElement("strong");
      const popoverBody = document.createElement("div");
      popoverBody.className = "tiny-pair-sequencer__popover-body";
      const popoverActions = document.createElement("div");
      popoverActions.className = "tiny-pair-sequencer__popover-actions";
      const popoverPreview = document.createElement("button");
      popoverPreview.type = "button";
      popoverPreview.textContent = "▶ Preview";
      const popoverAdd = document.createElement("button");
      popoverAdd.type = "button";
      popoverAdd.textContent = "Add after";
      const popoverDelete = document.createElement("button");
      popoverDelete.type = "button";
      popoverDelete.textContent = "Delete";
      const popoverCancel = document.createElement("button");
      popoverCancel.type = "button";
      popoverCancel.textContent = "Cancel";
      const popoverApply = document.createElement("button");
      popoverApply.type = "button";
      popoverApply.textContent = "Apply";
      popoverActions.append(popoverPreview, popoverAdd, popoverDelete, popoverCancel, popoverApply);
      popover.append(popoverTitle, popoverBody, popoverActions);
      let activeEditor = null;
      let selectedRange = null;
      const positionPopoverNear = (targetEl) => {
        const containerRect = sequencer.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        const top = targetRect.top - containerRect.top;
        const maxTop = Math.max(8, containerRect.height - popover.offsetHeight - 8);
        popover.style.top = `${Math.max(8, Math.min(top, maxTop))}px`;
        const left = targetRect.left - containerRect.left + targetRect.width + 10;
        const maxLeft = Math.max(8, containerRect.width - popover.offsetWidth - 8);
        popover.style.left = `${Math.max(8, Math.min(left, maxLeft))}px`;
      };
      const closePopover = (restore) => {
        if (!activeEditor) return;
        if (restore && activeEditor.type === "note") {
          activeEditor.block.textContent = activeEditor.originalText;
          activeEditor.block.title = activeEditor.originalTitle;
        }
        activeEditor.block?.classList.remove("is-selected");
        activeEditor.heading?.classList.remove("is-selected");
        popover.hidden = true;
        popover.classList.add("hidden");
        activeEditor = null;
      };
      const openTempoEditor = (voice, button) => {
        closePopover(true);
        button.classList.add("is-selected");
        activeEditor = { type: "tempo", voice, block: button };
        popoverTitle.textContent = `Channel ${voice.stream.tiny.channel} tempo`;
        popoverBody.innerHTML = "";
        const tempo = addNumber("Frames per step", voice.stream.tiny.tempo, 1, 256);
        const rate = document.createElement("small");
        rate.textContent = `${(inputs.region.value === "PAL" ? 50 : 60) / voice.stream.tiny.tempo} steps/second`;
        tempo.input.addEventListener("input", () => {
          const value = Math.max(1, Math.min(256, Number(tempo.input.value) || 1));
          rate.textContent = `${((inputs.region.value === "PAL" ? 50 : 60) / value).toFixed(2)} steps/second`;
        });
        popoverBody.append(tempo.label, rate);
        activeEditor.fields = { tempo };
        popoverPreview.hidden = true;
        popoverAdd.hidden = true;
        popoverDelete.hidden = true;
        popover.hidden = false;
        popover.classList.remove("hidden");
        positionPopoverNear(button);
        tempo.input.focus();
      };
      const selectTimedBlock = (voice, command, block) => {
        closePopover(true);
        for (const view of laneViews) for (const item of view.blocks) item.block.classList.remove("is-selected");
        block.classList.add("is-selected");
        selectedRange = { startFrame: command.startFrame, endFrame: command.startFrame + command.frames };
        playSelection.disabled = false;
        loopSelection.disabled = false;
        statusLine.textContent = `Selected · channel ${voice.stream.tiny.channel} · frame ${command.startFrame} · ${describeTinySoundCommand(command)}`;
      };
      const openNoteEditor = (voice, command, block) => {
        selectTimedBlock(voice, command, block);
        activeEditor = { type: "note", voice, command, block, originalText: block.textContent, originalTitle: block.title };
        popoverTitle.textContent = `Channel ${voice.stream.tiny.channel} · frame ${command.startFrame} pitch`;
        popoverBody.innerHTML = "";
        const pitchLabel = document.createElement("label");
        pitchLabel.textContent = "Pitch";
        const pitchSelect = document.createElement("select");
        for (const choice of tinyNoteChoices(inputs.region.value)) {
          const option = document.createElement("option");
          option.value = String(choice.code);
          option.textContent = `${choice.name} · $${choice.code.toString(16).toUpperCase().padStart(2, "0")}`;
          pitchSelect.appendChild(option);
        }
        pitchSelect.value = String(tinyPlainNoteCode(command.code));
        pitchSelect.addEventListener("input", () => {
          const choice = tinyNoteChoices(inputs.region.value).find((item) => item.code === Number(pitchSelect.value));
          if (choice) block.textContent = choice.name;
        });
        pitchLabel.appendChild(pitchSelect);
        const vibratoLabel = document.createElement("label");
        vibratoLabel.className = "tiny-pair-sequencer__check";
        const vibrato = document.createElement("input");
        vibrato.type = "checkbox";
        vibrato.checked = Boolean(command.vibrato);
        vibratoLabel.append(vibrato, document.createTextNode("Vibrato"));
        const arpeggioToggleLabel = document.createElement("label");
        arpeggioToggleLabel.className = "tiny-pair-sequencer__check";
        const arpeggioToggle = document.createElement("input");
        arpeggioToggle.type = "checkbox";
        arpeggioToggle.checked = command.arpeggioCode !== null;
        arpeggioToggleLabel.append(arpeggioToggle, document.createTextNode("Arpeggio"));
        const arpeggioLabel = document.createElement("label");
        arpeggioLabel.textContent = "Second note";
        const arpeggioSelect = document.createElement("select");
        for (const choice of tinyNoteChoices(inputs.region.value)) {
          arpeggioSelect.appendChild(new Option(`${choice.name} · $${choice.code.toString(16).toUpperCase().padStart(2, "0")}`, String(choice.code)));
        }
        arpeggioSelect.value = String(command.arpeggioCode === null ? tinyPlainNoteCode(command.code) : tinyPlainNoteCode(command.arpeggioCode));
        arpeggioLabel.appendChild(arpeggioSelect);
        let sustainCount = 0;
        const commandIndex = voice.stream.tiny.commands.indexOf(command);
        while (voice.stream.tiny.commands[commandIndex + 1 + sustainCount]?.type === "sustain") sustainCount += 1;
        const steps = addNumber("Steps", sustainCount + 1, 1, 64);
        const syncArpeggio = () => { arpeggioSelect.disabled = !arpeggioToggle.checked; };
        arpeggioToggle.addEventListener("change", syncArpeggio);
        syncArpeggio();
        popoverBody.append(pitchLabel, steps.label, arpeggioToggleLabel, arpeggioLabel, vibratoLabel);
        activeEditor.pitchSelect = pitchSelect;
        activeEditor.vibrato = vibrato;
        activeEditor.arpeggioToggle = arpeggioToggle;
        activeEditor.arpeggioSelect = arpeggioSelect;
        activeEditor.steps = steps;
        popoverPreview.hidden = false;
        popoverAdd.hidden = false;
        popoverDelete.hidden = false;
        popover.hidden = false;
        popover.classList.remove("hidden");
        positionPopoverNear(block);
        pitchSelect.focus();
      };
      const openInstrumentEditor = (voice, command, heading) => {
        closePopover(true);
        heading.classList.add("is-selected");
        activeEditor = { type: "instrument", voice, command, heading };
        popoverTitle.textContent = `Channel ${voice.stream.tiny.channel} instrument`;
        popoverBody.innerHTML = "";
        const envelope = tinyInstrumentEnvelope(command.values);
        const bytesLine = document.createElement("code");
        bytesLine.textContent = `$02,${command.values.map((value) => `$${value.toString(16).toUpperCase().padStart(2, "0")}`).join(",")}`;
        const volume = addNumber("Volume", 15 - (command.values[0] >> 4), 0, 15);
        const modeLabel = document.createElement("label");
        modeLabel.textContent = "Envelope";
        const mode = document.createElement("select");
        mode.append(new Option("Decay", "decay"), new Option("Steady", "steady"));
        mode.value = envelope ? "decay" : "steady";
        modeLabel.appendChild(mode);
        const step = addNumber("Step", envelope?.step ?? 1, 0, 15);
        const count = addNumber("Count", envelope?.count ?? 1, 1, 16);
        const first = addNumber("First", envelope?.firstLength ?? 1, 1, 16);
        const every = addNumber("Every", envelope?.stepLength ?? 1, 1, 16);
        const syncMode = () => {
          const disabled = mode.value === "steady";
          for (const control of [step.input, count.input, first.input, every.input]) control.disabled = disabled;
        };
        mode.addEventListener("change", syncMode);
        syncMode();
        popoverBody.append(bytesLine, volume.label, modeLabel, step.label, count.label, first.label, every.label);
        activeEditor.fields = { volume, mode, step, count, first, every };
        popoverPreview.hidden = true;
        popoverAdd.hidden = true;
        popoverDelete.hidden = true;
        popover.hidden = false;
        popover.classList.remove("hidden");
        positionPopoverNear(heading);
        volume.input.focus();
      };
      popoverCancel.addEventListener("click", () => closePopover(true));
      popover.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closePopover(true);
        }
      });
      popoverPreview.addEventListener("click", async () => {
        if (!activeEditor || activeEditor.type !== "note") return;
        try {
          transportGeneration += 1;
          await stopActiveSoundPreview();
          setTransportIdle();
          const plainCode = Number(activeEditor.pitchSelect.value);
          const arpeggio = activeEditor.arpeggioToggle.checked;
          const code = tinyDecoratedNoteCode(plainCode, {
            arpeggio,
            vibrato: activeEditor.vibrato.checked
          });
          let previewSource = replaceTinySoundByte(analysis.source, activeEditor.voice.label, activeEditor.command.offset + 1, code);
          if (arpeggio && activeEditor.command.arpeggioCode === null) previewSource = insertTinySoundByteAfter(previewSource, activeEditor.voice.label, activeEditor.command.offset + 1, Number(activeEditor.arpeggioSelect.value));
          else if (!arpeggio && activeEditor.command.arpeggioCode !== null) previewSource = removeTinySoundByte(previewSource, activeEditor.voice.label, activeEditor.command.offset + 2);
          else if (arpeggio) previewSource = replaceTinySoundByte(previewSource, activeEditor.voice.label, activeEditor.command.offset + 2, Number(activeEditor.arpeggioSelect.value));
          const decoded = decodeTinySoundSource(previewSource, activeEditor.voice.label, { region: inputs.region.value });
          const event = decoded.previewEvents.find((item) => item.startFrame === activeEditor.command.startFrame);
          if (!event) return;
          const playback = await startColecoSoundPreview([{ ...event, startFrame: 0 }], { region: inputs.region.value });
          activeSoundPreview = playback;
          await playback.done;
          if (activeSoundPreview === playback) activeSoundPreview = null;
        } catch (error) {
          setStatus(error.message || String(error));
        }
      });
      popoverAdd.addEventListener("click", () => {
        if (!activeEditor || activeEditor.type !== "note") return;
        try {
          const { voice, command } = activeEditor;
          const byteIndex = command.offset + 1 + (command.arpeggioCode === null ? 0 : 1);
          let source = insertTinySoundByteAfter(analysis.source, voice.label, byteIndex, command.code);
          if (command.arpeggioCode !== null) {
            source = insertTinySoundByteAfter(source, voice.label, byteIndex + 1, command.arpeggioCode);
          }
          saveSoundSource(source);
          analysis.source = source;
          selectedRange = { startFrame: command.startFrame + command.frames, endFrame: command.startFrame + command.frames * 2 };
          closePopover(false);
          rebuildLane(voice);
          statusLine.textContent = `Added · channel ${voice.stream.tiny.channel} · frame ${selectedRange.startFrame}`;
        } catch (error) {
          setStatus(error.message || String(error));
        }
      });
      popoverDelete.addEventListener("click", () => {
        if (!activeEditor || activeEditor.type !== "note") return;
        try {
          const { voice, command } = activeEditor;
          let source = analysis.source;
          if (command.arpeggioCode !== null) source = removeTinySoundByte(source, voice.label, command.offset + 2);
          source = removeTinySoundByte(source, voice.label, command.offset + 1);
          saveSoundSource(source);
          analysis.source = source;
          selectedRange = null;
          playSelection.disabled = true;
          loopSelection.disabled = true;
          closePopover(false);
          rebuildLane(voice);
          statusLine.textContent = `Deleted · channel ${voice.stream.tiny.channel} · frame ${command.startFrame}`;
        } catch (error) {
          setStatus(error.message || String(error));
        }
      });
      popoverApply.addEventListener("click", () => {
        if (!activeEditor) return;
        try {
          if (activeEditor.type === "note") {
            const choice = tinyNoteChoices(inputs.region.value).find((item) => item.code === Number(activeEditor.pitchSelect.value));
            if (!choice) return;
            const byteIndex = activeEditor.command.offset + 1;
            const arpeggio = activeEditor.arpeggioToggle.checked;
            const code = tinyDecoratedNoteCode(choice.code, {
              arpeggio,
              vibrato: activeEditor.vibrato.checked
            });
            let source = replaceTinySoundByte(analysis.source, activeEditor.voice.label, byteIndex, code);
            if (arpeggio && activeEditor.command.arpeggioCode === null) source = insertTinySoundByteAfter(source, activeEditor.voice.label, byteIndex, Number(activeEditor.arpeggioSelect.value));
            else if (!arpeggio && activeEditor.command.arpeggioCode !== null) source = removeTinySoundByte(source, activeEditor.voice.label, byteIndex + 1);
            else if (arpeggio) source = replaceTinySoundByte(source, activeEditor.voice.label, byteIndex + 1, Number(activeEditor.arpeggioSelect.value));
            source = resizeTinySoundNoteSteps(source, activeEditor.voice.label, activeEditor.command.offset, Number(activeEditor.steps.input.value));
            saveSoundSource(source);
            analysis.source = source;
            rebuildLane(activeEditor.voice);
            statusLine.textContent = `Saved · channel ${activeEditor.voice.stream.tiny.channel} · frame ${activeEditor.command.startFrame} · ${choice.name}`;
          } else if (activeEditor.type === "instrument") {
            const { volume, mode, step, count, first, every } = activeEditor.fields;
            const values = [
              ((15 - Number(volume.input.value)) & 0x0f) << 4,
              mode.value === "steady" ? 0 : ((Number(step.input.value) & 0x0f) << 4) | nibbleValue(Number(count.input.value)),
              (nibbleValue(Number(every.input.value)) << 4) | nibbleValue(Number(first.input.value))
            ];
            let source = analysis.source;
            for (let index = 0; index < values.length; index += 1) {
              source = replaceTinySoundByte(source, activeEditor.voice.label, activeEditor.command.offset + 2 + index, values[index]);
            }
            saveSoundSource(source);
            analysis.source = source;
            rebuildLane(activeEditor.voice);
            statusLine.textContent = `Saved · channel ${activeEditor.voice.stream.tiny.channel} instrument`;
          } else if (activeEditor.type === "tempo") {
            const value = Math.max(1, Math.min(256, Number(activeEditor.fields.tempo.input.value) || 1));
            const source = replaceTinySoundByte(analysis.source, activeEditor.voice.label, 0, value === 256 ? 0 : value);
            saveSoundSource(source);
            analysis.source = source;
            rebuildLane(activeEditor.voice);
            statusLine.textContent = `Saved · channel ${activeEditor.voice.stream.tiny.channel} · tempo ${value} frames`;
          }
          closePopover(false);
        } catch (error) {
          setStatus(error.message || String(error));
        }
      });
      const lanes = document.createElement("div");
      lanes.className = "tiny-pair-sequencer__lanes";
      const laneViews = [];
      const buildLane = (voice) => {
        const column = document.createElement("section");
        column.className = "tiny-pair-sequencer__column";
        const channelBar = document.createElement("div");
        channelBar.className = "tiny-pair-sequencer__channel-bar";
        const heading = document.createElement("strong");
        heading.textContent = `Channel ${voice.stream.tiny.channel}`;
        const tempoButton = document.createElement("button");
        tempoButton.type = "button";
        tempoButton.className = "tiny-pair-sequencer__tempo";
        tempoButton.textContent = `Tempo ${voice.stream.tiny.tempo}`;
        tempoButton.title = "Frames per Tiny Sound step";
        tempoButton.addEventListener("click", () => openTempoEditor(voice, tempoButton));
        const instrument = voice.stream.tiny.commands.find((command) => command.type === "instrument");
        if (instrument) {
          heading.title = describeTinySoundCommand(instrument);
          heading.classList.add("is-editable");
          heading.tabIndex = 0;
          heading.setAttribute("role", "button");
          const openThisInstrument = () => openInstrumentEditor(voice, instrument, heading);
          heading.addEventListener("click", openThisInstrument);
          heading.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              openThisInstrument();
            }
          });
        }
        channelBar.append(heading, tempoButton);
        const lane = document.createElement("div");
        lane.className = "tiny-pair-sequencer__lane";
        lane.style.height = `${laneHeight}px`;
        const blocks = [];
        for (const command of voice.stream.tiny.commands) {
          if (!command.frames && command.type !== "instrument") continue;
          const block = document.createElement("div");
          block.className = `tiny-pair-sequencer__block is-${command.type}`;
          block.style.top = `${Math.round(command.startFrame * pixelsPerFrame)}px`;
          block.style.height = `${command.type === "instrument" ? 18 : Math.max(18, Math.round(command.frames * pixelsPerFrame))}px`;
          block.textContent = command.type === "instrument" ? "ENV"
            : command.type === "note" || command.type === "special-note"
            ? command.name
            : command.type === "silence" ? "Rest" : command.type === "sustain" ? "Hold" : "Drum";
          block.title = `F${command.startFrame} · ${describeTinySoundCommand(command)}`;
          if (command.type === "note") {
            const effects = [command.arpeggioCode !== null ? "ARP" : "", command.vibrato ? "VIB" : ""].filter(Boolean).join(" + ");
            if (effects) block.dataset.effects = effects;
          }
          if (selectedRange
            && command.startFrame === selectedRange.startFrame
            && command.startFrame + command.frames === selectedRange.endFrame) {
            block.classList.add("is-selected");
          }
          if (command.type === "note") {
            block.classList.add("is-editable");
            block.tabIndex = 0;
            block.setAttribute("role", "button");
            const openThisNote = () => openNoteEditor(voice, command, block);
            block.addEventListener("click", openThisNote);
            block.addEventListener("keydown", (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openThisNote();
              }
            });
          } else if (command.type === "instrument") {
            block.classList.add("is-editable", "is-marker");
            block.tabIndex = 0;
            block.setAttribute("role", "button");
            const openThisInstrument = () => openInstrumentEditor(voice, command, block);
            block.addEventListener("click", openThisInstrument);
            block.addEventListener("keydown", (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openThisInstrument();
              }
            });
          } else if (command.frames > 0) {
            block.classList.add("is-selectable");
            block.tabIndex = 0;
            block.setAttribute("role", "button");
            const selectThisBlock = () => selectTimedBlock(voice, command, block);
            block.addEventListener("click", selectThisBlock);
            block.addEventListener("keydown", (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                selectThisBlock();
              }
            });
          }
          blocks.push({ command, block });
          lane.appendChild(block);
        }
        const playhead = document.createElement("div");
        playhead.className = "tiny-pair-sequencer__playhead";
        playhead.hidden = true;
        lane.appendChild(playhead);
        const loop = document.createElement("div");
        loop.className = "tiny-pair-sequencer__loop";
        loop.textContent = voice.stream.tiny.loop ? "↻ LOOP" : "END";
        lane.appendChild(loop);
        column.append(channelBar, lane);
        return { voice, column, lane, blocks, playhead };
      };
      for (const voice of voices) {
        const view = buildLane(voice);
        laneViews.push(view);
        lanes.appendChild(view.column);
      }
      // Re-decodes `voice` from the (already-saved) Amy source and refreshes only that
      // voice's lane in place - rebuilding blocks fresh from the new decode (rather than
      // hand-patching individual command fields) so nothing in the timeline, transport, or
      // popover can reference stale pre-edit command objects.
      function rebuildLane(voice) {
        voice.stream.tiny = decodeTinySoundSource(analysis.source, voice.label, { region: inputs.region.value });
        totalFrames = Math.max(...voices.map((item) => item.stream.tiny.totalFrames));
        laneHeight = Math.max(180, Math.ceil(totalFrames * pixelsPerFrame));
        summary.textContent = `2 channels · ${totalFrames} frames · ${(totalFrames / (inputs.region.value === "PAL" ? 50 : 60)).toFixed(2)} s ${inputs.region.value} · independent tempo · notes and envelopes are editable`;
        for (const item of laneViews) item.lane.style.height = `${laneHeight}px`;
        const view = laneViews.find((item) => item.voice === voice);
        const rebuilt = buildLane(voice);
        view.column.replaceWith(rebuilt.column);
        view.column = rebuilt.column;
        view.lane = rebuilt.lane;
        view.blocks = rebuilt.blocks;
        view.playhead = rebuilt.playhead;
      }
      function rebuildAllLanesForRegion() {
        closePopover(true);
        for (const voice of voices) rebuildLane(voice);
      }
      const transport = document.createElement("div");
      transport.className = "graphics-editor-json-modal__actions";
      const play = document.createElement("button");
      play.type = "button";
      play.textContent = "▶ All";
      play.title = "Play the complete song";
      play.setAttribute("aria-label", "Play complete song");
      const playSelection = document.createElement("button");
      playSelection.type = "button";
      playSelection.textContent = "▶ Here";
      playSelection.title = "Play from the selected note";
      playSelection.setAttribute("aria-label", "Play from selection");
      playSelection.disabled = true;
      const loopSelection = document.createElement("button");
      loopSelection.type = "button";
      loopSelection.textContent = "↻ Loop";
      loopSelection.title = "Repeat the selected note range";
      loopSelection.setAttribute("aria-label", "Loop selection");
      loopSelection.disabled = true;
      const stop = document.createElement("button");
      stop.type = "button";
      stop.textContent = "■ Stop";
      stop.setAttribute("aria-label", "Stop playback");
      stop.disabled = true;
      const pause = document.createElement("button");
      pause.type = "button";
      pause.textContent = "Ⅱ Pause";
      pause.setAttribute("aria-label", "Pause playback");
      pause.disabled = true;
      let animationFrame = 0;
      let transportGeneration = 0;
      regionSelect.addEventListener("change", async () => {
        transportGeneration += 1;
        await stopActiveSoundPreview();
        inputs.region.value = regionSelect.value;
        rebuildAllLanesForRegion();
        setTransportIdle();
        statusLine.textContent = `Playback set to ${regionSelect.value} · ${regionSelect.value === "PAL" ? 50 : 60} frames/second`;
      });
      const clearPlayhead = () => {
        if (animationFrame) cancelAnimationFrame(animationFrame);
        animationFrame = 0;
        for (const view of laneViews) {
          view.playhead.hidden = true;
          for (const item of view.blocks) item.block.classList.remove("is-playing");
        }
      };
      const followPlayback = (playback, frameOffset = 0) => {
        const frame = frameOffset + playback.currentFrame();
        const top = Math.round(frame * pixelsPerFrame);
        for (const view of laneViews) {
          view.playhead.hidden = false;
          view.playhead.style.transform = `translateY(${top}px)`;
          for (const item of view.blocks) {
            const active = frame >= item.command.startFrame && frame < item.command.startFrame + item.command.frames;
            item.block.classList.toggle("is-playing", active);
          }
        }
        const targetScroll = Math.max(0, top - Math.round(lanes.clientHeight * 0.35));
        if (Math.abs(lanes.scrollTop - targetScroll) > 24) lanes.scrollTop = targetScroll;
        if (activeSoundPreview === playback) animationFrame = requestAnimationFrame(() => followPlayback(playback, frameOffset));
      };
      const setTransportIdle = () => {
        clearPlayhead();
        play.disabled = false;
        play.textContent = "▶ All";
        playSelection.disabled = !selectedRange;
        loopSelection.disabled = !selectedRange;
        stop.disabled = true;
        pause.disabled = true;
        pause.textContent = "Ⅱ Pause";
      };
      const startTransport = async ({ startFrame = 0, endFrame = Infinity, loop = false } = {}) => {
        const generation = ++transportGeneration;
        await stopActiveSoundPreview();
        clearPlayhead();
        play.disabled = true;
        playSelection.disabled = true;
        loopSelection.disabled = true;
        stop.disabled = false;
        pause.disabled = false;
        pause.textContent = "Ⅱ Pause";
        do {
          const events = sliceColecoPreviewEvents(voices.flatMap((voice) => voice.stream.tiny.previewEvents), startFrame, endFrame);
          const playback = await startColecoSoundPreview(events, { region: inputs.region.value });
          if (generation !== transportGeneration) { await playback.stop(); break; }
          activeSoundPreview = playback;
          followPlayback(playback, startFrame);
          await playback.done;
          if (activeSoundPreview === playback) activeSoundPreview = null;
          clearPlayhead();
        } while (loop && generation === transportGeneration);
        if (generation === transportGeneration) setTransportIdle();
      };
      play.addEventListener("click", () => startTransport());
      playSelection.addEventListener("click", () => selectedRange && startTransport({ startFrame: selectedRange.startFrame }));
      loopSelection.addEventListener("click", () => selectedRange && startTransport({ ...selectedRange, loop: true }));
      stop.addEventListener("click", async () => {
        transportGeneration += 1;
        await stopActiveSoundPreview();
        setTransportIdle();
      });
      pause.addEventListener("click", async () => {
        const playback = activeSoundPreview;
        if (!playback) return;
        if (playback.isPaused()) {
          await playback.resume();
          pause.textContent = "Ⅱ Pause";
        } else {
          await playback.pause();
          pause.textContent = "▶ Resume";
        }
      });
      transport.append(play, playSelection, loopSelection, pause, stop);
      const closeTinySequencer = async () => {
        transportGeneration += 1;
        clearPlayhead();
        await stopActiveSoundPreview();
        closePopover(true);
        backdrop.remove();
      };
      sequencerClose.addEventListener("click", closeTinySequencer);
      backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeTinySequencer(); });
      sequencer.append(sequencerHeader, renderBar, summary, statusLine, lanes, transport, popover);
      backdrop.appendChild(sequencer);
      document.body.appendChild(backdrop);
    }
    function openSequenceEditor(sound) {
      let segment;
      try {
        segment = decodeColecoSoundSegment(analysis.source, sound.label);
      } catch (error) {
        setStatus(error.message || String(error));
        return;
      }
      let events = [...segment.events];
      builder.hidden = false;
      let selected = events.length ? 0 : -1;
      let draggedCommand = -1;
      const editorBackdrop = document.createElement("div");
      editorBackdrop.className = "graphics-editor-modal-backdrop";
      const editor = document.createElement("section");
      editor.className = "graphics-editor-modal graphics-editor-json-modal sound-sequence-editor-modal";
      const editorHeader = document.createElement("div");
      editorHeader.className = "graphics-editor-modal__header";
      const editorTitle = document.createElement("h3");
      editorTitle.textContent = `Sequence · ${sound.label}`;
      const editorClose = document.createElement("button");
      editorClose.type = "button";
      editorClose.className = "graphics-editor-modal__close";
      editorClose.textContent = "✕";
      editorClose.setAttribute("aria-label", "Close sequence editor");
      editorHeader.append(editorTitle, editorClose);
      const editorNote = document.createElement("p");
      editorNote.className = "graphics-editor-modal__note";
      const ownershipNote = segment.sharedTailLabel
        ? `Editing only ${sound.label}'s prefix. Shared tail ${segment.sharedTailLabel} remains byte-exact.`
        : "Editing this label's complete byte segment.";
      editorNote.textContent = `${ownershipNote} Compose a command, select its destination, then add it.`;
      const eventList = document.createElement("div");
      eventList.className = "graphics-editor-modal__list sound-sequence-editor__events";
      const timelineSummary = document.createElement("div");
      timelineSummary.className = "sound-sequence-editor__summary";
      const editorError = document.createElement("p");
      editorError.className = "graphics-editor-json-modal__error";
      editorError.hidden = true;
      const editorActions = document.createElement("div");
      editorActions.className = "graphics-editor-json-modal__actions";
      const action = (label, title = label) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.title = title;
        editorActions.appendChild(button);
        return button;
      };
      const addButton = action("+ Add", "Insert the command composer result after the selection");
      const duplicateButton = action("Duplicate", "Duplicate the selected sound command");
      const recordButton = action("Record MIDI", "Append each released MIDI note to the sequence");
      const endButton = action("End (stop)", "Stop playback after the final command");
      const repeatButton = action("Repeat (loop)", "Loop to the first command after the final command");
      const upButton = action("↑", "Move selected command up");
      const downButton = action("↓", "Move selected command down");
      const deleteButton = action("−", "Delete selected command");
      const undoButton = action("Undo", "Undo the last sequence edit");
      const redoButton = action("Redo", "Redo the last undone sequence edit");
      const listenButton = action("▶ Play", "Play the complete sound effect");
      const pauseSequenceButton = action("Ⅱ Pause", "Pause or resume the sound effect");
      const stopSequenceButton = action("■ Stop", "Stop the sound effect");
      pauseSequenceButton.disabled = true;
      stopSequenceButton.disabled = true;
      const saveButton = action("Save");
      const cancelButton = action("Cancel");
      const editActions = document.createElement("div");
      editActions.className = "sound-sequence-editor__action-group";
      editActions.append(addButton, duplicateButton, upButton, downButton, deleteButton, undoButton, redoButton);
      const playbackActions = document.createElement("div");
      playbackActions.className = "sound-sequence-editor__action-group is-transport";
      playbackActions.append(listenButton, pauseSequenceButton, stopSequenceButton);
      const fileActions = document.createElement("div");
      fileActions.className = "sound-sequence-editor__action-group";
      fileActions.append(recordButton, endButton, repeatButton, saveButton, cancelButton);
      editorActions.append(editActions, playbackActions, fileActions);
      function showEditorError(error) {
        editorError.textContent = error?.message || String(error);
        editorError.hidden = false;
      }
      const undoStack = [];
      const redoStack = [];
      const cloneEvents = (value) => structuredClone(value);
      function rememberEdit() {
        undoStack.push({ events: cloneEvents(events), selected });
        redoStack.length = 0;
      }
      function restoreEdit(snapshot) {
        events = cloneEvents(snapshot.events);
        selected = snapshot.selected;
        renderEvents();
        loadSelectedCommand();
      }
      function loadSelectedCommand() {
        const event = events[selected];
        applyComposer.disabled = true;
        if (!event || ["end", "repeat", "tiny"].includes(event.type)) return;
        if (event.type === "rest") {
          inputs.mode.value = "Rest";
          inputs.channel.value = String(event.channel);
          inputs.frames.value = String(event.length);
        } else if (event.type === "note" && event.channel === 0) {
          inputs.mode.value = "Noise";
          inputs.noise.value = `${event.noise}: ${COLECO_NOISE_MODES[event.noise]}`;
          inputs.volume.value = String(15 - event.attenuation);
          inputs.frames.value = String(event.length);
        } else if (["note", "frequency-sweep", "volume-sweep", "frequency-volume-sweep"].includes(event.type) && event.channel === 0) {
          inputs.mode.value = "Noise";
          inputs.noise.value = `${event.noise}: ${COLECO_NOISE_MODES[event.noise]}`;
          inputs.volume.value = String(15 - event.attenuation);
          inputs.frames.value = String(event.length);
        } else if (["note", "frequency-sweep", "volume-sweep", "frequency-volume-sweep"].includes(event.type) && event.channel > 0) {
          inputs.mode.value = "Tone period";
          inputs.period.value = String(event.period);
          inputs.channel.value = String(event.channel);
          inputs.volume.value = String(15 - event.attenuation);
          inputs.frames.value = String(event.length);
        } else {
          editorNote.textContent = `${ownershipNote} This command cannot be rewritten by the visual editor.`;
          updateTonePreview();
          return;
        }
        inputs["pitch sweep"].value = event.frequencySweep ? "On" : "Off";
        inputs["pitch step"].value = String(event.frequencySweep?.step ?? 0);
        inputs["pitch every"].value = String(event.frequencySweep?.stepLength ?? 1);
        inputs["pitch first"].value = String(event.frequencySweep?.firstLength ?? 1);
        inputs.envelope.value = event.volumeSweep ? "Custom sweep" : "Steady";
        inputs["volume step"].value = String(event.volumeSweep?.step ?? 1);
        inputs["volume count"].value = String(event.volumeSweep?.count ?? 1);
        inputs["volume every"].value = String(event.volumeSweep?.stepLength ?? 1);
        inputs["volume first"].value = String(event.volumeSweep?.firstLength ?? 1);
        editorNote.textContent = `${ownershipNote} Edit the selected command, preview it, then replace it.`;
        updateTonePreview();
        applyComposer.disabled = !currentPreview?.length;
      }
      function isSelectedTerminal() {
        return ["end", "repeat", "tiny"].includes(events[selected]?.type);
      }
      function renderEvents() {
        eventList.textContent = "";
        let frame = 0;
        const audibleEvents = events.filter((event) => !["end", "repeat", "tiny"].includes(event.type));
        const totalFrames = audibleEvents.reduce((sum, event) => sum + (event.length || 0), 0);
        const framesPerSecond = inputs.region.value === "PAL" ? 50 : 60;
        timelineSummary.textContent = `${audibleEvents.length} command${audibleEvents.length === 1 ? "" : "s"} · ${totalFrames} frames · ${(totalFrames / framesPerSecond).toFixed(2)} s ${inputs.region.value}`;
        events.forEach((event, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "graphics-editor-modal__item";
          button.classList.toggle("is-selected", index === selected);
          const terminal = ["end", "repeat", "tiny"].includes(event.type);
          button.classList.toggle("is-terminal", terminal);
          const position = document.createElement("span");
          position.className = "sound-sequence-editor__position";
          position.textContent = `${String(index + 1).padStart(2, "0")} · ${terminal ? "END" : `F${String(frame).padStart(4, "0")}`}`;
          const description = document.createElement("span");
          description.className = "sound-sequence-editor__description";
          description.textContent = describeColecoSoundEvent(event, { region: inputs.region.value });
          const duration = document.createElement("span");
          duration.className = "sound-sequence-editor__duration";
          duration.style.setProperty("--sound-duration", `${Math.max(terminal ? 1 : event.length || 1, 1)}`);
          button.append(position, description, duration);
          button.addEventListener("click", () => { selected = index; renderEvents(); loadSelectedCommand(); });
          if (!terminal) {
            button.draggable = true;
            button.title = `${button.title ? `${button.title}\n` : ""}Drag to reorder`;
            button.addEventListener("dragstart", (dragEvent) => {
              draggedCommand = index;
              button.classList.add("is-dragging");
              dragEvent.dataTransfer.effectAllowed = "move";
              dragEvent.dataTransfer.setData("text/plain", String(index));
            });
            button.addEventListener("dragend", () => {
              draggedCommand = -1;
              button.classList.remove("is-dragging");
            });
          }
          button.addEventListener("dragover", (dragEvent) => {
            if (draggedCommand < 0) return;
            dragEvent.preventDefault();
            dragEvent.dataTransfer.dropEffect = "move";
          });
          button.addEventListener("drop", (dragEvent) => {
            dragEvent.preventDefault();
            if (draggedCommand < 0 || draggedCommand === index) return;
            const destination = terminal ? Math.max(0, index - 1) : index;
            rememberEdit();
            events = moveColecoSoundEvent(events, draggedCommand, destination);
            selected = destination;
            draggedCommand = -1;
            renderEvents();
            loadSelectedCommand();
          });
          eventList.appendChild(button);
          if (!terminal) frame += event.length || 0;
        });
        if (!events.length) eventList.textContent = "No commands in this segment.";
        const selectedIsTerminal = isSelectedTerminal();
        selectedComposerIsTerminal = selectedIsTerminal;
        const nextIsTerminal = ["end", "repeat", "tiny"].includes(events[selected + 1]?.type);
        upButton.disabled = selected <= 0 || selectedIsTerminal;
        downButton.disabled = selected < 0 || selected >= events.length - 1 || selectedIsTerminal || nextIsTerminal;
        deleteButton.disabled = selected < 0;
        duplicateButton.disabled = selected < 0 || selectedIsTerminal;
        applyComposer.disabled = selected < 0 || selectedIsTerminal || !currentPreview?.length;
        undoButton.disabled = !undoStack.length;
        redoButton.disabled = !redoStack.length;
        listenButton.disabled = !events.length;
      }
      function insertCommands(commands) {
        if (!commands?.length) return;
        rememberEdit();
        const inserted = insertColecoSoundEvents(events, commands, selected);
        events = inserted.events;
        selected = inserted.selected;
        renderEvents();
      }
      addButton.addEventListener("click", () => insertCommands(currentPreview));
      applyComposerChange = () => {
        if (selected < 0 || !currentPreview?.length) return;
        rememberEdit();
        events.splice(selected, 1, ...currentPreview.map((event) => ({ ...event, bytes: [...event.bytes] })));
        selected += currentPreview.length - 1;
        renderEvents();
        loadSelectedCommand();
      };
      applyComposer.hidden = false;
      duplicateButton.addEventListener("click", () => insertCommands([events[selected]]));
      recordButton.addEventListener("click", () => {
        if (!midiConnection) {
          showEditorError(new Error("Connect a MIDI keyboard with MIDI before recording."));
          return;
        }
        if (activeMidiRecorder) {
          activeMidiRecorder = null;
          recordButton.textContent = "Record MIDI";
          return;
        }
        activeMidiRecorder = insertCommands;
        recordButton.textContent = "Stop recording";
        editorError.hidden = true;
      });
      function setTerminal(type) {
        rememberEdit();
        const terminal = events.findIndex((event) => ["end", "repeat", "tiny"].includes(event.type));
        const audible = events.filter((event) => !["end", "repeat", "tiny"].includes(event.type));
        const channel = audible.at(-1)?.channel ?? 1;
        events = [...audible, createColecoSoundTerminal(type, channel)];
        selected = events.length - 1;
        renderEvents();
      }
      endButton.addEventListener("click", () => setTerminal("end"));
      repeatButton.addEventListener("click", () => setTerminal("repeat"));
      upButton.addEventListener("click", () => { rememberEdit(); events = moveColecoSoundEvent(events, selected, selected - 1); selected -= 1; renderEvents(); loadSelectedCommand(); });
      downButton.addEventListener("click", () => { rememberEdit(); events = moveColecoSoundEvent(events, selected, selected + 1); selected += 1; renderEvents(); loadSelectedCommand(); });
      deleteButton.addEventListener("click", () => { rememberEdit(); events.splice(selected, 1); selected = Math.min(selected, events.length - 1); renderEvents(); loadSelectedCommand(); });
      undoButton.addEventListener("click", () => {
        if (!undoStack.length) return;
        redoStack.push({ events: cloneEvents(events), selected });
        restoreEdit(undoStack.pop());
      });
      redoButton.addEventListener("click", () => {
        if (!redoStack.length) return;
        undoStack.push({ events: cloneEvents(events), selected });
        restoreEdit(redoStack.pop());
      });
      listenButton.addEventListener("click", async () => {
        const audible = scheduleColecoSoundSequence(events);
        let playback = null;
        try {
          await stopActiveSoundPreview();
          playback = await startColecoSoundPreview(audible, { region: inputs.region.value });
          activeSoundPreview = playback;
          listenButton.disabled = true;
          pauseSequenceButton.disabled = false;
          stopSequenceButton.disabled = false;
          await playback.done;
        } catch (error) {
          showEditorError(error);
        } finally {
          if (!playback || activeSoundPreview === playback) activeSoundPreview = null;
          listenButton.disabled = !events.length;
          pauseSequenceButton.disabled = true;
          pauseSequenceButton.textContent = "Ⅱ Pause";
          stopSequenceButton.disabled = true;
        }
      });
      pauseSequenceButton.addEventListener("click", async () => {
        if (!activeSoundPreview) return;
        if (activeSoundPreview.isPaused()) {
          await activeSoundPreview.resume();
          pauseSequenceButton.textContent = "Ⅱ Pause";
        } else {
          await activeSoundPreview.pause();
          pauseSequenceButton.textContent = "▶ Resume";
        }
      });
      stopSequenceButton.addEventListener("click", async () => {
        await stopActiveSoundPreview();
      });
      saveButton.addEventListener("click", () => {
        try {
          const result = replaceColecoSoundSegment(analysis.source, sound.label, events);
          saveSoundSource(result.source);
          editorBackdrop.remove();
          closeInspector();
        } catch (error) { showEditorError(error); }
      });
      const closeSequenceEditor = async () => {
        if (activeMidiRecorder === insertCommands) activeMidiRecorder = null;
        await stopActiveSoundPreview();
        applyComposerChange = null;
        selectedComposerIsTerminal = false;
        applyComposer.hidden = true;
        applyComposer.disabled = true;
        panel.appendChild(builder);
        builder.hidden = true;
        list.hidden = false;
        editorBackdrop.remove();
      };
      editorClose.addEventListener("click", closeSequenceEditor);
      cancelButton.addEventListener("click", closeSequenceEditor);
      editorBackdrop.addEventListener("click", (event) => { if (event.target === editorBackdrop) closeSequenceEditor(); });
      renderEvents();
      loadSelectedCommand();
      editor.append(editorHeader, editorNote, builder, timelineSummary, eventList, editorError, editorActions);
      editorBackdrop.appendChild(editor);
      document.body.appendChild(editorBackdrop);
    }
    function openBiosTableArranger(table) {
      const arrangement = buildColecoBiosArrangement(table);
      if (!arrangement.lanes.length) {
        setStatus(`${table.name} has no editable BIOS voices.`);
        return;
      }
      const selected = new Set(arrangement.lanes.map((lane) => lane.index));
      const offsets = new Map(arrangement.lanes.map((lane) => [lane.index, 0]));
      const backdrop = document.createElement("div");
      backdrop.className = "graphics-editor-modal-backdrop";
      const arranger = document.createElement("section");
      arranger.className = "graphics-editor-modal graphics-editor-json-modal bios-arranger-modal";
      const arrangerHeader = document.createElement("div");
      arrangerHeader.className = "graphics-editor-modal__header";
      const arrangerTitle = document.createElement("h3");
      arrangerTitle.textContent = `BIOS arranger · ${table.name}`;
      const arrangerClose = document.createElement("button");
      arrangerClose.type = "button";
      arrangerClose.className = "graphics-editor-modal__close";
      arrangerClose.textContent = "✕";
      arrangerClose.setAttribute("aria-label", "Close BIOS arranger");
      arrangerHeader.append(arrangerTitle, arrangerClose);
      const summary = document.createElement("p");
      summary.className = "graphics-editor-modal__note";
      const offsetNote = document.createElement("p");
      offsetNote.className = "graphics-editor-modal__note";
      offsetNote.textContent = "Start offsets affect audition only. Edit changes a voice's source; the BIOS song scheduler cannot preserve staggered voices without restarting them.";
      const lanes = document.createElement("div");
      lanes.className = "bios-arranger__lanes";
      const transport = document.createElement("div");
      transport.className = "graphics-editor-json-modal__actions is-transport";
      const play = document.createElement("button");
      play.type = "button";
      play.textContent = "▶ Play selected";
      const pause = document.createElement("button");
      pause.type = "button";
      pause.textContent = "Ⅱ Pause";
      pause.disabled = true;
      const stop = document.createElement("button");
      stop.type = "button";
      stop.textContent = "■ Stop";
      stop.disabled = true;
      transport.append(play, pause, stop);
      const refreshSummary = () => {
        const selectedLanes = arrangement.lanes.filter((lane) => selected.has(lane.index));
        const startsByArea = new Map();
        for (const lane of selectedLanes) {
          const key = lane.area ?? `entry-${lane.index}`;
          startsByArea.set(key, (startsByArea.get(key) || 0) + 1);
        }
        const interruptions = [...startsByArea.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
        const totalFrames = colecoBiosArrangementFrames(arrangement, selected, offsets);
        summary.textContent = `${arrangement.lanes.length} BIOS voices · ${selected.size} selected · ${totalFrames} frames` +
          (interruptions ? ` · ${interruptions} shared-area interruption${interruptions === 1 ? "" : "s"}` : "");
        play.disabled = selected.size === 0;
        for (const row of lanes.children) {
          const index = Number(row.dataset.soundIndex);
          const lane = arrangement.lanes.find((item) => item.index === index);
          const start = offsets.get(index) || 0;
          row.querySelector(".bios-arranger__bar")?.style.setProperty("--lane-start", `${Math.round((start / Math.max(totalFrames, 1)) * 100)}%`);
          row.querySelector(".bios-arranger__bar")?.style.setProperty("--lane-width", `${Math.max(2, Math.round((lane.totalFrames / Math.max(totalFrames, 1)) * 100))}%`);
        }
      };
      for (const lane of arrangement.lanes) {
        const row = document.createElement("div");
        row.className = "bios-arranger__lane";
        row.dataset.soundIndex = String(lane.index);
        const enabled = document.createElement("input");
        enabled.type = "checkbox";
        enabled.checked = true;
        enabled.setAttribute("aria-label", `Include ${lane.label}`);
        enabled.addEventListener("change", () => {
          if (enabled.checked) selected.add(lane.index);
          else selected.delete(lane.index);
          refreshSummary();
        });
        const identity = document.createElement("strong");
        identity.textContent = `${lane.index}. ${lane.label}`;
        const area = document.createElement("span");
        area.textContent = `Area ${lane.area ?? "?"}`;
        const offsetLabel = document.createElement("label");
        offsetLabel.className = "bios-arranger__offset";
        offsetLabel.textContent = "Start";
        const offsetInput = document.createElement("input");
        offsetInput.type = "number";
        offsetInput.min = "0";
        offsetInput.max = "32767";
        offsetInput.value = "0";
        offsetInput.setAttribute("aria-label", `Start frame for ${lane.label}`);
        offsetInput.addEventListener("input", () => {
          const value = Number(offsetInput.value);
          offsets.set(lane.index, Number.isInteger(value) && value >= 0 ? Math.min(value, 32767) : 0);
          refreshSummary();
        });
        offsetLabel.appendChild(offsetInput);
        const bar = document.createElement("div");
        bar.className = "bios-arranger__bar";
        bar.style.setProperty("--lane-width", `${Math.max(2, Math.round((lane.totalFrames / Math.max(arrangement.totalFrames, 1)) * 100))}%`);
        bar.title = `${lane.events.length} commands · ${lane.totalFrames} frames`;
        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = "Edit";
        edit.addEventListener("click", () => openSequenceEditor(lane.entry));
        row.append(enabled, identity, area, offsetLabel, bar, edit);
        lanes.appendChild(row);
      }
      let generation = 0;
      play.addEventListener("click", async () => {
        const current = ++generation;
        let playback = null;
        try {
          await stopActiveSoundPreview();
          const events = scheduleColecoBiosArrangement(arrangement, selected, offsets);
          if (!events.length || current !== generation) throw new Error("The selected voices contain no audible commands.");
          playback = await startColecoSoundPreview(events, { region: inputs.region.value });
          activeSoundPreview = playback;
          play.disabled = true;
          pause.disabled = false;
          stop.disabled = false;
          await playback.done;
        } catch (error) {
          setStatus(error.message || String(error));
        } finally {
          if (playback && activeSoundPreview === playback) activeSoundPreview = null;
        }
        if (current === generation) {
          play.disabled = selected.size === 0;
          pause.disabled = true;
          pause.textContent = "Ⅱ Pause";
          stop.disabled = true;
        }
      });
      pause.addEventListener("click", async () => {
        if (!activeSoundPreview) return;
        if (activeSoundPreview.isPaused()) {
          await activeSoundPreview.resume();
          pause.textContent = "Ⅱ Pause";
        } else {
          await activeSoundPreview.pause();
          pause.textContent = "▶ Resume";
        }
      });
      stop.addEventListener("click", async () => {
        generation += 1;
        await stopActiveSoundPreview();
        play.disabled = selected.size === 0;
        pause.disabled = true;
        pause.textContent = "Ⅱ Pause";
        stop.disabled = true;
      });
      const closeArranger = async () => {
        generation += 1;
        await stopActiveSoundPreview();
        backdrop.remove();
      };
      arrangerClose.addEventListener("click", closeArranger);
      backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeArranger(); });
      refreshSummary();
      arranger.append(arrangerHeader, summary, offsetNote, lanes, transport);
      backdrop.appendChild(arranger);
      document.body.appendChild(backdrop);
    }
    function openSongTimeline(song, table) {
      const backdrop = document.createElement("div");
      backdrop.className = "graphics-editor-modal-backdrop";
      const modal = document.createElement("section");
      modal.className = "graphics-editor-modal graphics-editor-json-modal coleco-song-timeline-modal";
      const header = document.createElement("div");
      header.className = "graphics-editor-modal__header";
      const title = document.createElement("h3");
      title.textContent = `Song timeline · ${song.name}`;
      const close = document.createElement("button");
      close.type = "button";
      close.className = "graphics-editor-modal__close";
      close.textContent = "✕";
      close.setAttribute("aria-label", "Close song timeline");
      header.append(title, close);
      const note = document.createElement("p");
      note.className = "graphics-editor-modal__note";
      const loopText = song.terminal.type === "jump" ? `loops to ${song.terminal.label}` : "ends";
      note.textContent = `${song.rows.length} changes · ${song.totalFrames} frames · ${(song.totalFrames / (inputs.region.value === "PAL" ? 50 : 60)).toFixed(2)} s ${inputs.region.value} · ${loopText}`;
      const grid = document.createElement("div");
      grid.className = "coleco-song-timeline";
      for (const text of ["Start / length", "Noise · area 1", "Tone 3 · area 2", "Tone 2 · area 3", "Tone 1 · area 4"]) {
        const cell = document.createElement("strong");
        cell.textContent = text;
        grid.appendChild(cell);
      }
      const rowElements = [];
      let active = new Map();
      for (const row of song.rows) {
        const triggered = new Map();
        for (const index of row.indices) {
          const entry = table.entries[index - 1];
          if (entry?.area) triggered.set(entry.area, entry);
        }
        active = new Map(active);
        for (const [area, entry] of triggered) active.set(area, entry);
        const cells = [];
        const timing = document.createElement("span");
        timing.textContent = `${row.startFrame} / ${row.durationFrames}`;
        timing.className = "coleco-song-timeline__time";
        cells.push(timing);
        for (let area = 1; area <= 4; area += 1) {
          const cell = document.createElement("span");
          const entry = active.get(area);
          cell.textContent = entry ? `${entry.index}. ${entry.label}` : "—";
          if (triggered.has(area)) cell.classList.add("is-triggered");
          cells.push(cell);
        }
        for (const cell of cells) grid.appendChild(cell);
        rowElements.push({ row, cells });
      }
      const actions = document.createElement("div");
      actions.className = "graphics-editor-json-modal__actions";
      const play = document.createElement("button");
      play.type = "button";
      play.textContent = "▶ Play";
      const pause = document.createElement("button");
      pause.type = "button";
      pause.textContent = "Ⅱ Pause";
      pause.disabled = true;
      const stop = document.createElement("button");
      stop.type = "button";
      stop.textContent = "■ Stop";
      stop.disabled = true;
      const insert = document.createElement("button");
      insert.type = "button";
      insert.textContent = "Insert play";
      actions.append(play, pause, stop, insert);
      let generation = 0;
      let animationFrame = 0;
      const clearCurrent = () => {
        if (animationFrame) cancelAnimationFrame(animationFrame);
        animationFrame = 0;
        for (const item of rowElements) for (const cell of item.cells) cell.classList.remove("is-playing");
      };
      const follow = (playback) => {
        const frame = playback.currentFrame();
        const current = rowElements.find((item) => frame >= item.row.startFrame && frame < item.row.startFrame + item.row.durationFrames);
        for (const item of rowElements) for (const cell of item.cells) cell.classList.toggle("is-playing", item === current);
        if (activeSoundPreview === playback) animationFrame = requestAnimationFrame(() => follow(playback));
      };
      const idle = () => {
        clearCurrent();
        play.disabled = false;
        pause.disabled = true;
        pause.textContent = "Ⅱ Pause";
        stop.disabled = true;
      };
      play.addEventListener("click", async () => {
        const current = ++generation;
        try {
          await stopActiveSoundPreview();
          const events = scheduleColecoMusicSong(song, table, { scheduleSequence: scheduleColecoSoundSequence });
          const playback = await startColecoSoundPreview(events, { region: inputs.region.value });
          activeSoundPreview = playback;
          play.disabled = true;
          pause.disabled = false;
          stop.disabled = false;
          follow(playback);
          await playback.done;
          if (activeSoundPreview === playback) activeSoundPreview = null;
        } catch (error) {
          setStatus(error.message || String(error));
        }
        if (current === generation) idle();
      });
      pause.addEventListener("click", async () => {
        if (!activeSoundPreview) return;
        if (activeSoundPreview.isPaused()) {
          await activeSoundPreview.resume();
          pause.textContent = "Ⅱ Pause";
        } else {
          await activeSoundPreview.pause();
          pause.textContent = "▶ Resume";
        }
      });
      stop.addEventListener("click", async () => {
        generation += 1;
        await stopActiveSoundPreview();
        idle();
      });
      insert.addEventListener("click", () => {
        const editor = els.sourceEditor;
        const areaCount = Math.max(1, ...table.entries.map((entry) => entry.area || 1));
        const updated = insertColecoSoundPlayback(editor.value, {
          tableName: table.name,
          areaCount,
          play: `play song ${song.name}`,
          selectionStart: editor.selectionStart,
          selectionEnd: editor.selectionEnd
        });
        commitProjectSourceText(updated);
        setStatus(`Inserted play song ${song.name}.`);
      });
      const dismiss = async () => {
        generation += 1;
        clearCurrent();
        await stopActiveSoundPreview();
        backdrop.remove();
      };
      close.addEventListener("click", dismiss);
      backdrop.addEventListener("click", (event) => { if (event.target === backdrop) dismiss(); });
      modal.append(header, note, grid, actions);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
    }
    const libraryTransport = document.createElement("div");
    libraryTransport.className = "sound-library-transport";
    const selectedSoundLabel = document.createElement("span");
    selectedSoundLabel.textContent = "Select a sound";
    const libraryPlay = document.createElement("button");
    libraryPlay.type = "button";
    libraryPlay.textContent = "▶ Play";
    libraryPlay.disabled = true;
    const libraryPause = document.createElement("button");
    libraryPause.type = "button";
    libraryPause.textContent = "Ⅱ Pause";
    libraryPause.disabled = true;
    const libraryStop = document.createElement("button");
    libraryStop.type = "button";
    libraryStop.textContent = "■ Stop";
    libraryStop.disabled = true;
    const libraryAction = document.createElement("button");
    libraryAction.type = "button";
    libraryAction.hidden = true;
    const insertPlay = document.createElement("button");
    insertPlay.type = "button";
    insertPlay.textContent = "Insert play";
    insertPlay.title = "Insert the table selection and play command in Amy source";
    insertPlay.disabled = true;
    libraryTransport.append(selectedSoundLabel, libraryPlay, libraryPause, libraryStop, libraryAction, insertPlay);
    let selectedLibrarySound = null;
    const selectLibrarySound = (selection) => {
      selectedLibrarySound?.row.classList.remove("is-selected");
      selectedLibrarySound = selection;
      selection.row.classList.add("is-selected");
      selectedSoundLabel.textContent = `${selection.table.name} · ${selection.sound.index}. ${selection.sound.label}`;
      libraryPlay.disabled = selection.sound.stream?.status !== "valid";
      insertPlay.disabled = false;
      libraryAction.hidden = false;
      if (selection.pairedSound?.stream?.format === "tiny") {
        libraryAction.textContent = "Sequencer";
        libraryAction.disabled = false;
      } else if (selection.sound.stream?.format !== "tiny") {
        libraryAction.textContent = "Edit";
        libraryAction.disabled = false;
      } else {
        libraryAction.textContent = "No editor";
        libraryAction.disabled = true;
      }
    };
    libraryPlay.addEventListener("click", async () => {
      if (!selectedLibrarySound) return;
      let playback = null;
      try {
        await stopActiveSoundPreview();
        const { sound, pairedSound } = selectedLibrarySound;
        const playable = pairedSound?.stream?.format === "tiny"
          ? [...sound.stream.tiny.previewEvents, ...pairedSound.stream.tiny.previewEvents]
          : sound.stream.format === "tiny"
            ? sound.stream.tiny.previewEvents
            : scheduleColecoSoundSequence(sound.stream.events);
        playback = await startColecoSoundPreview(playable, { region: inputs.region.value });
        activeSoundPreview = playback;
        libraryPlay.disabled = true;
        libraryPause.disabled = false;
        libraryStop.disabled = false;
        await playback.done;
      } catch (error) {
        setStatus(error.message || String(error));
      } finally {
        if (!playback || activeSoundPreview === playback) activeSoundPreview = null;
        libraryPlay.disabled = !selectedLibrarySound || selectedLibrarySound.sound.stream?.status !== "valid";
        libraryPause.disabled = true;
        libraryPause.textContent = "Ⅱ Pause";
        libraryStop.disabled = true;
      }
    });
    libraryPause.addEventListener("click", async () => {
      if (!activeSoundPreview) return;
      if (activeSoundPreview.isPaused()) {
        await activeSoundPreview.resume();
        libraryPause.textContent = "Ⅱ Pause";
      } else {
        await activeSoundPreview.pause();
        libraryPause.textContent = "▶ Resume";
      }
    });
    libraryStop.addEventListener("click", async () => {
      await stopActiveSoundPreview();
    });
    libraryAction.addEventListener("click", () => {
      if (!selectedLibrarySound) return;
      if (selectedLibrarySound.pairedSound?.stream?.format === "tiny") {
        openTinyPairSequencer(selectedLibrarySound.sound, selectedLibrarySound.pairedSound);
      } else if (selectedLibrarySound.sound.stream?.format !== "tiny") {
        openSequenceEditor(selectedLibrarySound.sound);
      }
    });
    insertPlay.addEventListener("click", () => {
      if (!selectedLibrarySound) return;
      const { table, sound, pairedSound } = selectedLibrarySound;
      const areaCount = Math.max(1, ...table.entries.map((item) => item.area || 1));
      const pair = pairedSound?.stream?.format === "tiny" && sound.label.match(/^(.*)_ch1$/i);
      const play = pair ? `play song ${pair[1]}_song` : `play sound ${sound.index}`;
      const editor = els.sourceEditor;
      const updated = insertColecoSoundPlayback(editor.value, {
        tableName: table.name,
        areaCount,
        play,
        selectionStart: editor.selectionStart,
        selectionEnd: editor.selectionEnd
      });
      commitProjectSourceText(updated);
      setStatus(`Inserted ${play}.`);
      closeInspector();
    });
    const list = document.createElement("div");
    list.className = "graphics-editor-modal__list";
    if (analysis.songs?.length) {
      const songs = document.createElement("section");
      songs.className = "graphics-editor-modal__item coleco-song-list";
      const heading = document.createElement("strong");
      heading.textContent = `Music · ${analysis.songs.length} song${analysis.songs.length === 1 ? "" : "s"}`;
      songs.appendChild(heading);
      for (const song of analysis.songs) {
        const row = document.createElement("div");
        row.className = "sound-library-row";
        const label = document.createElement("span");
        label.className = "sound-library-row__meta";
        label.textContent = `${song.name} · ${song.rows.length} changes · ${song.totalFrames} frames`;
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = "Timeline";
        const table = analysis.tables.find((candidate) => song.tables.includes(candidate.name));
        open.disabled = !table;
        open.addEventListener("click", () => table && openSongTimeline(song, table));
        row.append(label, open);
        songs.appendChild(row);
      }
      list.appendChild(songs);
    }
    for (const table of analysis.tables) {
      const item = document.createElement("section");
      item.className = "graphics-editor-modal__item";
      const heading = document.createElement("strong");
      heading.textContent = `${table.name} · ${table.entries.length} entries`;
      const arrangeButton = document.createElement("button");
      arrangeButton.type = "button";
      arrangeButton.textContent = "Arrange table";
      arrangeButton.className = "sound-table-arrange";
      arrangeButton.addEventListener("click", () => openBiosTableArranger(table));
      item.append(heading, arrangeButton);
      const priorityUses = new Map();
      for (const sound of table.entries) {
        if (sound.priority) priorityUses.set(sound.priority, (priorityUses.get(sound.priority) || 0) + 1);
      }
      const soundsByLabel = new Map(table.entries.map((sound) => [sound.label.toLowerCase(), sound]));
      for (const sound of table.entries) {
        const pairSuffix = sound.stream?.format === "tiny" ? sound.label.match(/^(.*)_ch([12])$/i) : null;
        const pairedSound = pairSuffix?.[2] === "1" ? soundsByLabel.get(`${pairSuffix[1]}_ch2`.toLowerCase()) : null;
        const pairedFollower = pairSuffix?.[2] === "2" && soundsByLabel.has(`${pairSuffix[1]}_ch1`.toLowerCase());
        const soundRow = document.createElement("div");
        soundRow.className = "sound-library-row";
        const soundMeta = document.createElement("span");
        soundMeta.className = "sound-library-row__meta";
        soundMeta.textContent = `${sound.index}. ${sound.label}` +
          `${sound.stream?.format === "tiny" ? " · Tiny" : ""}` +
          `${sound.stream?.status === "valid" ? ` · ${sound.stream.eventCount} commands` : ""}`;
        soundRow.tabIndex = 0;
        soundRow.setAttribute("role", "button");
        const selection = { table, sound, pairedSound, row: soundRow };
        soundRow.addEventListener("click", () => selectLibrarySound(selection));
        soundRow.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectLibrarySound(selection);
          }
        });
        soundRow.append(soundMeta);
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = `Technical details · area ${sound.area ?? "?"}` +
          `${sound.priority ? ` · slot ${sound.priority}${priorityUses.get(sound.priority) > 1 ? " shared" : ""}` : ""}` +
          `${sound.stream?.status === "valid" ? ` · ${sound.stream.eventCount} commands` : ""}`;
        details.appendChild(summary);
        if (sound.stream?.status === "valid") {
          const commands = document.createElement("pre");
          commands.textContent = sound.stream.events.map((event, index) =>
            `${String(index + 1).padStart(2, " ")}  ${sound.stream.format === "tiny" ? describeTinySoundCommand(event) : describeColecoSoundEvent(event)}`
          ).join("\n");
          details.appendChild(commands);
        }
        item.append(soundRow, details);
        if (!selectedLibrarySound && !pairedFollower) selectLibrarySound(selection);
      }
      list.appendChild(item);
    }
    for (const message of analysis.diagnostics) {
      const warning = document.createElement("p");
      warning.className = "graphics-editor-json-modal__error";
      warning.textContent = message;
      list.appendChild(warning);
    }
    const tableActions = document.createElement("div");
    tableActions.className = "graphics-editor-json-modal__actions";
    const newTableButton = document.createElement("button");
    newTableButton.type = "button";
    newTableButton.textContent = "New table...";
    newTableButton.title = "Create an additional sound table for another game state or scene";
    tableActions.appendChild(newTableButton);
    list.appendChild(tableActions);
    const closeInspector = async () => {
      await stopActiveSoundPreview();
      midiConnection?.disconnect();
      overlay.remove();
    };
    addTableButton.addEventListener("click", () => {
      list.scrollTo({ top: 0, behavior: "smooth" });
    });
    newTableButton.addEventListener("click", async () => {
      await closeInspector();
      openSourceSoundTableCreator(els.sourceEditor.value);
    });
    close.addEventListener("click", closeInspector);
    overlay.addEventListener("click", (event) => { if (event.target === overlay) closeInspector(); });
    technicalToggle.addEventListener("click", () => {
      const visible = panel.classList.toggle("show-technical");
      technicalToggle.classList.toggle("is-active", visible);
    });
    panel.append(header, viewTabs, note, libraryTransport, list, builder);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    if (openSequencerFor && selectedLibrarySound?.pairedSound?.stream?.format === "tiny"
      && selectedLibrarySound.sound.label.toLowerCase() === `${openSequencerFor}_ch1`.toLowerCase()) {
      openTinyPairSequencer(selectedLibrarySound.sound, selectedLibrarySound.pairedSound);
    }
  }
  function renderProjectFiles() {
    syncGraphicsEditorsMenuState();
    if (!els.projectFilesList || !els.projectFilesSummary) return;
    const project = getProject();
    const files = project.projectFiles || [];
    els.projectFilesList.textContent = "";
    if (!files.length) {
      els.projectFilesSummary.textContent = "No embedded project files yet.";
      return;
    }
    const totalBytes = files.reduce((sum, entry) => sum + projectFileBytes(entry).length, 0);
    els.projectFilesSummary.textContent = `${files.length} embedded file${files.length === 1 ? "" : "s"} · ${formatByteSize(totalBytes)} · reference with "@project/..."`;
    const editorBindings = graphicsEditorBindings(files);
    const sortedFiles = [...files].sort((left, right) => normalizeProjectFilePath(left.path).localeCompare(normalizeProjectFilePath(right.path), undefined, { sensitivity: "base" }));
    const renderedFolders = new Set();
    const appendFolderRows = (entryPath) => {
      const bare = normalizeProjectFilePath(entryPath).slice("@project/".length);
      const parts = bare.split("/").slice(0, -1);
      let folderPath = "";
      parts.forEach((part, index) => {
        folderPath = folderPath ? `${folderPath}/${part}` : part;
        if (renderedFolders.has(folderPath.toLowerCase())) return;
        renderedFolders.add(folderPath.toLowerCase());
        const folder = document.createElement("div");
        folder.className = "project-file-folder";
        folder.style.setProperty("--tree-depth", String(index));
        const marker = document.createElement("span");
        marker.setAttribute("aria-hidden", "true");
        marker.textContent = "▾";
        const label = document.createElement("strong");
        label.textContent = part;
        folder.append(marker, label);
        els.projectFilesList.appendChild(folder);
      });
      return parts.length;
    };
    const fileRole = (entry, kind) => {
      const lower = String(entry.path || "").toLowerCase();
      if (/\.(?:amy|alexis)$/.test(lower)) return "Amy module · compiled from MAIN include";
      if (/\.asm$/.test(lower)) return "Z80 source · assembler input";
      if (/\.(?:s|inc)$/.test(lower)) return "Z80 include · assembler dependency";
      if (/editors\.json$/.test(lower)) return "Editor configuration";
      if (/\.json$/.test(lower)) return "Project data/configuration";
      if (/\.(?:md|txt)$/.test(lower)) return "Project documentation";
      if (["dsound", "tripcm", "voxpcm"].includes(kind)) return "Audio resource";
      if (isPictureProjectFile?.(entry)) return "TMS9918 graphics resource";
      if (entry.codec && entry.codec !== "raw") return `${String(entry.codec).toUpperCase()} compressed resource`;
      return `${kind} resource`;
    };
    const outputTargets = (entry) => {
      const bare = normalizeProjectFilePath(entry.path).slice("@project/".length).toLowerCase();
      return (project.outputs || []).filter((output) => (output.sources || []).some((source) => {
        const sourcePath = typeof source === "string" ? source : source?.path;
        const normalized = String(sourcePath || "").replace(/\\/g, "/").replace(/^@project\//i, "").toLowerCase();
        return normalized === bare;
      })).map((output) => output.name).filter(Boolean);
    };
    const fileBuildState = (entry, targets) => {
      const buildState = project.incrementalBuildState;
      if (!buildState) return "";
      if (buildState.failed) return "failed";
      const path = normalizeProjectFilePath(entry.path).toLowerCase();
      const compiledFileFingerprint = buildState.fileFingerprints?.[path];
      if (compiledFileFingerprint && compiledFileFingerprint !== projectFileContentFingerprint(entry)) return "modified";
      if (/\.(?:amy|alexis)$/i.test(path) && buildState.sourceDependencyGraph) {
        const graphPaths = new Set(buildState.sourceDependencyGraph.nodes?.map((node) => String(node.path || "").toLowerCase()) || []);
        if (!graphPaths.has(path)) return "";
        const changedPaths = (project.projectFiles || [])
          .map((file) => normalizeProjectFilePath(file.path).toLowerCase())
          .filter((filePath) => buildState.fileFingerprints?.[filePath]
            && buildState.fileFingerprints[filePath] !== projectFileContentFingerprint(
              (project.projectFiles || []).find((file) => normalizeProjectFilePath(file.path).toLowerCase() === filePath)
            ));
        const affected = new Set(affectedAmySourcePaths(buildState.sourceDependencyGraph, changedPaths).map((affectedPath) => affectedPath.toLowerCase()));
        return affected.has(path) ? "stale" : "compiled";
      }
      if (!targets.length) return "";
      for (const targetName of targets) {
        const output = (project.outputs || []).find((candidate) => candidate.name === targetName);
        if (!output || output.type !== "switchable-bank") continue;
        const current = megaCartOutputFingerprint({
          output,
          project,
          sizeKb: Number(project.target?.romSizeKb || 128),
          buildSignature: buildState.buildSignature || ""
        });
        if (buildState.outputFingerprints?.[targetName] !== current) return "stale";
      }
      return "compiled";
    };
    for (const entry of sortedFiles) {
      const depth = appendFolderRows(entry.path);
      const row = document.createElement("div");
      row.className = "project-file";
      row.style.setProperty("--tree-depth", String(depth));

      const top = document.createElement("div");
      top.className = "project-file__top";

      const name = document.createElement("div");
      name.className = "project-file__name";
      name.textContent = normalizeProjectFilePath(entry.path).split("/").pop();
      name.title = normalizeProjectFilePath(entry.path);
      top.appendChild(name);

      const meta = document.createElement("div");
      meta.className = "project-file__meta";
      const detectedKind = fileKindFromPath(entry.path);
      const kind = detectedKind === "voxpcm" ? detectedKind : (entry.kind || detectedKind);
      const targets = outputTargets(entry);
      const buildState = fileBuildState(entry, targets);
      if (buildState) row.classList.add(`project-file--${buildState}`);
      meta.textContent = `${fileRole(entry, kind)} · ${formatByteSize(projectFileBytes(entry).length)}${targets.length ? ` · → ${targets.join(", ")}` : ""}${buildState ? ` · ${buildState.toUpperCase()}` : ""}`;
      top.appendChild(meta);
      row.appendChild(top);

      const actions = document.createElement("div");
      actions.className = "project-file__actions";

      const entryCodec = String(entry.codec || detectCodecFromName?.(entry.path) || "raw").toLowerCase();
      const directlyPlayableAsset = ["dsound", "tripcm", "voxpcm"].includes(kind) && entryCodec === "raw";
      const boundEditors = editorBindings.byPath.get(normalizeProjectFilePath(entry.path).toLowerCase()) || [];
      if (!isGraphicsEditorsProjectFile(entry) && !sourceReferencesProjectFile(entry) && !boundEditors.length) {
        const assetButton = document.createElement("button");
        assetButton.type = "button";
        assetButton.textContent = directlyPlayableAsset ? "Asset+Play" : (isPictureProjectFile?.(entry) ? "Picture" : "Asset");
        assetButton.addEventListener("click", () => (directlyPlayableAsset
          ? insertProjectFilePlaySnippet(entry)
          : (isPictureProjectFile?.(entry) ? insertProjectFilePictureSnippet(entry) : insertProjectFileAssetSnippet(entry))));
        actions.appendChild(assetButton);
      }

      if (isGraphicsEditorsProjectFile(entry)) {
        const openEditorsButton = document.createElement("button");
        openEditorsButton.type = "button";
        openEditorsButton.textContent = "Open Editors";
        openEditorsButton.disabled = !editorBindings.config;
        openEditorsButton.addEventListener("click", () => void graphicsEditors.openGraphicsEditorsConfig(entry));
        actions.appendChild(openEditorsButton);

        const editJsonButton = document.createElement("button");
        editJsonButton.type = "button";
        setProjectFileActionIcon(editJsonButton, "edit", `Edit JSON ${entry.path}`);
        editJsonButton.addEventListener("click", () => openProjectFileJsonEditor(entry));
        actions.appendChild(editJsonButton);
      }

      for (const editor of boundEditors) {
        const openEditorButton = document.createElement("button");
        openEditorButton.type = "button";
        openEditorButton.textContent = `Open ${editor.name}`;
        openEditorButton.title = `Open ${editor.name} for ${entry.path}`;
        openEditorButton.addEventListener("click", () => void graphicsEditors.openGraphicsEditorFromConfig(editorBindings.configEntry, editor.name));
        actions.appendChild(openEditorButton);
      }

      if (isEditableProjectTextPath(entry.path)) {
        const editTextButton = document.createElement("button");
        editTextButton.type = "button";
        setProjectFileActionIcon(editTextButton, "edit", `Edit ${entry.path}`);
        editTextButton.addEventListener("click", () => openProjectFileTextEditor(entry));
        actions.appendChild(editTextButton);

        const renameButton = document.createElement("button");
        renameButton.type = "button";
        renameButton.textContent = "Rename";
        renameButton.addEventListener("click", () => renameProjectFile(entry));
        actions.appendChild(renameButton);

        const soundAnalysis = soundInspectionForEntry(entry);
        if (soundAnalysis) {
          const inspectSoundButton = document.createElement("button");
          inspectSoundButton.type = "button";
          setProjectFileActionIcon(inspectSoundButton, "sound", `Inspect sound tables in ${entry.path}`);
          inspectSoundButton.addEventListener("click", () => openProjectSoundInspector(entry, soundAnalysis));
          actions.appendChild(inspectSoundButton);
        }
      }

      if (["dsound", "tripcm", "voxpcm"].includes(kind)) {
        const playButton = makeProjectFilePreviewButton(entry, () => {
          setStatus(`Preparing preview for ${entry.path}.`);
          void previewProjectFileDsound(entry, kind).catch((error) => {
            setStatus(`Cannot preview ${entry.path}: ${error?.message || error}`);
          });
        });
        playButton.title = `Play ${entry.path}`;
        playButton.setAttribute("aria-label", `Play ${entry.path}`);
        playButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7Z" fill="currentColor"/></svg>`;
        actions.appendChild(playButton);
      }

      if (isPictureProjectFile?.(entry) && !boundEditors.length) {
        const verifiedActions = document.createElement("span");
        verifiedActions.className = "project-file__verified-actions";
        actions.appendChild(verifiedActions);
        void pictureActionCapabilities(entry).then((capabilities) => {
          if (!row.isConnected) return;
          if (capabilities.preview) {
            const previewButton = makeProjectFilePreviewButton(entry, () => void previewProjectFilePicture(entry));
            verifiedActions.appendChild(previewButton);
          }
          if (capabilities.bitmap) {
            const showPictureButton = document.createElement("button");
            showPictureButton.type = "button";
            showPictureButton.textContent = "Show bitmap";
            showPictureButton.title = `Insert bitmap picture declaration and show command for ${entry.path}`;
            showPictureButton.addEventListener("click", () => insertProjectFilePictureSnippet(entry));
            verifiedActions.appendChild(showPictureButton);

            const editBitmapButton = document.createElement("button");
          editBitmapButton.type = "button";
          setProjectFileActionIcon(editBitmapButton, "edit", `Edit bitmap ${entry.path}`);
          editBitmapButton.addEventListener("click", () => void openProjectBitmapEditor(entry));
            verifiedActions.appendChild(editBitmapButton);
          }
          if (capabilities.tiles) {
          const tileButton = document.createElement("button");
          tileButton.type = "button";
          tileButton.textContent = "Tiles";
          tileButton.addEventListener("click", () => {
            void openProjectTileEditor(entry);
          });
            verifiedActions.appendChild(tileButton);

          const exportDatButton = document.createElement("button");
          exportDatButton.type = "button";
          exportDatButton.textContent = "Export ICVGM .dat";
          exportDatButton.addEventListener("click", () => {
            void exportProjectTileGroupAsDat(entry);
          });
            verifiedActions.appendChild(exportDatButton);
          }
          if (capabilities.exportPc) {
          const exportPcButton = document.createElement("button");
          exportPcButton.type = "button";
          exportPcButton.textContent = "Export ICVGM .pc";
          exportPcButton.addEventListener("click", () => {
            void exportProjectGroupAsPc(entry);
          });
            verifiedActions.appendChild(exportPcButton);
          }
        }).catch((error) => {
          if (row.isConnected) verifiedActions.title = `Cannot inspect ${entry.path}: ${error?.message || error}`;
        });
      }

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      setProjectFileActionIcon(removeButton, "remove", `Remove ${entry.path}`);
      removeButton.addEventListener("click", () => removeProjectFile(entry.path));
      actions.appendChild(removeButton);

      row.appendChild(actions);
      els.projectFilesList.appendChild(row);
    }
  }

  async function addImportedProjectFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let addedCount = 0;
    let convertedPictureCount = 0;
    const processed = new Set();
    const pictureSideKey = (name) => String(name || "")
      .replace(/\.(pattern|pat|chr|bin|color|col|clr|name|nam)$/i, "")
      .toLowerCase();
    const isPatternSideFile = (file) => /\.(pattern|pat|chr)$/i.test(file.name || "") || (/\.bin$/i.test(file.name || "") && file.size === 6144);
    const patternSides = new Map();
    const colorSides = new Map();
    const nameSides = new Map();
    for (const file of files) {
      if (isPatternSideFile(file)) patternSides.set(pictureSideKey(file.name), file);
      if (/\.(color|col|clr)$/i.test(file.name || "")) colorSides.set(pictureSideKey(file.name), file);
      if (/\.(name|nam)$/i.test(file.name || "")) nameSides.set(pictureSideKey(file.name), file);
    }
    for (const file of files) {
      if (processed.has(file)) continue;
      const looksLikeImage = /^image\//i.test(file.type || "") || /\.(png|jpe?g|gif|bmp|webp)$/i.test(file.name || "");
      const looksLikePattern = isPatternSideFile(file);
      const looksLikeColor = /\.(color|col|clr)$/i.test(file.name || "");
      const looksLikeName = /\.(name|nam)$/i.test(file.name || "");
      const looksLikeGrp = /\.grp$/i.test(file.name || "");
      const looksLikeSc2 = /\.(sc2|sc4)$/i.test(file.name || "");
      const looksLikeIcvGM = /\.dat$/i.test(file.name || "");
      const looksLikePc = /\.pc$/i.test(file.name || "");
      const looksLikePowerPaint = /\.pp$/i.test(file.name || "");
      if (looksLikeIcvGM && typeof icvgmDatTextToColecoTileTables === "function") {
        const datText = await file.text();
        if (typeof isIcvGmDatText === "function" && !(await isIcvGmDatText(datText))) {
          continue;
        }
        const tables = icvgmDatTextToColecoTileTables(datText);
        const entries = [
          ...await buildTileTableEntriesFromTablesWithChoice(file, tables),
          ...buildSpriteTableEntries(file, tables, tables.sourceFormat || "icvgm-tiles")
        ];
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: entry.kind || "picture",
            source: entry.source || tables.sourceFormat || "icvgm-tiles",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        processed.add(file);
        convertedPictureCount += 1;
        continue;
      }
      if ((looksLikePattern || looksLikeColor || (looksLikeName && patternSides.has(pictureSideKey(file.name)))) && typeof patternBytesToColecoBitmapTables === "function" && typeof colorBytesToColecoBitmapTables === "function") {
        const key = pictureSideKey(file.name);
        const patternFile = patternSides.get(key);
        const colorFile = colorSides.get(key);
        const nameFile = nameSides.get(key);
        const patternBytes = patternFile ? new Uint8Array(await patternFile.arrayBuffer()) : undefined;
        const colorBytes = colorFile ? new Uint8Array(await colorFile.arrayBuffer()) : undefined;
        const nameBytes = nameFile ? new Uint8Array(await nameFile.arrayBuffer()) : undefined;
        const tables = patternBytes
          ? patternBytesToColecoBitmapTables(patternBytes, { color: colorBytes })
          : colorBytesToColecoBitmapTables(colorBytes, { pattern: patternBytes });
        if (nameBytes) {
          if (nameBytes.length < 768) throw new Error(`${nameFile.name} must be at least 768 bytes for a picture name table.`);
          tables.name = nameBytes.slice(0, 768);
          tables.includeNameTable = true;
        }
        const sourceFile = patternFile || colorFile || file;
        const entries = await buildPictureEntriesFromTablesWithChoice(sourceFile, tables, "patternColorToPicture");
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: "picture",
            source: entry.source || "patternColorToPicture",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        if (patternFile) processed.add(patternFile);
        if (colorFile) processed.add(colorFile);
        if (nameFile) processed.add(nameFile);
        convertedPictureCount += 1;
        continue;
      }
      if (looksLikeGrp && typeof grpBytesToColecoBitmapTables === "function") {
        const tables = grpBytesToColecoBitmapTables(new Uint8Array(await file.arrayBuffer()));
        const entries = [
          ...await buildPictureEntriesFromTablesWithChoice(file, tables, "grpToPicture"),
          ...buildSpriteTableEntries(file, tables, tables.sourceFormat || "grp")
        ];
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: entry.kind || "picture",
            source: entry.source || "grpToPicture",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        convertedPictureCount += 1;
        continue;
      }
      if (looksLikeSc2 && typeof sc2BytesToColecoBitmapTables === "function") {
        let bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes[0] === 0x50 && bytes[1] === 0x6C && typeof decompressBytes === "function") {
          bytes = await decompressBytes("pletter", bytes);
        }
        const tables = sc2BytesToColecoBitmapTables(bytes);
        const entries = [
          ...await buildPictureEntriesFromTablesWithChoice(file, tables, "sc2ToPicture"),
          ...buildSpriteTableEntries(file, tables, tables.sourceFormat || "sc2")
        ];
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: entry.kind || "picture",
            source: entry.source || "sc2ToPicture",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        convertedPictureCount += 1;
        continue;
      }
      if (looksLikePc && typeof pcBytesToColecoBitmapTables === "function") {
        const tables = pcBytesToColecoBitmapTables(new Uint8Array(await file.arrayBuffer()));
        const entries = await buildPictureEntriesFromTablesWithChoice(file, tables, "pcToPicture");
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: "picture",
            source: entry.source || "pcToPicture",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        convertedPictureCount += 1;
        continue;
      }
      if (looksLikePowerPaint && typeof powerPaintBytesToColecoBitmapTables === "function") {
        const tables = powerPaintBytesToColecoBitmapTables(new Uint8Array(await file.arrayBuffer()));
        const entries = await buildPictureEntriesFromTablesWithChoice(file, tables, "powerPaintToPicture");
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: "picture",
            source: entry.source || "powerPaintToPicture",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        convertedPictureCount += 1;
        continue;
      }
      if (looksLikeImage && typeof imageFileToColecoBitmapTables === "function") {
        const importOptions = await createPictureImportOptionsChooser(file);
        if (!importOptions) continue;
        const tables = await imageFileToColecoBitmapTables(file, importOptions);
        const entries = await buildPictureEntriesFromTablesWithChoice(file, tables, "imageToPicture");
        if (!entries.length) continue;
        for (const entry of entries) {
          upsertProjectFile({
            path: ensureProjectFilePathCandidate(entry.path),
            base64: bytesToBase64(entry.bytes),
            kind: "picture",
            source: entry.source || "imageToPicture",
            codec: entry.codec && entry.codec !== "raw" ? entry.codec : undefined
          });
          addedCount += 1;
        }
        convertedPictureCount += 1;
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      upsertProjectFile({
        path: ensureProjectFilePathCandidate(file.name),
        base64: bytesToBase64(bytes),
        kind: fileKindFromPath(file.name),
        source: "imported",
        codec: detectCodecFromName?.(file.name) || undefined
      });
      addedCount += 1;
    }
    if (convertedPictureCount) {
      setStatus(`Converted ${convertedPictureCount} graphics file${convertedPictureCount === 1 ? "" : "s"} into ${addedCount} project file${addedCount === 1 ? "" : "s"}. Use Preview or Insert from the Files tab.`);
    } else {
      setStatus(`Added ${addedCount} project file${addedCount === 1 ? "" : "s"}.`);
    }
  }

  const creationAddon = createProjectFileCreationAddon({
    getProject,
    normalizeProjectFilePath,
    bytesToBase64,
    upsertProjectFile,
    setStatus,
    openProjectTileEditor,
    previewProjectFilePicture
  });
  const dsoundAddon = createProjectFileDsoundAddon({
    projectFileBytes,
    dsoundBytesToPreviewSamples,
    threeChannelPcmBytesToPreviewSamples,
    resolveProjectFileBytes: decodedProjectBytes,
    cvSampleRate,
    setStatus
  });

  return {
    insertProjectFileAssetSnippet,
    insertProjectFilePlaySnippet,
    createNewTileSetProjectFiles: creationAddon.createNewTileSetProjectFiles,
    createNewBitmapProjectFiles: creationAddon.createNewBitmapProjectFiles,
    createNewAmySourceFile,
    previewProjectFileDsound: dsoundAddon.previewProjectFileDsound,
    previewProjectFilePicture,
    openGraphicsEditorsFromProject,
    createEditorsJsonProjectFile,
    scanEditorsJsonProjectFile,
    upsertProjectFile,
    removeProjectFile,
    renderProjectFiles,
    addImportedProjectFiles,
    inspectSourceSoundTables,
    openSourceSoundInspector,
    openSourceSoundTableCreator
  };
}
