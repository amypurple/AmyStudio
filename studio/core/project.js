import { renderAlexisRuntime } from "./alexisRuntime.js?v=20261118-fujinet";
import { getSplitLibraryCatalog, resolveSelectedLibModulesDetailed } from "./libraryModules.js";
import { getRamLayout, buildColecoLegacyRuntimeMap } from "../ramLayouts.js";
import { renderColecoPcmRuntime } from "./colecoPcmRuntime.js";
import { renderColecoSampledVoiceRuntime } from "./colecoSampledVoiceRuntime.js";
import { inferAmyMemoryCapabilities, inferControllerBackendFromSource, stripAmyCommentsForCapabilityScan } from "./compilerFrontend.js?v=20260609-show-picture-nmi1";
import { EOS_PUBLIC_VECTORS } from "./firmwareMaps.js";
import { sourceUsesMachineControllers } from "./compiler/machineStatementHelpers.js";
import { normalizeCompressionIncludes } from "./compressionIncludes.js";
import { scanAsmLine } from "../vendor/amyscvassembly/parserCore.js";

function isColecoOs7MemoryProfile(memoryProfile) {
  return memoryProfile === "colecovision_legacy_sdcc"
    || memoryProfile === "colecovision-cartridge"
    || memoryProfile === "colecovision-megacart"
    || memoryProfile === "colecovision-sgm"
    || memoryProfile === "colecovision-fujinet"
    || memoryProfile === "colecovision-fujinet-appbank"
    || memoryProfile === "adam-os7-eos-drivers";
}

// Super Game Module RAM startup, placed first at the cartridge entry point.
//
// Writing 1 to port $53 maps the module's RAM over $2000-$7FFF and hides the
// console's own 1 KB, which already holds the OS7 variables and the stack. So
// the 1 KB is first copied across, one byte at a time, switching the mapping
// around each byte. Nothing may touch the stack meanwhile: the code makes no
// call and first turns the VDP interrupt off, because NMI cannot be masked.
// A console without the module keeps its own RAM untouched and shows a notice.
const SGM_MISSING_LINES = ["THIS GAME NEEDS THE", "SUPER GAME MODULE"];

export function buildSgmRamStartupLines() {
  const notice = [];
  SGM_MISSING_LINES.forEach((text, index) => {
    const column = Math.floor((32 - text.length) / 2);
    notice.push(
      `        ld hl,AMY_SGM_NOTICE_${index}`,
      `        ld de,$${(0x1800 + (10 + index * 2) * 32 + column).toString(16).toUpperCase()}`,
      `        ld bc,${text.length}`,
      "        call WRITE_VRAM"
    );
  });
  return [
    "; --- Super Game Module RAM: copy the console's 1 KB across, then switch ---",
    "        di",
    "        in a,(VDP_CTRL_PORT)",
    "        ld a,$80",
    "        out (VDP_CTRL_PORT),a",
    "        ld a,$81",
    "        out (VDP_CTRL_PORT),a",
    "        ld hl,$7000",
    "        ld bc,$0400",
    "AMY_SGM_COPY:",
    "        ld d,(hl)",
    "        ld a,1",
    "        out ($53),a",
    "        ld (hl),d",
    "        xor a",
    "        out ($53),a",
    "        inc hl",
    "        dec bc",
    "        ld a,b",
    "        or c",
    "        jr nz,AMY_SGM_COPY",
    "        ld a,1",
    "        out ($53),a",
    "; Two different bytes at two addresses: an open bus cannot echo both.",
    "        ld hl,$2000",
    "        ld (hl),$A5",
    "        inc hl",
    "        ld (hl),$5A",
    "        dec hl",
    "        ld a,(hl)",
    "        cp $A5",
    "        jr z,AMY_SGM_READY",
    "        xor a",
    "        out ($53),a",
    "        call MODE_1",
    "        call LOAD_ASCII",
    "        ld hl,$2000",
    "        ld de,32",
    "        ld a,$F4",
    "        call FILL_VRAM",
    "        ld hl,$1800",
    "        ld de,768",
    "        ld a,$20",
    "        call FILL_VRAM",
    ...notice,
    "        ld bc,$0704",
    "        call WRITE_REGISTER",
    "        ld bc,$01C0",
    "        call WRITE_REGISTER",
    "AMY_SGM_HALT:",
    "        jr AMY_SGM_HALT",
    ...SGM_MISSING_LINES.map((text, index) => `AMY_SGM_NOTICE_${index}: db "${text}"`),
    "AMY_SGM_READY:"
  ];
}

function injectSgmRamStartup(asmBody) {
  if (!/^AMY_SGM_RAM\s+EQU\b/m.test(asmBody)) return asmBody;
  const lines = asmBody.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === "Start:");
  if (startIndex === -1) return asmBody;
  lines.splice(startIndex + 1, 0, ...buildSgmRamStartupLines());
  return lines.join("\n");
}

export function pathToLabel(path) {
  const base = path.split("/").pop() || "asset";
  const cleaned = base.replace(/[^a-zA-Z0-9]+/g, "_");
  return `Asset_${cleaned}`.replace(/_+$/g, "");
}

function assetLabelForPath(path, assetDeclarations = []) {
  const normalizedPath = normalizeAsmIncludePath(path);
  const declared = assetDeclarations.find((asset) => normalizeAsmIncludePath(asset.path) === normalizedPath);
  if (declared?.name) return `Asset_${declared.name}`;
  return pathToLabel(normalizedPath);
}

function withRequiredAlexisLibs(project, libs, asmBody) {
  const resolved = new Set(libs || []);
  const sourceText = project.sourceText || "";
  if (isColecoOs7MemoryProfile(project.memoryProfile)) {
    resolved.add("include/coleco_io.inc");
  }
  // Granular math module detection — only include what the program actually uses.
  const usesSqrt    = /\bAMY_U16_SQRT\b/.test(asmBody);
  const usesRandomU8 = /\bAMY_RANDOM_U8\b/.test(asmBody);
  const usesU32Zero = /\bAMY_U32_ZERO\b/.test(asmBody);
  const usesU32Copy = /\bAMY_U32_COPY\b/.test(asmBody);
  const usesU32Inc  = /\bAMY_U32_INC\b/.test(asmBody);
  const usesU32Add  = /\bAMY_U32_ADD\b/.test(asmBody);
  const usesU32Sub  = /\bAMY_U32_SUB\b/.test(asmBody);
  const usesU32Mul  = /\bAMY_U32_MUL\b/.test(asmBody);
  const usesU32Div  = /\bAMY_U32_DIV\b/.test(asmBody);
  const usesU16Div  = /\bAMY_(?:U16_DIV|I16_(?:DIV|MOD))\b/.test(asmBody);
  const usesFx      = /\bAMY_(?:FX8_8_ADD|FX8_8_SUB)\b/.test(asmBody);
  const usesFxMul   = /\bAMY_FX8_8_MUL\b/.test(asmBody);
  const usesFxDiv   = /\bAMY_FX8_8_DIV\b/.test(asmBody);
  const usesUfxMul  = /\bAMY_UFX8_8_MUL\b/.test(asmBody);
  const usesUfxDiv  = /\bAMY_UFX8_8_DIV\b/.test(asmBody);
  const usesFx16Core = /\bAMY_FX16_16_(?:ADD|SUB|NEG|ABS)\b/.test(asmBody);
  const usesFx16MulHelpers = /\b(?:AMY_U_MULT32|AMY_U64_ADD|AMY_U8_MUL16|AMY_U16_MUL32_TO_TMP)\b/.test(asmBody);
  const usesFx16Mult = /\bAMY_FX16_16_MULT\b/.test(asmBody);
  const usesFx16Div = /\bAMY_FX16_16_DIV\b/.test(asmBody);
  const usesFx16Sqrt = /\bAMY_FX16_16_SQRT\b/.test(asmBody);
  const usesFx16Random = /\bAMY_FX16_16_RND\b/.test(asmBody);
  const usesFp5Core = /\bAMY_FP5_(?:ZERO_MEM|COPY_MEM|LOAD_MEM_TO_FPA1|STORE_FPA1_TO_MEM|LOAD_MEM_TO_FPA2|STORE_FPA2_TO_MEM|ABS_MEM|HALF_FPA2|U16_TO_FPA1|I16_TO_FPA1|U16_DE_TO_FPA1|I16_DE_TO_FPA1|LOAD_U16_MEM_TO_FPA1|LOAD_I16_MEM_TO_FPA1|LOAD_U16_MEM_TO_FPA2|LOAD_I16_MEM_TO_FPA2|COPY_FPA1_TO_FPA2|COPY_FPA2_TO_FPA1|FPA1|FPA2)\b/.test(asmBody);
  const usesFp5Random = /\bAMY_FP5_RND\b/.test(asmBody);
  const usesFp5BasicArith = /\bAMY_FP5_(?:ADD_FPA1_TO_FPA2|SUB_FPA1_FROM_FPA2|CMP_FPA1_FPA2)\b/.test(asmBody);
  const usesFp5Bridge = /\b(?:AMY_FP5_TO_FX16_16|AMY_FX16_16_TO_FP5|AMY_UFX16_16_TO_FP5)\b/.test(asmBody);
  const usesFp5FormatHelpers = /\bAMY_FP5_FMT_(?:CLEAR32_HL|CLEAR40_HL|SHIFT32_LEFT_HL|SHIFT32_RIGHT_HL|ADD_REM32_TO_TMP40|CMP_TMP40_DEN32|SUB_DEN32_FROM_TMP40|COPY_TMP40_TO_REM32|MASK_REM32|BUILD_DEN32)\b/.test(asmBody);
  const usesFp5FormatExact = /\b(?:AMY_FP5_TO_ASCII16|AMY_PRINT_FP5_AT)\b/.test(asmBody);
  const usesFp5Mul = /\bAMY_FP5_MUL_FPA1_FPA2\b/.test(asmBody);
  const usesFp5Div = /\bAMY_FP5_DIV_FPA1_FPA2\b/.test(asmBody);
  const usesFp5Sqrt = /\bAMY_FP5_SQRT_MEM\b/.test(asmBody);
  const usesFp5Trans = /\bAMY_FP5_(?:LOG_MEM|EXP_MEM)\b/.test(asmBody);
  const usesFormatWord   = /\bAMY_U16_TO_ASCII5\b/.test(asmBody);
  const usesFormatU8_3   = /\bAMY_U8_TO_ASCII3\b/.test(asmBody);
  const usesFormatU8_1   = /\bAMY_U8_TO_ASCII1_MOD\b/.test(asmBody);
  const usesFormatU8_2   = /\bAMY_U8_TO_ASCII2\b/.test(asmBody);
  const usesFormatU8_2Mod = /\bAMY_U8_TO_ASCII2_MOD\b/.test(asmBody);
  const usesFormatI16    = /\bAMY_I16_TO_ASCII6\b/.test(asmBody);
  const usesFormatU32    = /\bAMY_U32_TO_ASCII10\b/.test(asmBody);
  const usesFormatI32    = /\bAMY_I32_TO_ASCII11\b/.test(asmBody);
  const usesFormatFx     = /\bAMY_(?:FX8_8_TO_ASCII6|SFX8_8_TO_ASCII7|FX8_8_FRAC_TO_HUNDREDTHS)\b/.test(asmBody);
  const usesFormatFx16   = /\bAMY_(?:FX16_16_TO_ASCII9|FX16_16_TO_ASCII11|FX16_16_FRAC_TO_HUNDREDTHS|FX16_16_FRAC_TO_TEN_THOUSANDTHS)\b/.test(asmBody);
  const usesFormatFp5    = /\bAMY_FP5_TO_ASCII16\b/.test(asmBody);
  const usesVramUpload   = /\bAMY_VRAM_(?:BEGIN|END)\b/.test(asmBody);
  const usesRawMode2     = /\bAMY_SET_GRAPHICS_MODE2_RAW\b/.test(asmBody);
  const usesSpriteUpdate = /\bAMY_UPDATE_SPRITES(?:_PARTIAL|_FLICKER)?\b/.test(asmBody)
    // The words alone (a raw statement, a comment) must not pull the guard release routine
    // into a program that has no guard state: the source scan decides, as for the RAM cell.
    || (/\bupdate\s+sprites\b/i.test(sourceText) && inferAmyMemoryCapabilities(sourceText, sourceHintsTinySound).needsVdpGuardPending);
  const usesCompareU32   = /\bAMY_CMP_U32_MEM\b/.test(asmBody);
  const usesCompareS32   = /\bAMY_CMP_S32_MEM\b/.test(asmBody);
  const usesCompareSmall = /\bAMY_(?:CMP_U8|CMP_S8|CMP_U16|CMP_S16)\b/.test(asmBody);
  // Resolve dependencies
  const needsFormatWord = usesFormatWord || usesFormatI16 || usesFormatFx16 || usesFormatFp5 || usesFp5FormatExact;     // i16/fx16/fp5 exact format call AMY_U16_TO_ASCII5
  const needsFormatU8_3 = usesFormatU8_3 || usesFormatFx;
  const needsFormatU8_2 = usesFormatU8_2 || usesFormatFx || usesFormatFx16;
  const needsFormatU32  = usesFormatU32 || usesFormatI32;      // i32 format call U32_TO_ASCII10
  const needsCompareU32 = usesCompareU32 || needsFormatU32;    // format_u32 calls CMP_U32_MEM
  const needsU32Copy    = usesU32Copy || needsFormatU32;         // format_u32/i32/fp5 call AMY_U32_COPY
  const needsU32Inc     = usesU32Inc || usesFormatI32;           // format_i32 calls AMY_U32_INC
  const needsU32Sub     = usesU32Sub || needsFormatU32;          // format_u32/i32/fp5 call AMY_U32_SUB
  // Emit in dependency order (u32/compare before format)
  if (usesVramUpload) resolved.add("src/alexis_lib/coleco_vram_upload.asm");
  if (usesRawMode2) resolved.add("src/alexis_lib/coleco_vdp_mode2_raw.asm");
  if (usesSpriteUpdate || [...resolved].some((path) => /coleco_sprite_(?:table|partial)\.asm$/i.test(path))) {
    resolved.add("src/alexis_lib/coleco_vdp_guard.asm");
  }
  if (usesRandomU8)    resolved.add("src/alexis_lib/coleco_random.asm");
  if (usesSqrt)         resolved.add("src/alexis_lib/coleco_math_sqrt.asm");
  if (usesU32Zero || usesFx16Div || usesFx16Sqrt || usesFormatFx16) resolved.add("src/alexis_lib/coleco_math_u32_zero.asm");
  if (usesFx16Sqrt)         resolved.add("src/alexis_lib/coleco_math_sqrt.asm");
  if (needsU32Copy || usesFormatFx16) resolved.add("src/alexis_lib/coleco_math_u32_copy.asm");
  if (needsU32Inc || usesFx16Div || usesFormatFx16 || usesFp5Div) resolved.add("src/alexis_lib/coleco_math_u32_inc.asm");
  if (usesU32Add || usesFx16Core || usesFx16Mult || usesFormatFx16) resolved.add("src/alexis_lib/coleco_math_u32_add.asm");
  if (usesU32Mul) resolved.add("src/alexis_lib/coleco_math_u32_mul.asm");
  if (needsU32Sub || usesFx16Core || usesFormatFx16 || usesU32Div) resolved.add("src/alexis_lib/coleco_math_u32_sub.asm");
  if (usesU32Div || usesFxDiv || usesUfxDiv) resolved.add("src/alexis_lib/coleco_math_u32_div.asm");
  if (usesU16Div) resolved.add("src/alexis_lib/coleco_math_u16_div.asm");
  if (usesCompareSmall) resolved.add("src/alexis_lib/coleco_math_compare_small.asm");
  if (needsCompareU32 || usesFx16Div || usesFormatFx16) resolved.add("src/alexis_lib/coleco_math_compare_u32.asm");
  if (usesCompareS32)   resolved.add("src/alexis_lib/coleco_math_compare_s32.asm");
  if (usesFx)           resolved.add("src/alexis_lib/coleco_math_fx.asm");
  if (usesFxMul)        resolved.add("src/alexis_lib/coleco_math_fx_mul.asm");
  if (usesFxDiv)        resolved.add("src/alexis_lib/coleco_math_fx_div.asm");
  if (usesUfxMul)       resolved.add("src/alexis_lib/coleco_math_ufx_mul.asm");
  if (usesUfxDiv)       resolved.add("src/alexis_lib/coleco_math_ufx_div.asm");
  if (usesFx16Core || usesFx16Mult || usesFx16Div || usesFx16Sqrt || usesFx16Random || usesFormatFx16) resolved.add("src/alexis_lib/coleco_math_fx16_core.asm");
  if (usesFx16MulHelpers || usesFx16Mult || usesFormatFx16) resolved.add("src/alexis_lib/coleco_math_fx16_mul_helpers.asm");
  if (usesFx16Mult) resolved.add("src/alexis_lib/coleco_math_fx16_mult.asm");
  if (usesFx16Div) resolved.add("src/alexis_lib/coleco_math_fx16_div.asm");
  if (usesFx16Sqrt) resolved.add("src/alexis_lib/coleco_math_fx16_sqrt.asm");
  if (usesFx16Random) resolved.add("src/alexis_lib/coleco_math_fx16_random.asm");
  if (usesFp5Core || usesFp5BasicArith || usesFp5Bridge || usesFp5FormatHelpers || usesFp5FormatExact || usesFp5Mul || usesFp5Div || usesFp5Sqrt || usesFp5Trans) resolved.add("src/alexis_lib/coleco_math_fp5_core.asm");
  if (usesFp5Random)    resolved.add("src/alexis_lib/coleco_math_fp5_random.asm");
  if (usesFp5BasicArith || usesFp5Bridge || usesFp5FormatExact || usesFp5Trans) resolved.add("src/alexis_lib/coleco_math_fp5_basic_arith.asm");
  if (usesFp5Bridge || usesFp5FormatExact) resolved.add("src/alexis_lib/coleco_math_fp5_bridge.asm");
  if (usesFp5FormatHelpers || usesFp5Div) resolved.add("src/alexis_lib/coleco_math_fp5_format_helpers.asm");
  if (usesFp5FormatExact) resolved.add("src/alexis_lib/coleco_math_fp5_format_exact.asm");
  if (usesFp5Mul || usesFp5Trans) resolved.add("src/alexis_lib/coleco_math_fp5_mul.asm");
  if (usesFp5Mul || usesFp5Div || usesFp5Sqrt || usesFp5Trans) resolved.add("src/alexis_lib/coleco_math_fp5_div64.asm");
  if (usesFp5Div) resolved.add("src/alexis_lib/coleco_math_fp5_div.asm");
  if (usesFp5Sqrt) resolved.add("src/alexis_lib/coleco_math_fp5_sqrt.asm");
  if (usesFp5Trans) resolved.add("src/alexis_lib/coleco_math_fp5_trans.asm");
  if (needsFormatWord)  resolved.add("src/alexis_lib/coleco_math_format.asm");
  if (needsFormatU8_3)  resolved.add("src/alexis_lib/coleco_math_format_u8.asm");
  if (usesFormatU8_1)   resolved.add("src/alexis_lib/coleco_math_format_u8_1.asm");
  if (needsFormatU8_2)  resolved.add("src/alexis_lib/coleco_math_format_u8_2.asm");
  if (usesFormatU8_2Mod) {
    resolved.add("src/alexis_lib/coleco_math_format_u8_2.asm");
    resolved.add("src/alexis_lib/coleco_math_format_u8_2_mod.asm");
  }
  if (usesFormatI16)    resolved.add("src/alexis_lib/coleco_math_format_i16.asm");
  if (needsFormatU32)   resolved.add("src/alexis_lib/coleco_math_format_u32.asm");
  if (usesFormatI32)    resolved.add("src/alexis_lib/coleco_math_format_i32.asm");
  if (usesFormatFx)     resolved.add("src/alexis_lib/coleco_math_format_fx.asm");
  if (usesFormatFx16)   resolved.add("src/alexis_lib/coleco_math_format_fx16.asm");
  return [...resolved];
}

function dedupeCoveredLibraryIncludes(paths) {
  const normalized = [...new Set((paths || []).map(normalizeAsmIncludePath))];
  const selected = new Set(normalized);
  const catalog = getSplitLibraryCatalog();
  const coveredChildren = new Set();

  for (const [umbrellaPath, modules] of Object.entries(catalog)) {
    const umbrella = normalizeAsmIncludePath(umbrellaPath);
    if (!selected.has(umbrella)) continue;
    for (const module of modules) {
      coveredChildren.add(normalizeAsmIncludePath(module.path));
    }
  }

  return normalized.filter((path) => !coveredChildren.has(path));
}

function expandCoveredLibrarySourcePaths(paths) {
  const normalized = [...new Set((paths || []).map(normalizeAsmIncludePath))];
  const expanded = new Set(normalized);
  const catalog = getSplitLibraryCatalog();

  for (const path of normalized) {
    const modules = catalog[path];
    if (!modules) continue;
    for (const module of modules) {
      expanded.add(normalizeAsmIncludePath(module.path));
    }
  }

  return [...expanded];
}

export function normalizeAsmIncludePath(path) {
  return path.replace(/\\/g, "/");
}

function decodeProjectFileBytes(projectFile) {
  const base64 = typeof projectFile?.base64 === "string" ? projectFile.base64 : "";
  if (!base64) return new Uint8Array();
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function formatInlineDbLines(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = Array.from(bytes.slice(i, i + 16), (value) =>
      `$${value.toString(16).toUpperCase().padStart(2, "0")}`
    );
    lines.push(`    db ${chunk.join(",")}`);
  }
  if (!lines.length) lines.push("    db $00");
  return lines;
}

function decodeProjectTextForDependencyScan(projectFile) {
  const normalizedPath = normalizeAsmIncludePath(projectFile?.path || "");
  if (!/\.(?:asm|inc)$/i.test(normalizedPath)) return "";
  const bytes = decodeProjectFileBytes(projectFile);
  if (!bytes.length) return "";
  return Array.from(bytes, (value) => String.fromCharCode(value & 0xFF)).join("");
}

function collectProjectAsmTextForDependencyScan(project, entryText = project.sourceText || "", resolveInclude = null) {
  const filesByPath = new Map();
  for (const file of project.projectFiles || []) {
    const normalized = normalizeAsmIncludePath(file?.path || "").replace(/^@project\//i, "");
    if (normalized) filesByPath.set(normalized.toLowerCase(), file);
  }
  const collected = [];
  const visited = new Set();
  const pendingTexts = [String(entryText || "")];
  while (pendingTexts.length) {
    const text = pendingTexts.pop();
    for (const match of text.matchAll(/\binclude\s+["']@project\/([^"']+)["']/gi)) {
      const normalized = normalizeAsmIncludePath(match[1]).replace(/^@project\//i, "");
      const key = normalized.toLowerCase();
      if (visited.has(key)) continue;
      visited.add(key);
      const dependencyText = decodeProjectTextForDependencyScan(filesByPath.get(key)) ||
        resolveInclude?.(`@project/${normalized}`);
      if (!dependencyText) continue;
      collected.push(dependencyText);
      pendingTexts.push(dependencyText);
    }
  }
  return collected.join("\n");
}

function buildLegacyInitInstructions(caps) {
  const lines = [];
  const runtimeMap = buildColecoLegacyRuntimeMap({
    ...caps,
    needsSoundState: caps.needsSoundState || caps.needsSound || caps.needsMusic
  });
  // With an owned NMI handler ('on nmi ... raw') nothing generated reads
  // NO_NMI, VDP_STATUS or NMI_FLAG on its own: when those three cells are the
  // whole runtime state, they need no start-up code at all.
  const ownedNmi = !!caps.machineRuntime?.rawNmi;
  if (runtimeMap.addresses.no_nmi) {
    // The sprite count and the 32-entry shadow table sit right after the low runtime state.
    // They are cleared with it (no extra ROM byte): otherwise `update sprites` uploads power-on
    // RAM for every entry below the count that the program has not set yet.
    // This is runtime state, not program variables: 'startup skip ram' does not skip it.
    const spriteShadowSize = caps.usesSpriteShadow &&
      runtimeMap.addresses.sprite_count === runtimeMap.lowRuntimeEnd ? 0x81 : 0;
    const clearSize = runtimeMap.lowRuntimeEnd + spriteShadowSize - runtimeMap.addresses.no_nmi;
    // (The frame counter and Tiny Sound set-up below rely on A = 0 from this block.)
    if (clearSize > 0 && !(ownedNmi && clearSize === 3 && !caps.needsFrameCounter && !caps.needsTinySound)) {
    lines.push("        xor a");
    lines.push("        ld hl,NO_NMI");
    lines.push("        ld de,NO_NMI+1");
    lines.push(`        ld bc,$${(clearSize - 1).toString(16).toUpperCase().padStart(4, "0")}`);
    lines.push("        ld (hl),a");
    lines.push("        ldir");
    }
    if (caps.needsFrameCounter) {
      lines.push("        ld hl,AMY_FRAME_COUNTER");
      lines.push("        ld (hl),a");
      lines.push("        inc hl");
      lines.push("        ld (hl),a");
    }
    if (caps.needsTinySound) {
      lines.push("        ld hl,AMY_TINYSOUND_SLOT_1");
      lines.push("        ld de,AMY_TINYSOUND_SLOT_1+1");
      lines.push("        ld bc,$001F");
      lines.push("        ld (hl),a");
      lines.push("        ldir");
    }
    if (caps.needsMusic) {
      lines.push("        ld hl,AMY_NO_MUSIC_TRACK");
      lines.push("        ld de,AMY_MUSIC_POINTER");
      lines.push("        ld a,l");
      lines.push("        ld (de),a");
      lines.push("        inc de");
      lines.push("        ld a,h");
      lines.push("        ld (de),a");
    }
    if (caps.needsRandomSeed) {
      lines.push("        ld hl,$0033");
      lines.push("        ld ($73C8),hl");
    }
    if (caps.needsSound) {
      lines.push("        ld a,6");
      lines.push("        ld hl,AMY_SOUND_AREA_COUNT");
      lines.push("        ld (hl),a");
      lines.push("        ld hl,AMY_SOUND_TABLE_DUMMY");
      lines.push("        ld de,AMY_SOUND_TABLE_POINTER");
      lines.push("        ld a,l");
      lines.push("        ld (de),a");
      lines.push("        inc de");
      lines.push("        ld a,h");
      lines.push("        ld (de),a");
    }
    if (caps.needsNmi && !ownedNmi) {
      // Keep the VBlank hook disabled until user RAM has been cleared and
      // generated initializers have run. The NMI handler still reads VDP
      // status, but it must not call user code against dirty RAM.
      lines.push("        ld a,1");
      lines.push("        ld (NO_NMI),a");
    }
  }
  if (caps.needsSound) {
    lines.push("        ld b,6");
    lines.push("        call SET_SOUND_TABLE");
  }
  return lines;
}

function injectSystemInitInline(asmBody, caps) {
  const lines = asmBody.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === "Start:");
  if (startIndex === -1) return asmBody;
  lines.splice(startIndex + 1, 0, ...buildLegacyInitInstructions(caps));
  return lines.join("\n");
}

function injectNativeEosInitInline(asmBody, capabilities = {}) {
  const lines = String(asmBody || "").split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === "Start:");
  if (startIndex === -1) return asmBody;
  const init = [
    "        di",
    "        ld sp,$2FF0",
    "; Keep VDP NMI disabled until the native handler and Amy state are ready.",
    "        ld a,(VDP_R1_SHADOW)",
    "        and $DF",
    "        ld (VDP_R1_SHADOW),a",
    "        ld c,a",
    "        ld b,1",
    "        call WRITE_REGISTER"
  ];
  if (capabilities.needsNmi) {
    init.push(
      "; MIOC $01 maps writable low RAM and the resident $C800 program together.",
      "        ld a,$C3",
      "        ld ($0066),a",
      "        ld hl,AMY_EOS_NMI",
      "        ld ($0067),hl"
    );
  }
  if (capabilities.needsGraphicsTablePointers) {
    init.push(
      "        ld hl,VRAM_PATTERN",
      "        ld (VDP_PATTERN_SHADOW),hl",
      "        ld hl,VRAM_COLOR",
      "        ld (VDP_COLOR_SHADOW),hl"
    );
  }
  if (capabilities.needsAmyTimers || capabilities.needsUserFrameHook || capabilities.needsFrameCounter || capabilities.needsSound || capabilities.needsTinySound) {
    init.push("        xor a", "        ld (AMY_EOS_FRAME_BUSY),a");
  }
  if (capabilities.needsTinySound) {
    init.push(
      "        xor a",
      "        ld hl,AMY_TINYSOUND_SLOT_1",
      "        ld de,AMY_TINYSOUND_SLOT_1+1",
      "        ld bc,$000F",
      "        ld (hl),a",
      "        ldir",
      "        ld hl,AMY_TINYSOUND_SLOT_2",
      "        ld de,AMY_TINYSOUND_SLOT_2+1",
      "        ld bc,$000F",
      "        ld (hl),a",
      "        ldir"
    );
  }
  lines.splice(startIndex + 1, 0, ...init);
  return lines.join("\n");
}

function relocateNativeEosRamReferences(text, capabilities = {}) {
  const replacements = new Map([
    ["$7000", "$2000"],
    ["$7087", "$202E"],
    ["$7091", "$2030"],
    ["$7092", "$2031"],
    ["$73BA", "$23BA"],
    ["$73EB", "$FE58"],
    ["$73EC", "$FE59"],
    ["$73C4", "$FD62"],
    ["$73F4", "$FD66"],
    ["$73F6", "$FD68"],
    ["$73F8", "$FD6A"],
    ["$73FA", "$FD6C"]
  ]);
  const relocated = String(text || "").replace(/\$[0-9A-F]{4}/gi, (value) => {
    const address = Number.parseInt(value.slice(1), 16);
    const soundAreaOffset = address - 0x702B;
    if (soundAreaOffset >= 0 && soundAreaOffset % 10 === 0 && soundAreaOffset < 32 * 10) {
      return `$${(0x3000 + soundAreaOffset).toString(16).toUpperCase().padStart(4, "0")}`;
    }
    return replacements.get(value.toUpperCase()) || value;
  });
  return adaptNativeEosVramRuntime(relocated, capabilities);
}

function adaptNativeEosVramRuntime(text, capabilities = {}) {
  const replaceRoutine = (source, label, body) => source.replace(
    new RegExp(`^${label}:\\r?\\n[\\s\\S]*?(?=\\r?\\n\\r?\\n|(?![\\s\\S]))`, "m"),
    `${label}:\n${body.join("\n")}`
  );
  let adapted = String(text || "");
  adapted = replaceRoutine(adapted, "AMY_DISABLE_NMI", [
    "    ld a,(VDP_R1_SHADOW)",
    "    and $DF",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    ld b,1",
    "    jp WRITE_REGISTER"
  ]);
  adapted = replaceRoutine(adapted, "AMY_ENABLE_NMI", [
    "    ld a,(VDP_R1_SHADOW)",
    "    or $20",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    ld b,1",
    "    jp WRITE_REGISTER"
  ]);
  adapted = replaceRoutine(adapted, "AMY_SCREEN_ON_NMI", [
    "    ld a,(VDP_R1_SHADOW)",
    "    or $60",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    ld b,1",
    "    jp WRITE_REGISTER"
  ]);
  adapted = replaceRoutine(adapted, "AMY_COPY_BYTES_TO_VRAM", [
    "    jp WRITE_VRAM"
  ]);
  adapted = replaceRoutine(adapted, "AMY_GET_VRAM", [
    "    jp READ_VRAM"
  ]);
  adapted = replaceRoutine(adapted, "AMY_VPOKE", [
    "    ld (AMY_BUFFER32),a",
    "    ex de,hl",
    "    ld hl,AMY_BUFFER32",
    "    ld bc,1",
    "    jp WRITE_VRAM"
  ]);
  adapted = replaceRoutine(adapted, "AMY_VPEEK", [
    "    ex de,hl",
    "    ld hl,AMY_BUFFER32",
    "    ld bc,1",
    "    call READ_VRAM",
    "    ld a,(AMY_BUFFER32)",
    "    ret"
  ]);
  adapted = replaceRoutine(adapted, "AMY_PAUSE_PRESS_RELEASE_BLANK", [
    "    ld e,a                   ; controller selector",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $40",
    "    ld d,a                   ; original display-enable bit",
    "    ld b,0                   ; nonzero after CRT blanking",
    "AMY_EOS_PAUSE_INITIAL_RELEASE:",
    "    call AMY_EOS_PAUSE_FRAME",
    "    call AMY_EOS_PAUSE_READ_ACTIONS",
    "    or a",
    "    jr nz,AMY_EOS_PAUSE_INITIAL_RELEASE",
    "AMY_EOS_PAUSE_FRESH_PRESS:",
    "    call AMY_EOS_PAUSE_FRAME",
    "    call AMY_EOS_PAUSE_READ_ACTIONS",
    "    or a",
    "    jr nz,AMY_EOS_PAUSE_GOT_PRESS",
    "    ld a,h",
    "    or l",
    "    jr z,AMY_EOS_PAUSE_FRESH_PRESS",
    "    dec hl",
    "    ld a,h",
    "    or l",
    "    jr nz,AMY_EOS_PAUSE_FRESH_PRESS",
    "    call AMY_EOS_PAUSE_BLANK_DISPLAY",
    "    ld b,1",
    "    jr AMY_EOS_PAUSE_FRESH_PRESS",
    "AMY_EOS_PAUSE_GOT_PRESS:",
    "    ld a,b",
    "    or a",
    "    jr z,AMY_EOS_PAUSE_FINAL_RELEASE",
    "    call AMY_EOS_PAUSE_RESTORE_DISPLAY",
    "AMY_EOS_PAUSE_WAKE_RELEASE:",
    "    call AMY_EOS_PAUSE_FRAME",
    "    call AMY_EOS_PAUSE_READ_ACTIONS",
    "    or a",
    "    jr nz,AMY_EOS_PAUSE_WAKE_RELEASE",
    "    jr AMY_EOS_PAUSE_FRESH_PRESS",
    "AMY_EOS_PAUSE_FINAL_RELEASE:",
    "    call AMY_EOS_PAUSE_FRAME",
    "    call AMY_EOS_PAUSE_READ_ACTIONS",
    "    or a",
    "    jr nz,AMY_EOS_PAUSE_FINAL_RELEASE",
    "    ld a,b",
    "    or a",
    "    ret z",
    "AMY_EOS_PAUSE_RESTORE_DISPLAY:",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $BF",
    "    or d",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    push bc",
    "    ld b,1",
    "    call WRITE_REGISTER",
    "    ld a,(AMY_VDP_R7_SHADOW)",
    "    ld c,a",
    "    ld b,7",
    "    call WRITE_REGISTER",
    "    pop bc",
    "    ld b,0",
    "    ret",
    "AMY_EOS_PAUSE_BLANK_DISPLAY:",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $BF",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    push bc",
    "    ld b,1",
    "    call WRITE_REGISTER",
    "    ld c,$01",
    "    ld b,7",
    "    call WRITE_REGISTER",
    "    pop bc",
    "    ret",
    "AMY_EOS_PAUSE_FRAME:",
    "    push bc",
    "    push de",
    "    push hl",
    "    ld hl,1",
    "    call AMY_WAIT_FRAMES_SAFE",
    "    call AMY_EOS_POLL_CONTROLLERS",
    "    pop hl",
    "    pop de",
    "    pop bc",
    "    ret",
    "AMY_EOS_PAUSE_READ_ACTIONS:",
    "    ld a,e",
    "    or a",
    "    jr z,AMY_EOS_PAUSE_READ_BOTH",
    "    dec a",
    "    jr z,AMY_EOS_PAUSE_READ_ONE",
    "    ld a,(JOYPAD_2)",
    "    and $F0",
    "    ret",
    "AMY_EOS_PAUSE_READ_ONE:",
    "    ld a,(JOYPAD_1)",
    "    and $F0",
    "    ret",
    "AMY_EOS_PAUSE_READ_BOTH:",
    "    ld a,(JOYPAD_1)",
    "    and $F0",
    "    ld c,a",
    "    ld a,(JOYPAD_2)",
    "    and $F0",
    "    or c",
    "    ret"
  ]);
  adapted = replaceRoutine(adapted, "AMY_SLEEP_SERVICE", [
    "    ld e,a                   ; controller selector",
    "    call AMY_EOS_SLEEP_READ_INPUTS",
    "    or a",
    "    jr nz,AMY_EOS_SLEEP_RESET",
    "    ld b,h",
    "    ld c,l                   ; native ADAM uses the NTSC timeout",
    "    ld hl,(AMY_SLEEP_IDLE_TICKS)",
    "    inc hl",
    "    ld (AMY_SLEEP_IDLE_TICKS),hl",
    "    or a",
    "    sbc hl,bc",
    "    ret c",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $40",
    "    ld d,a",
    "    call AMY_EOS_PAUSE_BLANK_DISPLAY",
    "AMY_EOS_SLEEP_WAIT_INPUT:",
    "    call AMY_EOS_PAUSE_FRAME",
    "    call AMY_EOS_SLEEP_READ_INPUTS",
    "    or a",
    "    jr z,AMY_EOS_SLEEP_WAIT_INPUT",
    "    call AMY_EOS_PAUSE_RESTORE_DISPLAY",
    "AMY_EOS_SLEEP_WAIT_RELEASE:",
    "    call AMY_EOS_PAUSE_FRAME",
    "    call AMY_EOS_SLEEP_READ_INPUTS",
    "    or a",
    "    jr nz,AMY_EOS_SLEEP_WAIT_RELEASE",
    "AMY_EOS_SLEEP_RESET:",
    "    xor a",
    "    ld (AMY_SLEEP_IDLE_TICKS),a",
    "    ld (AMY_SLEEP_IDLE_TICKS+1),a",
    "    ret",
    "AMY_EOS_SLEEP_READ_INPUTS:",
    "    ld a,e",
    "    or a",
    "    jr z,AMY_EOS_SLEEP_READ_BOTH",
    "    dec a",
    "    jr z,AMY_EOS_SLEEP_READ_ONE",
    "    ld a,(JOYPAD_2)",
    "    or a",
    "    ret nz",
    "    ld a,(KEYPAD_2)",
    "    inc a",
    "    ret",
    "AMY_EOS_SLEEP_READ_ONE:",
    "    ld a,(JOYPAD_1)",
    "    or a",
    "    ret nz",
    "    ld a,(KEYPAD_1)",
    "    inc a",
    "    ret",
    "AMY_EOS_SLEEP_READ_BOTH:",
    "    ld a,(JOYPAD_1)",
    "    ld c,a",
    "    ld a,(JOYPAD_2)",
    "    or c",
    "    ret nz",
    "    ld a,(KEYPAD_1)",
    "    inc a",
    "    ret nz",
    "    ld a,(KEYPAD_2)",
    "    inc a",
    "    ret"
  ]);
  adapted = replaceRoutine(adapted, "AMY_CHOICE_KEYPAD_RANGE_BLANK", [
    "    ld e,a                   ; keypad selector",
    "    ld (AMY_SLEEP_IDLE_TICKS),hl ; preserve the native timeout",
    "    xor a",
    "    ld (AMY_BUFFER32),a       ; display-blanked flag",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $40",
    "    ld d,a                   ; original display-enable bit",
    "AMY_EOS_CHOICE_KEYPAD_INITIAL_RELEASE:",
    "    call AMY_EOS_CHOICE_KEYPAD_FRAME",
    "    call AMY_EOS_CHOICE_KEYPAD_READ",
    "    cp $FF",
    "    jr nz,AMY_EOS_CHOICE_KEYPAD_INITIAL_RELEASE",
    "    ld hl,(AMY_SLEEP_IDLE_TICKS)",
    "AMY_EOS_CHOICE_KEYPAD_WAIT:",
    "    call AMY_EOS_CHOICE_KEYPAD_FRAME",
    "    call AMY_EOS_CHOICE_KEYPAD_READ",
    "    cp b",
    "    jr c,AMY_EOS_CHOICE_KEYPAD_IDLE",
    "    cp c",
    "    jr z,AMY_EOS_CHOICE_KEYPAD_TAKE",
    "    jr c,AMY_EOS_CHOICE_KEYPAD_TAKE",
    "AMY_EOS_CHOICE_KEYPAD_IDLE:",
    "    ld a,h",
    "    or l",
    "    jr z,AMY_EOS_CHOICE_KEYPAD_WAIT",
    "    dec hl",
    "    ld a,h",
    "    or l",
    "    jr nz,AMY_EOS_CHOICE_KEYPAD_WAIT",
    "    call AMY_EOS_CHOICE_KEYPAD_BLANK_DISPLAY",
    "    ld a,1",
    "    ld (AMY_BUFFER32),a",
    "AMY_EOS_CHOICE_KEYPAD_WAKE:",
    "    call AMY_EOS_CHOICE_KEYPAD_FRAME",
    "    call AMY_EOS_CHOICE_KEYPAD_READ",
    "    cp $FF",
    "    jr z,AMY_EOS_CHOICE_KEYPAD_WAKE",
    "    call AMY_EOS_CHOICE_KEYPAD_RESTORE_DISPLAY",
    "AMY_EOS_CHOICE_KEYPAD_WAKE_RELEASE:",
    "    call AMY_EOS_CHOICE_KEYPAD_FRAME",
    "    call AMY_EOS_CHOICE_KEYPAD_READ",
    "    cp $FF",
    "    jr nz,AMY_EOS_CHOICE_KEYPAD_WAKE_RELEASE",
    "    xor a",
    "    ld (AMY_BUFFER32),a",
    "    ld hl,(AMY_SLEEP_IDLE_TICKS)",
    "    jr AMY_EOS_CHOICE_KEYPAD_WAIT",
    "AMY_EOS_CHOICE_KEYPAD_TAKE:",
    "    ld (AMY_BUFFER32+1),a",
    "AMY_EOS_CHOICE_KEYPAD_FINAL_RELEASE:",
    "    call AMY_EOS_CHOICE_KEYPAD_FRAME",
    "    call AMY_EOS_CHOICE_KEYPAD_READ",
    "    cp $FF",
    "    jr nz,AMY_EOS_CHOICE_KEYPAD_FINAL_RELEASE",
    "    ld a,(AMY_BUFFER32)",
    "    or a",
    "    call nz,AMY_EOS_CHOICE_KEYPAD_RESTORE_DISPLAY",
    "    ld a,(AMY_BUFFER32+1)",
    "    ret",
    "AMY_EOS_CHOICE_KEYPAD_READ:",
    "    ld a,e",
    "    or a",
    "    jr z,AMY_EOS_CHOICE_KEYPAD_READ_BOTH",
    "    dec a",
    "    jr z,AMY_EOS_CHOICE_KEYPAD_READ_ONE",
    "    ld a,(KEYPAD_2)",
    "    ret",
    "AMY_EOS_CHOICE_KEYPAD_READ_ONE:",
    "    ld a,(KEYPAD_1)",
    "    ret",
    "AMY_EOS_CHOICE_KEYPAD_READ_BOTH:",
    "    ld a,(KEYPAD_1)",
    "    cp $FF",
    "    ret nz",
    "    ld a,(KEYPAD_2)",
    "    ret",
    "AMY_EOS_CHOICE_KEYPAD_FRAME:",
    "    push bc",
    "    push de",
    "    push hl",
    ...(capabilities.usesScreenOnNmi
      ? ["    halt"]
      : [
          "    call READ_REGISTER",
          "AMY_EOS_CHOICE_KEYPAD_FRAME_WAIT:",
          "    call READ_REGISTER",
          "    rlca",
          "    jr nc,AMY_EOS_CHOICE_KEYPAD_FRAME_WAIT"
        ]),
    ...(!capabilities.needsNmi && (capabilities.needsAmyTimers || capabilities.needsUserFrameHook || capabilities.needsFrameCounter || capabilities.needsSound || capabilities.needsTinySound) ? ["    call AMY_EOS_FRAME_TICK"] : []),
    "    call AMY_EOS_POLL_CONTROLLERS",
    "    pop hl",
    "    pop de",
    "    pop bc",
    "    ret",
    "AMY_EOS_CHOICE_KEYPAD_BLANK_DISPLAY:",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $BF",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    push bc",
    "    ld b,1",
    "    call WRITE_REGISTER",
    "    ld c,$01",
    "    ld b,7",
    "    call WRITE_REGISTER",
    "    pop bc",
    "    ret",
    "AMY_EOS_CHOICE_KEYPAD_RESTORE_DISPLAY:",
    "    ld a,(VDP_R1_SHADOW)",
    "    and $BF",
    "    or d",
    "    ld (VDP_R1_SHADOW),a",
    "    ld c,a",
    "    push bc",
    "    ld b,1",
    "    call WRITE_REGISTER",
    "    ld a,(AMY_VDP_R7_SHADOW)",
    "    ld c,a",
    "    ld b,7",
    "    call WRITE_REGISTER",
    "    pop bc",
    "    ret"
  ]);
  adapted = adapted.replace(
    /^AMY_WAIT_FRAMES_SAFE:\r?\n[\s\S]*?^\s*jr\s+AMY_WAIT_FRAMES_SAFE_NMI_OFF_CHECK\s*$/mi,
    (capabilities.usesScreenOnNmi
      ? ["AMY_WAIT_FRAMES_SAFE:",
          "    ld a,h",
          "    or l",
          "    ret z",
          "    ld d,h",
          "    ld e,l",
          "AMY_WAIT_FRAMES_SAFE_EOS_NEXT:",
          "    halt",
          "    dec de",
          "    ld a,d",
          "    or e",
          "    jr nz,AMY_WAIT_FRAMES_SAFE_EOS_NEXT",
          "    ret"]
      : ["AMY_WAIT_FRAMES_SAFE:",
          "    ld a,h",
          "    or l",
          "    ret z",
          "    ld d,h",
          "    ld e,l",
          "    call READ_REGISTER",
          "AMY_WAIT_FRAMES_SAFE_EOS_NEXT:",
          "    call READ_REGISTER",
          "    rlca",
          "    jr nc,AMY_WAIT_FRAMES_SAFE_EOS_NEXT",
          ...(capabilities.needsAmyTimers || capabilities.needsUserFrameHook || capabilities.needsFrameCounter || capabilities.needsSound || capabilities.needsTinySound ? ["    call AMY_EOS_FRAME_TICK"] : []),
          "    dec de",
          "    ld a,d",
          "    or e",
          "    jr nz,AMY_WAIT_FRAMES_SAFE_EOS_NEXT",
          "    ret"]).join("\n")
  );
  if (capabilities.needsTinySound) {
    adapted = adapted
      .replace(/\bcall\s+\$012F\b/gi, "call AMY_EOS_TINY_ATN_SWEEP")
      .replace(/\bjp\s+\$00FC\b/gi, "jp AMY_EOS_TINY_FREQ_SWEEP");
  }
  if (capabilities.needsMusic) {
    adapted = adapted.replace(/^\s*jp\s+\$0295\s*$/gim, "    ret");
  }
  return adapted;
}

function routeNativeEosControllerReads(text) {
  return String(text || "").replace(
    /^(\s*)ld\s+a,\((JOYPAD_[12]|KEYPAD_[12])\)\s*$/gim,
    "$1call AMY_EOS_POLL_CONTROLLERS\n$1ld a,($2)"
  );
}

function routeNativeEosFrameHalts(text, capabilities = {}) {
  if (capabilities.usesScreenOnNmi) return String(text || "");
  return String(text || "").replace(
    /^(\s*)halt\s*$/gim,
    "$1push hl\n$1ld hl,1\n$1call AMY_WAIT_FRAMES_SAFE\n$1pop hl"
  );
}

function routeNativeEosSpriteUpdates(text) {
  return String(text || "").replace(
    /^(\s*)call\s+AMY_UPDATE_SPRITES\s*$/gim,
    "$1call AMY_EOS_UPDATE_SPRITES"
  );
}

function routeNativeEosSpinnerReads(text) {
  return String(text || "")
    .replace(/^([ \t]*)call\s+AMY_ENABLE_SPINNER\s*$/gim, "$1call AMY_EOS_ENABLE_SPINNER")
    .replace(
      /^([ \t]*)di\s*\r?\n\s*ld\s+hl,(SPINNER_[12])\s*\r?\n\s*ld\s+a,\(hl\)\s*\r?\n\s*ld\s+\(hl\),0\s*\r?\n\s*ei\s*$/gim,
      "$1di\n$1xor a\n$1out ($C0),a\n$1call EOS_SPINNER\n$1out ($80),a\n$1ld hl,$2\n$1ld a,(hl)\n$1ld (hl),0"
    );
}

export function buildNativeEosPreamble(capabilities = {}) {
  const eos = (name) => `$${EOS_PUBLIC_VECTORS[name].toString(16).toUpperCase().padStart(4, "0")}`;
  const nativeRamLayout = getRamLayout("adam-eos-application", capabilities);
  const lines = [
    "; --- Native ADAM EOS boot program ---",
    "        org $C800",
    "        jp Start",
    "",
    "VRAM_PATTERN EQU $0000",
    "VRAM_NAME EQU $1800",
    "VRAM_SPR_ATTR EQU $1B00",
    "VRAM_COLOR EQU $2000",
    "VRAM_SPR_PAT EQU $3800",
    "_buffer32 EQU $2000",
    "AMY_BUFFER32 EQU _buffer32",
    "VDP_R1_SHADOW EQU $FD62",
    "VDP_SPR_ATTR_SHADOW EQU $FD64",
    "VDP_SPR_PAT_SHADOW EQU $FD66",
    "VDP_NAME_SHADOW EQU $FD68",
    "VDP_PATTERN_SHADOW EQU $FD6A",
    "VDP_COLOR_SHADOW EQU $FD6C",
    "VDP_DATA_PORT EQU $BE",
    "VDP_CTRL_PORT EQU $BF",
    "SGM_AY_REG_PORT EQU $50",
    "SGM_AY_WRITE_PORT EQU $51",
    "SGM_AY_READ_PORT EQU $52",
    `WRITE_VRAM EQU ${eos("WRITE_VRAM")}`,
    `READ_VRAM EQU ${eos("READ_VRAM")}`,
    `WRITE_REGISTER EQU ${eos("WRITE_REGISTER")}`,
    `READ_REGISTER EQU ${eos("READ_REGISTER")}`,
    `FILL_VRAM EQU ${eos("FILL_VRAM")}`,
    `INIT_TABLE EQU ${eos("INIT_TABLE")}`,
    `LOAD_ASCII EQU ${eos("LOAD_ASCII")}`,
    ""
  ];
  if (capabilities.needsNmi) {
    lines.push(
      "; Native EOS VDP owner. The loader leaves MIOC at $01, so both this",
      "; resident high-RAM handler and its writable $0066 vector stay mapped.",
      "AMY_EOS_NMI:",
      "        push af",
      "        in a,(VDP_CTRL_PORT)",
      ...(capabilities.needsAmyTimers || capabilities.needsUserFrameHook || capabilities.needsFrameCounter || capabilities.needsSound || capabilities.needsTinySound
        ? ["        call AMY_EOS_FRAME_TICK"]
        : []),
      "        pop af",
      "        retn",
      ""
    );
  }
  lines.push(
    "; D=row, E=column; return DE=row*32+column while preserving HL and BC.",
    "CALC_OFFSET:",
    "        ld a,e",
    "        ld e,d",
    "        ld d,0",
    "        sla e",
    "        rl d",
    "        sla e",
    "        rl d",
    "        sla e",
    "        rl d",
    "        sla e",
    "        rl d",
    "        sla e",
    "        rl d",
    "        add a,e",
    "        ld e,a",
    "        ret nc",
    "        inc d",
    "        ret",
    ""
  );
  if (nativeRamLayout.runtimeAddresses?.exomizerTable !== undefined) {
    lines.push(
      `AMY_EXOMIZER_TABLE EQU $${nativeRamLayout.runtimeAddresses.exomizerTable.toString(16).toUpperCase().padStart(4, "0")}`,
      ""
    );
  }
  if (nativeRamLayout.runtimeAddresses?.upkrProbs !== undefined) {
    lines.push(
      `AMY_UPKR_PROBS EQU $${nativeRamLayout.runtimeAddresses.upkrProbs.toString(16).toUpperCase().padStart(4, "0")}`,
      ""
    );
  }
  if (capabilities.needsBackdropShadow) {
    lines.push(
      "; Amy-owned VDP R7 shadow, outside EOS state and native user RAM.",
      "AMY_VDP_R7_SHADOW EQU $20E0",
      ""
    );
  }
  if (capabilities.needsSleepState) {
    lines.push(
      "; Native CRT/menu inactivity counter, outside EOS state and user RAM.",
      "AMY_SLEEP_IDLE_TICKS EQU $20A0",
      "; Link-only flag for unused OS7 pause-library paths; native waits poll EOS.",
      "NMI_FLAG EQU $20A2",
      ""
    );
  }
  if (capabilities.needsFrameCounter) {
    lines.push(
      "; Amy-owned cooperative frame counter, below native user RAM.",
      "AMY_FRAME_COUNTER EQU $20DD",
      ""
    );
  }
  if (capabilities.needsTinySound) {
    lines.push(
      "; Two 16-byte TinySound scheduler slots, outside EOS-owned state.",
      "AMY_TINYSOUND_SLOT_1 EQU $20B1",
      "AMY_TINYSOUND_SLOT_2 EQU $20E1",
      "",
      "; Native replacements for private OS-7 ATN_SWEEP ($012F) and FREQ_SWEEP ($00FC).",
      "AMY_EOS_TINY_DEC_LOW_NIBBLE:",
      "        xor a",
      "        rrd",
      "        sub 1",
      "        push af",
      "        rld",
      "        pop af",
      "        ret",
      "AMY_EOS_TINY_RELOAD_LOW_NIBBLE:",
      "        ld a,(hl)",
      "        and $F0",
      "        ld b,a",
      "        rrca",
      "        rrca",
      "        rrca",
      "        rrca",
      "        or b",
      "        ld (hl),a",
      "        ret",
      "AMY_EOS_TINY_ADD_SIGNED_PERIOD:",
      "        ld b,0",
      "        bit 7,a",
      "        jr z,AMY_EOS_TINY_ADD_SIGNED_READY",
      "        ld b,$FF",
      "AMY_EOS_TINY_ADD_SIGNED_READY:",
      "        add a,(hl)",
      "        ld (hl),a",
      "        inc hl",
      "        ld a,(hl)",
      "        adc a,b",
      "        ld (hl),a",
      "        dec hl",
      "        ret",
      "AMY_EOS_TINY_ATN_SWEEP:",
      "        ld a,(ix+8)",
      "        or a",
      "        ret z",
      "        push ix",
      "        pop hl",
      "        ld de,9",
      "        add hl,de",
      "        call AMY_EOS_TINY_DEC_LOW_NIBBLE",
      "        ret nz",
      "        call AMY_EOS_TINY_RELOAD_LOW_NIBBLE",
      "        dec hl",
      "        call AMY_EOS_TINY_DEC_LOW_NIBBLE",
      "        jr z,AMY_EOS_TINY_ATN_DISABLE",
      "        ld a,(hl)",
      "        and $F0",
      "        ld e,a",
      "        dec hl",
      "        dec hl",
      "        dec hl",
      "        dec hl",
      "        ld a,(hl)",
      "        and $F0",
      "        add a,e",
      "        ld e,a",
      "        ld a,(hl)",
      "        and $0F",
      "        or e",
      "        ld (hl),a",
      "        or $FF",
      "        ret",
      "AMY_EOS_TINY_ATN_DISABLE:",
      "        ld (hl),0",
      "        ret",
      "AMY_EOS_TINY_FREQ_SWEEP:",
      "        ld a,(ix+7)",
      "        or a",
      "        jr nz,AMY_EOS_TINY_FREQ_TWANG",
      "        ld a,(ix+5)",
      "        dec a",
      "        ret z",
      "        ld (ix+5),a",
      "        ret",
      "AMY_EOS_TINY_FREQ_TWANG:",
      "        push ix",
      "        pop hl",
      "        ld de,6",
      "        add hl,de",
      "        call AMY_EOS_TINY_DEC_LOW_NIBBLE",
      "        ret nz",
      "        call AMY_EOS_TINY_RELOAD_LOW_NIBBLE",
      "        dec hl",
      "        ld a,(hl)",
      "        dec a",
      "        ret z",
      "        ld (hl),a",
      "        dec hl",
      "        dec hl",
      "        ld a,(ix+7)",
      "        call AMY_EOS_TINY_ADD_SIGNED_PERIOD",
      "        inc hl",
      "        res 2,(hl)",
      "        or $FF",
      "        ret",
      ""
    );
  }
  if (capabilities.needsControllers) {
    lines.push(
      "EOS_CONTROLLER_TABLE EQU $2020",
      "JOYPAD_1 EQU $202A",
      "KEYPAD_1 EQU $202B",
      "JOYPAD_2 EQU $202C",
      "KEYPAD_2 EQU $202D",
      "",
      "; Poll both EOS controllers and translate its 2 x 5-byte table to Amy state.",
      "; EOS table order is opposite Amy/GearColeco controller numbering.",
      "AMY_EOS_POLL_CONTROLLERS:",
      "        push af",
      "        push bc",
      "        push de",
      "        push hl",
      "        push ix",
      "        ld ix,EOS_CONTROLLER_TABLE",
      "        ld a,3",
      `        call ${eos("POLLER")}`,
      "        ld hl,EOS_CONTROLLER_TABLE+5",
      "        ld de,JOYPAD_1",
      "        call AMY_EOS_TRANSLATE_CONTROLLER",
      "        ld hl,EOS_CONTROLLER_TABLE",
      "        ld de,JOYPAD_2",
      "        call AMY_EOS_TRANSLATE_CONTROLLER",
      "        pop ix",
      "        pop hl",
      "        pop de",
      "        pop bc",
      "        pop af",
      "        ret",
      "AMY_EOS_TRANSLATE_CONTROLLER:",
      "        ld a,(hl)",
      "        ld b,a",
      "        inc hl",
      "        ld a,(hl)",
      "        and $40",
      "        rlca",
      "        or b",
      "        ld b,a",
      "        inc hl",
      "        ld a,(hl)",
      "        and $40",
      "        or b",
      "        ld (de),a",
      "        inc de",
      "        inc hl",
      "        ld a,(hl)",
      "        cp $0F",
      "        jr nz,AMY_EOS_KEYPAD_READY",
      "        ld a,$FF",
      "AMY_EOS_KEYPAD_READY:",
      "        ld (de),a",
      "        ret",
      ""
    );
  }
  if (capabilities.needsSprites) {
    lines.push(
      "AMY_SPRITE_COUNT EQU $2030",
      "AMY_SPRITE_TABLE EQU $2031",
      `EOS_WR_SPR_ATTRIBUTE EQU ${eos("WR_SPR_ATTRIBUTE")}`,
      "",
      "; Upload Amy's logical sprite shadow through EOS in identity priority order.",
      "AMY_EOS_UPDATE_SPRITES:",
      "        ld hl,VRAM_SPR_ATTR",
      "        ld (VDP_SPR_ATTR_SHADOW),hl",
      "        ld a,(AMY_SPRITE_COUNT)",
      "        or a",
      "        jr z,AMY_EOS_UPDATE_SPRITES_TERMINATOR",
      "        ld b,a",
      "        ld hl,AMY_SPRITE_TABLE+3",
      "AMY_EOS_MASK_SPRITE_COLORS:",
      "        ld a,(hl)",
      "        and $8F",
      "        ld (hl),a",
      "        inc hl",
      "        inc hl",
      "        inc hl",
      "        inc hl",
      "        djnz AMY_EOS_MASK_SPRITE_COLORS",
      "        ld a,(AMY_SPRITE_COUNT)",
      "        ld de,AMY_SPRITE_TABLE",
      "        ld hl,AMY_EOS_SPRITE_ORDER_DATA",
      "        call EOS_WR_SPR_ATTRIBUTE",
      "AMY_EOS_UPDATE_SPRITES_TERMINATOR:",
      "        ld a,(AMY_SPRITE_COUNT)",
      "        add a,a",
      "        add a,a",
      "        ld l,a",
      "        ld h,$1B",
      "        ld a,l",
      "        out (VDP_CTRL_PORT),a",
      "        ld a,h",
      "        or $40",
      "        out (VDP_CTRL_PORT),a",
      "        ld a,$D0",
      "        out (VDP_DATA_PORT),a",
      "        ret",
      "AMY_EOS_SPRITE_ORDER_DATA:",
      "        db 0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15",
      "        db 16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31",
      ""
    );
  }
  if (capabilities.needsSpinner) {
    lines.push(
      "; Native Amy polls EOS spinner state cooperatively at $FE58/$FE59.",
      "SPINNER_ENABLED EQU $202E",
      "SPINNER_1 EQU $FE58",
      "SPINNER_2 EQU $FE59",
      `EOS_SPINNER EQU ${eos("SPINNER")}`,
      "AMY_EOS_ENABLE_SPINNER:",
      "        push af",
      "        di",
      "        or $FF",
      "        ld (SPINNER_ENABLED),a",
      "        pop af",
      "        ret",
      ""
    );
  }
  if (capabilities.needsSound) {
    lines.push(
      "AMY_SOUND_ENABLED EQU $20D0",
      "AMY_MUSIC_ENABLED EQU $20D1",
      "AMY_MUSIC_POINTER EQU $20D2",
      "AMY_MUSIC_COUNTER EQU $20D4",
      "AMY_SOUND_AREA_COUNT EQU $20D6",
      "AMY_SOUND_TABLE_POINTER EQU $20D7",
      "AMY_SCREEN_VIEW_POINTER EQU $20D9",
      "AMY_EOS_SOUND_AREAS EQU $3000",
      `SET_SOUND_TABLE EQU ${eos("SOUND_INIT")}`,
      `TURN_OFF_SOUND EQU ${eos("TURN_OFF_SOUND")}`,
      `PLAY_SOUND_SLOT EQU ${eos("PLAY_IT")}`,
      `PLAY_SOUNDS EQU ${eos("SOUNDS")}`,
      "UPDATE_SOUND_ADDR EQU AMY_EOS_SOUND_UPDATE_DONE",
      "AMY_EOS_SOUND_UPDATE_DONE:",
      "        ret",
      "AMY_SOUND_TABLE_DUMMY:",
      "        dw AMY_SOUND_DUMMY,$3000",
      "AMY_SOUND_DUMMY:",
      "        db $FF",
      ""
    );
    if (capabilities.needsMusic) {
      lines.push(
        "AMY_NO_MUSIC_TRACK:",
        "        dw 0",
        ""
      );
    }
  }
  if (capabilities.needsAmyTimers || capabilities.needsUserFrameHook || capabilities.needsFrameCounter || capabilities.needsSound || capabilities.needsTinySound) {
    lines.push(
      "AMY_EOS_FRAME_BUSY EQU $20DF",
      "AMY_EOS_FRAME_TICK:",
      "        ld a,(AMY_EOS_FRAME_BUSY)",
      "        or a",
      "        ret nz",
      "        inc a",
      "        ld (AMY_EOS_FRAME_BUSY),a",
      "        push af",
      "        push bc",
      "        push de",
      "        push hl",
      "        push ix",
      "        push iy",
      "        ex af,af'",
      "        push af",
      "        exx",
      "        push bc",
      "        push de",
      "        push hl"
    );
    if (capabilities.needsFrameCounter) {
      lines.push("        ld hl,AMY_FRAME_COUNTER", "        inc (hl)", "        jr nz,AMY_EOS_FRAME_COUNTER_DONE", "        inc hl", "        inc (hl)", "AMY_EOS_FRAME_COUNTER_DONE:");
    }
    if (capabilities.needsMusic) {
      lines.push(
        "        ld a,(AMY_MUSIC_ENABLED)",
        "        or a",
        "        jr z,AMY_EOS_FRAME_MUSIC_DONE",
        "        call AMY_UPDATE_MUSIC",
        "AMY_EOS_FRAME_MUSIC_DONE:"
      );
    }
    if (capabilities.needsSound) {
      lines.push(
        "        ld a,(AMY_SOUND_ENABLED)",
        "        or a",
        "        jr z,AMY_EOS_FRAME_SOUND_DONE",
        "        call PLAY_SOUNDS",
        "AMY_EOS_FRAME_SOUND_DONE:"
      );
    }
    if (capabilities.needsAmyTimers) emitAmyTimerUpdate(lines, capabilities.amyTimers);
    if (capabilities.needsUserFrameHook && capabilities.userFrameHookLabel) lines.push(`        call ${capabilities.userFrameHookLabel}`);
    lines.push(
      "        pop hl", "        pop de", "        pop bc", "        exx",
      "        pop af", "        ex af,af'", "        pop iy", "        pop ix",
      "        pop hl", "        pop de", "        pop bc", "        pop af",
      "        xor a", "        ld (AMY_EOS_FRAME_BUSY),a", "        ret", ""
    );
  }
  return lines;
}

function routeWaitsThroughJoypadEdgeCapture(asmBody, caps) {
  if (!caps.usesJoypadPressed1 && !caps.usesJoypadPressed2 && !caps.usesJoypadReleased1 && !caps.usesJoypadReleased2) return asmBody;
  return String(asmBody || "").replace(
    /^(\s*)call\s+AMY_WAIT_FRAMES_SAFE\s*$/gim,
    "$1call AMY_WAIT_FRAMES_WITH_PRESSED"
  );
}

function splitHeaderAndCodeIncludes(paths) {
  const headerIncludes = [];
  const codeIncludes = [];
  for (const path of paths) {
    const normalized = normalizeAsmIncludePath(path);
    if (/\.inc$/i.test(normalized)) headerIncludes.push(normalized);
    else codeIncludes.push(normalized);
  }
  return { headerIncludes, codeIncludes };
}

function stripAsmCommentsAndStrings(sourceText) {
  return String(sourceText || "").split(/\r?\n/)
    .map((line) => scanAsmLine(line, { maskQuoted: true }))
    .join("\n");
}

function inferRequiredCompressionIncludes(sourceText, assetDeclarations = []) {
  const codecToInclude = {
    amyz: "src/compression/amyz_vram.asm",
    amyzshared: "src/compression/amyzshared_vram.asm",
    amyzfast: "src/compression/amyzfast_vram.asm",
    amyzt: "src/compression/amyzt_vram.asm",
    zx0: "src/compression/zx0_vram.asm",
    zx1: "src/compression/zx1_vram.asm",
    zx2: "src/compression/zx2_vram.asm",
    aplib: "src/compression/aplib_vram.asm",
    megalz: "src/compression/megalz_vram.asm",
    exomizer: "src/compression/exomizer_vram.asm",
    msc1: "src/compression/msc1_vram.asm",
    zx7: "src/compression/zx7_vram.asm",
    dan1: "src/compression/dan1_vram.asm",
    dan2: "src/compression/dan2_vram.asm",
    dan3: "src/compression/dan3_vram.asm",
    mdkrle: "src/compression/mdkrle_vram.asm",
    rle: "src/compression/mdkrle_vram.asm",
    pletter: "src/compression/pletter_vram.asm",
    upkr: "src/compression/upkr_vram.asm",
    lzf: "src/compression/lzf_vram.asm",
    bitbuster: "src/compression/bitbuster_vram.asm",
    nibble: "src/compression/nibble_vram.asm"
  };
  const found = new Set();
  const assetCodecByName = new Map((assetDeclarations || [])
    .filter((asset) => asset?.name && asset?.codec)
    .map((asset) => [
      String(asset.name).toLowerCase(),
      String(asset.codec).toLowerCase() === "rle" ? "mdkrle" : String(asset.codec).toLowerCase()
    ]));
  const pattern = /^\s*decompress\s+(amyz|amyzt|zx0|zx1|zx2|zx7|aplib|megalz|exomizer|upkr|msc1|dan1|dan2|dan3|mdkrle|pletter|lzf|bitbuster|nibble|rle)\s+[A-Za-z_][A-Za-z0-9_]*\s+to\s+vram\.(pattern|color|name|spr_pat|spr_attr)(?:\s*\+\s*[^\r\n]+)?\s*$/gim;
  let match;
  while ((match = pattern.exec(sourceText)) !== null) {
    found.add(codecToInclude[match[1].toLowerCase()]);
  }
  const amyzTablePattern = /^\s*decompress\s+(amyzshared|amyzfast)\s+[A-Za-z_][A-Za-z0-9_]*\s+with\s+table\s+[A-Za-z_][A-Za-z0-9_]*\s+to\s+(?:vram\.(?:pattern|color|name|spr_pat|spr_attr)(?:\s*\+\s*[^\r\n]+)?|vram\s+(?:\$[0-9A-Fa-f]+|[0-9]+))\s*$/gim;
  while ((match = amyzTablePattern.exec(sourceText)) !== null) {
    found.add(codecToInclude[match[1].toLowerCase()]);
  }
  const bankedPattern = /^\s*decompress\s+(amyz|amyzt|zx0|zx1|zx2|zx7|aplib|megalz|exomizer|upkr|msc1|dan1|dan2|dan3|mdkrle|pletter|lzf|bitbuster|nibble|rle)\s+[A-Za-z_][A-Za-z0-9_]*\s+from\s+bank\s+\d+\s+to\s+(?:vram\.(?:pattern|color|name|spr_pat|spr_attr)(?:\s*\+\s*[^\r\n]+)?|vram\s+(?:\$[0-9A-Fa-f]+|[0-9]+))\s*$/gim;
  while ((match = bankedPattern.exec(sourceText)) !== null) {
    const codec = match[1].toLowerCase() === "rle" ? "mdkrle" : match[1].toLowerCase();
    found.add(codecToInclude[codec]);
  }
  const inferredAssetDecompressPattern = /^\s*decompress\s+([A-Za-z_][A-Za-z0-9_]*)\s+to\s+vram\.(pattern|color|name|spr_pat|spr_attr)(?:\s*\+\s*[^\r\n]+)?\s*$/gim;
  while ((match = inferredAssetDecompressPattern.exec(sourceText)) !== null) {
    const codec = assetCodecByName.get(match[1].toLowerCase());
    if (codec && codecToInclude[codec]) found.add(codecToInclude[codec]);
  }
  const pictureComponentPattern = /^\s*(?:pattern|color|name)\s+from\s+"[^"]+"\s+codec\s+(amyz|amyzt|zx0|zx1|zx2|zx7|aplib|megalz|exomizer|upkr|msc1|dan1|dan2|dan3|mdkrle|pletter|lzf|bitbuster|nibble|rle)\s*$/gim;
  while ((match = pictureComponentPattern.exec(sourceText)) !== null) {
    found.add(codecToInclude[match[1].toLowerCase()]);
  }
  const symbolToCodec = {
    amyz_decompress: "amyz",
    amyzshared_decompress: "amyzshared",
    amyzf_decompress: "amyzfast",
    amyzfast_decompress: "amyzfast",
    amyzt_decompress: "amyzt",
    zx0_decompress: "zx0",
    zx1_decompress: "zx1",
    zx2_decompress: "zx2",
    aplib_decompress: "aplib",
    megalz_decompress: "megalz",
    exomizer_decompress: "exomizer",
    upkr_decompress: "upkr",
    msc1_decompress: "msc1",
    zx7_decompress: "zx7",
    dan1_decompress: "dan1",
    dan2_decompress: "dan2",
    dan3_decompress: "dan3",
    mdkrle_decompress: "mdkrle",
    pletter_decompress: "pletter",
    lzf_decompress: "lzf",
    bitbuster_decompress: "bitbuster",
    nibble_decompress: "nibble"
  };
  // Raw symbol references are accepted for advanced inline-ASM callers, but a
  // codec name in an ASM comment must not silently pull its decoder into ROM.
  const executableText = stripAsmCommentsAndStrings(sourceText);
  for (const [symbol, codec] of Object.entries(symbolToCodec)) {
    const symbolPattern = new RegExp("\\b" + symbol + "\\b", "i");
    const userDefinitionPattern = new RegExp("^\\s*" + symbol + "\\s*:", "im");
    if (symbolPattern.test(executableText) && !userDefinitionPattern.test(executableText)) {
      found.add(codecToInclude[codec]);
    }
  }
  return [...found];
}

function sourceHintsTinySound(sourceText) {
  const text = sourceText || "";
  return /\bplay\s+song\b/i.test(text)
    || /\bsndtiny_[12]\b/i.test(text)
    || /\bSPECIAL-04\b/i.test(text)
    || /include\s+"[^"]*(?:snddata_tiny|tinymusic|sndtiny|tiny_sound|tiny[-_ ]?music)[^"]*"/i.test(text);
}

function inferSoundAreaCount(sourceText) {
  const codeText = String(sourceText || "").split(/\r?\n/).map((line) => line.replace(/'.*$/, "")).join("\n");
  const constants = new Map();
  for (const match of codeText.matchAll(/^\s*const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\$[0-9A-Fa-f]+|[0-9]+)\s*$/gim)) {
    const token = match[2];
    const value = token.startsWith("$") ? parseInt(token.slice(1), 16) : parseInt(token, 10);
    if (Number.isInteger(value)) constants.set(match[1].toLowerCase(), value);
  }
  let count = 0;
  for (const match of codeText.matchAll(/\bset\s+sound\s+table\s+[A-Za-z_][A-Za-z0-9_]*\s+areas\s+([A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+)\b/gim)) {
    const token = match[1];
    let value = null;
    if (/^\$[0-9A-Fa-f]+$/.test(token)) value = parseInt(token.slice(1), 16);
    else if (/^[0-9]+$/.test(token)) value = parseInt(token, 10);
    else value = constants.get(token.toLowerCase()) ?? null;
    if (Number.isInteger(value) && value > count) count = value;
  }
  return count;
}

function inferControllerBackend(sourceText, asmBody, { usesKeypad1, usesKeypad2, usesSpinner, usesSleepService }) {
  if (usesSpinner) return null;
  const backend = inferControllerBackendFromSource(sourceText);
  if (!backend) return null;
  for (const port of [1, 2]) {
    if (new RegExp(`\\bJOYPAD_${port}\\b`).test(asmBody) && !backend[`decoderNeedsJoypad${port}`]) return null;
    if (new RegExp(`\\bKEYPAD_${port}\\b`).test(asmBody) && !backend[`decoderNeedsKeypad${port}`]) return null;
  }
  return backend;
}

function inferRuntimeCapabilities(project, asmBody, controllerUsageText = project.sourceText || "", sourceTextOverride = null) {
  const sourceText = sourceTextOverride ?? project.sourceText ?? "";
  const nativeEosTarget = project.memoryProfile === "adam-eos-application";
  const sourceMemoryCaps = inferAmyMemoryCapabilities(sourceText, sourceHintsTinySound);
  const usesSleepService = /\bsleep\s+after\s+(?:[0-9]+|\$[0-9A-F]+|[A-Za-z_][A-Za-z0-9_]*)\s+seconds?(?:\s+on\s+joypad\s+[12])?/i.test(sourceText);
  const usesJoypadPressed1 = sourceMemoryCaps.usesJoypadPressed1 || /\bJOYPAD_PRESSED_1\b/.test(controllerUsageText);
  const usesJoypadPressed2 = sourceMemoryCaps.usesJoypadPressed2 || /\bJOYPAD_PRESSED_2\b/.test(controllerUsageText);
  const usesJoypadReleased1 = sourceMemoryCaps.usesJoypadReleased1 || /\bJOYPAD_RELEASED_1\b/.test(controllerUsageText);
  const usesJoypadReleased2 = sourceMemoryCaps.usesJoypadReleased2 || /\bJOYPAD_RELEASED_2\b/.test(controllerUsageText);
  const usesSoundApi = /\bAMY_(SET_SOUND_TABLE|PLAY_SOUND|STOP_SOUND|MUTE_ALL)\b/.test(asmBody);
  const usesMusicApi = /\bAMY_(PLAY_SONG|UPDATE_MUSIC|STOP_SONG|NEXT_SONG)\b/.test(asmBody);
  const usesTinySound = /\bsndtiny_[12]\b/.test(asmBody) || sourceHintsTinySound(sourceText);
  const spriteHelper = /\bAMY_(SET_SPRITES8X8|SET_SPRITES16X16|SET_SPRITES_SIMPLE|SET_SPRITES_DOUBLE|SET_SPRITE_COUNT|SET_SPRITE|HIDE_SPRITE|CLEAR_SPRITES|UPDATE_SPRITES)\b/;
  const usesSprites = spriteHelper.test(asmBody) || /\bsprites?\b/i.test(sourceText);
  // Keep the existing RAM layout for programs that mention sprites in comments.
  // Only clear the table when code uses Amy's sprite routines or shadow symbols.
  const spriteCode = stripAmyCommentsForCapabilityScan(`${asmBody}\n${controllerUsageText}`);
  const usesSpriteShadow = spriteHelper.test(spriteCode) ||
    /\bAMY_(?:SPRITE_COUNT|SPRITE_TABLE|RAW_UPDATE_SPRITES|UPDATE_SPRITES_FLICKER)\b/i.test(spriteCode);
  const needsSpriteFlicker = /\bAMY_(?:SPRITE_FLICKER_(?:ON|OFF)|UPDATE_SPRITES_FLICKER)\b/.test(asmBody);
  const sourceControllerBackend = inferControllerBackendFromSource(sourceText);
  const needsGeneralControllerFallback = sourceMemoryCaps.needsControllers && !sourceControllerBackend;
  const usesJoypad1 = needsGeneralControllerFallback || Boolean(sourceControllerBackend?.decoderNeedsJoypad1) || /\bJOYPAD_1\b/.test(controllerUsageText) || usesJoypadPressed1 || usesJoypadReleased1 || usesSleepService;
  const usesKeypad1 = Boolean(sourceControllerBackend?.decoderNeedsKeypad1) || /\bKEYPAD_1\b/.test(asmBody);
  const usesJoypad2 = needsGeneralControllerFallback || Boolean(sourceControllerBackend?.decoderNeedsJoypad2) || /\bJOYPAD_2\b/.test(controllerUsageText) || usesJoypadPressed2 || usesJoypadReleased2 || usesSleepService;
  const usesKeypad2 = Boolean(sourceControllerBackend?.decoderNeedsKeypad2) || /\bKEYPAD_2\b/.test(asmBody);
  const usesJoypadVars = usesJoypad1 || usesKeypad1 || usesJoypad2 || usesKeypad2;
  const usesSpinner = /\bAMY_(ENABLE_SPINNER|DISABLE_SPINNER|RESET_SPINNER1|RESET_SPINNER2|RESET_SPINNERS)\b/.test(asmBody)
    || /\bspinner\b/i.test(sourceText);
  let controllerBackend = inferControllerBackend(sourceText, controllerUsageText, {
    usesKeypad1,
    usesKeypad2,
    usesSpinner,
    usesSleepService
  });
  const codeText = stripAmyCommentsForCapabilityScan(sourceText);
  const usesFrameCounter =
    /\bread\s+frame\s+into\s+[A-Za-z_][A-Za-z0-9_]*\b/i.test(sourceText) ||
    /\bAMY_FRAME_COUNTER\b/.test(asmBody) ||
    /\bframe\b(?!\s+size)/i.test(codeText);
  const usesScreenOnNmi = /^\s*(?:screen\s+on|nmi\s+on)\s*$/im.test(sourceText)
    || /\bAMY_SCREEN_ON_NMI\b/.test(controllerUsageText);
  const uses120c = /\bAMY_120C_(?:ON|OFF)\b/.test(asmBody);
  const usesHalt = /^\s*halt\s*$/gim.test(asmBody);
  const usesWaitFrames = /\bAMY_WAIT_FRAMES_SAFE\b/.test(asmBody) || /^\s*wait\b/gim.test(sourceText);
  const usesNmiFlagShadow = usesWaitFrames || /\bNMI_FLAG\b/.test(asmBody);
  const usesVdpStatusShadow = /\bVDP_STATUS\b/.test(asmBody) || /\bif\s+any\s+collision\s+(?:then\s+)?goto\b/i.test(sourceText);
  const usesRandom = /\bGET_RANDOM\b/.test(asmBody) || /\bAMY_RANDOM_U8\b/.test(asmBody) || /\brandom\b/i.test(sourceText);
  const needsSprites = usesSprites;
  const needsControllers = usesJoypadVars;
  const needsSpinner = usesSpinner;
  const needsFrameCounter = usesFrameCounter || usesTinySound;
  const needsSampledVoice = /\bAMY_SAMPLE_VOICE_(?:START|LINE)\b/i.test(asmBody);
  const needsPcm = needsSampledVoice || /\bAMY_PCM_(?:START|STOP|REMAINING)\b/i.test(asmBody);
  const needsNmiFlagShadow = !nativeEosTarget && (usesNmiFlagShadow || needsPcm);
  const needsVdpStatusShadow = usesVdpStatusShadow;
  const needsVdpGuardPending = /\bAMY_RELEASE_VDP_GUARD\b/.test(asmBody)
    || sourceMemoryCaps.needsVdpGuardPending;
  const needsSound = usesSoundApi || usesMusicApi;
  const needsMusic = usesMusicApi;
  const needsTinySound = usesTinySound;
  const needsRandomSeed = usesRandom;
  const needs120c = uses120c;
  const needsBackdropShadow = /\b(?:AMY_VDP_R7_SHADOW|AMY_PAUSE_PRESS_RELEASE_BLANK|AMY_SLEEP_SERVICE)\b/.test(asmBody);
  const needsGraphicsTablePointers = /\bAMY_SET_(?:BITMAP_GRAPHICS_MODE|GRAPHICS_MODE[123]_(?:TEXT|BITMAP|MULTICOLOR))\b/.test(asmBody);
  const needsSleepState = /\b(?:AMY_SLEEP_IDLE_TICKS|AMY_PAUSE_PRESS_RELEASE_BLANK|AMY_CHOICE_KEYPAD_RANGE_BLANK)\b/.test(asmBody);
  const needsExomizer = /\b(?:exomizer_decompress|AMY_EXOMIZER_TABLE)\b/.test(asmBody)
    || /\b(?:decompress\s+exomizer|codec\s+exomizer)\b/i.test(sourceText);
  const needsUpkr = /\b(?:upkr_decompress|AMY_UPKR_PROBS)\b/.test(asmBody)
    || /\b(?:decompress\s+upkr|codec\s+upkr)\b/i.test(sourceText);
  const needsVoiceQueue = sourceMemoryCaps.needsVoiceQueue || /\bAMY_VOICE_(?:START|UPDATE|STOP|SPEAKING)\b/.test(asmBody);
  const needsEnlargePattern = sourceMemoryCaps.needsEnlargePattern ||
    /\bAMY_ENLARGE_PATTERN\b/.test(asmBody) ||
    /\bcall\s+(?:\$1F73\b|ENLARGE_PATTERN\b)/i.test(`${sourceText}\n${asmBody}`);
  const soundAreaCount = inferSoundAreaCount(sourceText);
  const needsNmi = usesScreenOnNmi || usesHalt || needs120c || needsControllers || needsSpinner || needsSound || needsFrameCounter || needsNmiFlagShadow || needsVdpStatusShadow || needsVoiceQueue;
  if (controllerBackend?.controllerBackend === "bios_cont_scan_compact" &&
      (needsSound || needsSpinner || needsFrameCounter || needs120c)) {
    controllerBackend = null;
  }
  const needsNmiAckOnly = needsNmi && !needs120c && !needsControllers && !needsSound && !needsVoiceQueue;
  return {
    needsSprites,
    usesSpriteShadow,
    needsSpriteFlicker,
    needsControllers,
    needsSpinner,
    needsFrameCounter,
    needsNmi,
    usesScreenOnNmi,
    needsNmiFlagShadow,
    needsVdpStatusShadow,
    needsVdpGuardPending,
    needsSound,
    needsSoundState: sourceMemoryCaps.needsSoundState ||
      /\bAMY_(?:SET_SCREEN_PAGES|SWAP_SCREEN_PAGES|SCREEN_VIEW_POINTER)\b/i.test(asmBody),
    needsMusic,
    needsTinySound,
    needsRandomSeed,
    needs120c,
    needsBackdropShadow,
    needsGraphicsTablePointers,
    needsSleepState,
    needsExomizer,
    needsUpkr,
    needsVoiceQueue,
    needsPcm,
    needsSampledVoice,
    needsEnlargePattern,
    soundAreaCount,
    needsNmiAckOnly,
    usesJoypad1,
    usesJoypadPressed1,
    usesJoypadReleased1,
    usesKeypad1,
    usesJoypad2,
    usesJoypadPressed2,
    usesJoypadReleased2,
    usesKeypad2,
    ...(controllerBackend || {}),
    ...(controllerBackend ? {
      decoderNeedsJoypad1: usesJoypad1,
      decoderNeedsKeypad1: usesKeypad1,
      decoderNeedsJoypad2: usesJoypad2,
      decoderNeedsKeypad2: usesKeypad2
    } : {})
  };
}

// Where user variables may start once the runtime cells implied by the
// generated code are placed. Null for targets whose user RAM is elsewhere.
export function requiredUserRamStart(sourceText, memoryProfile, asmBody, resolveInclude) {
  if (!isColecoOs7MemoryProfile(memoryProfile)) return null;
  // Same view the final stage has: the program plus the runtime routines it
  // pulls in, since those routines need RAM cells of their own.
  const body = String(asmBody || "").split(/\r?\n/)
    .filter((line) => !/^\s*;\s*@amy-source-line\s+\d+\s*$/i.test(line))
    .join("\n");
  const project = { sourceText, memoryProfile };
  const includes = collectProjectAsmTextForDependencyScan(project, `${sourceText}\n${body}`, resolveInclude);
  const scan = `${body}\n${includes}`;
  const runtime = renderAlexisRuntime(scan, { forceTinySound: sourceHintsTinySound(scan) });
  const caps = inferRuntimeCapabilities(project, `${scan}\n${runtime || ""}`, `${sourceText}\n${includes}`, sourceText);
  const layout = getRamLayout("colecovision_legacy_sdcc", caps);
  return layout ? layout.userRamStart : null;
}

function buildLegacyGeneratedHeaders(caps, symbolText = "", options = {}) {
  const ramLayout = getRamLayout("colecovision_legacy_sdcc", caps);
  // The program was compiled against a RAM layout predicted from the source;
  // the runtime cells below are placed from the generated code. If the
  // runtime needs more cells than predicted they would sit on top of the
  // first user variables. Refuse to build rather than ship that ROM.
  const compiledRamBase = /^\s*AMY_RAM_BASE\s+EQU\s+\$([0-9A-Fa-f]{4})\b/m.exec(symbolText);
  if (compiledRamBase && parseInt(compiledRamBase[1], 16) < ramLayout.userRamStart && parseInt(compiledRamBase[1], 16) >= 0x7000) {
    const overlapped = ramLayout.reserved
      .filter((block) => block.endExclusive > parseInt(compiledRamBase[1], 16) && block.start >= 0x7000)
      .map((block) => block.label).join(", ");
    throw new Error(`Internal RAM layout mismatch: user variables start at $${compiledRamBase[1].toUpperCase()} but the runtime reserves RAM up to $${(ramLayout.userRamStart - 1).toString(16).toUpperCase()} (${overlapped}). This is a compiler bug: please report the program.`);
  }
  const lines = [];
  const romTitleStart = options.romTitleStart ?? 0x8024;
  const romCodeStart = options.romCodeStart ?? 0x8024;
  const referencesSymbol = (name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(symbolText);
  const needsNmi =
    caps.needsNmi ||
    referencesSymbol("NO_NMI") ||
    referencesSymbol("VDP_STATUS") ||
    referencesSymbol("NMI_FLAG");
  const needsRuntimeState =
    caps.needsControllers ||
    caps.needsSpinner ||
    caps.needsSound ||
    caps.needsMusic ||
    caps.needsFrameCounter ||
    caps.needsNmiFlagShadow ||
    caps.needsVdpStatusShadow ||
    caps.needsUserFrameHook ||
    caps.needsAmyTimers ||
    caps.needs120c ||
    caps.needsBackdropShadow ||
    caps.needsSleepState ||
    caps.needsVoiceQueue ||
    needsNmi;
  const needsSoundState =
    caps.needsSoundState ||
    caps.needsSound ||
    referencesSymbol("AMY_SOUND_ENABLED") ||
    referencesSymbol("AMY_MUSIC_ENABLED") ||
    referencesSymbol("AMY_MUSIC_POINTER") ||
    referencesSymbol("AMY_MUSIC_COUNTER") ||
    referencesSymbol("AMY_SOUND_AREA_COUNT") ||
    referencesSymbol("AMY_SOUND_TABLE_POINTER") ||
    referencesSymbol("AMY_SCREEN_VIEW_POINTER");
  const needsControllers =
    caps.needsControllers ||
    referencesSymbol("JOYPAD_1") ||
    referencesSymbol("KEYPAD_1") ||
    referencesSymbol("JOYPAD_2") ||
    referencesSymbol("KEYPAD_2");
  const usesJoypadPressed1 = caps.usesJoypadPressed1 || referencesSymbol("JOYPAD_PRESSED_1");
  const usesJoypadPressed2 = caps.usesJoypadPressed2 || referencesSymbol("JOYPAD_PRESSED_2");
  const usesJoypadReleased1 = caps.usesJoypadReleased1 || referencesSymbol("JOYPAD_RELEASED_1");
  const usesJoypadReleased2 = caps.usesJoypadReleased2 || referencesSymbol("JOYPAD_RELEASED_2");
  const needsSpinner =
    caps.needsSpinner ||
    referencesSymbol("SPINNER_ENABLED") ||
    referencesSymbol("SPINNER_1") ||
    referencesSymbol("SPINNER_2");
  const needsSprites =
    caps.needsSprites ||
    referencesSymbol("AMY_SPRITE_COUNT") ||
    referencesSymbol("AMY_SPRITE_TABLE");
  const needsTinySound =
    caps.needsTinySound ||
    referencesSymbol("AMY_TINYSOUND_SLOT_1") ||
    referencesSymbol("AMY_TINYSOUND_SLOT_2");
  const needsFrameCounter =
    caps.needsFrameCounter ||
    referencesSymbol("AMY_FRAME_COUNTER");
  const needsRandomSeed =
    caps.needsRandomSeed ||
    referencesSymbol("legacy_random_seed") ||
    referencesSymbol("AMY_FP5_RND") ||
    referencesSymbol("AMY_RANDOM_U8") ||
    /\brandom\b/i.test(symbolText) ||
    referencesSymbol("GET_RANDOM");
  const runtimeMap = buildColecoLegacyRuntimeMap({
    ...caps,
    needsControllers,
    needsSpinner,
    needsSprites,
    needsTinySound,
    needsFrameCounter,
    needsNmi,
    needsNmiFlagShadow: caps.needsNmiFlagShadow,
    needsSoundState,
    needsAmyTimers: caps.needsAmyTimers,
    needs120c: caps.needs120c,
    needsBackdropShadow: caps.needsBackdropShadow,
    needsSleepState: caps.needsSleepState,
    needsVoiceQueue: caps.needsVoiceQueue,
    usesJoypadPressed1,
    usesJoypadPressed2,
    usesJoypadReleased1,
    usesJoypadReleased2
  });
  const addr = runtimeMap.addresses;
  const hex16 = (value) => `$${value.toString(16).toUpperCase().padStart(4, "0")}`;

  lines.push("; === LEGACY MEMORY ===");

  lines.push("; ColecoVision constants and inferred runtime symbols");
  lines.push("");
  lines.push("ROM_BASE            EQU $8000");
  lines.push("ROM_HEADER_START    EQU $8000");
  lines.push("ROM_HEADER_END      EQU $8023");
  lines.push(`ROM_TITLE_START     EQU ${hex16(romTitleStart)}`);
  lines.push(`ROM_CODE_START      EQU ${hex16(romCodeStart)}`);
  lines.push("");
  lines.push("RAM_BASE            EQU $7000");
  lines.push("RAM_LEGACY_CLEAR    EQU $7000");
  lines.push("RAM_LEGACY_CLEAR_SZ EQU $03B8");
  lines.push("RAM_LEGACY_CLEAR_END EQU $73B7");
  lines.push("");
  lines.push("_buffer32           EQU $7000   ; lib4ksa/getput11 legacy scratch buffer");
  lines.push("AMY_BUFFER32        EQU _buffer32");
  lines.push(`OS7_WORK_BUFFER     EQU ${hex16(addr.os7_work_buffer)}`);
  if (caps.needsSound) {
    lines.push("snd_addr            EQU $7020");
    lines.push("snd_areas           EQU $702B");
  }
  if (needsRuntimeState) {
    lines.push(`_no_nmi             EQU ${hex16(addr.no_nmi)}`);
    lines.push(`_vdp_status         EQU ${hex16(addr.vdp_status)}`);
    lines.push(`_nmi_flag           EQU ${hex16(addr.nmi_flag)}`);
  }
  if (caps.needs120c) {
    lines.push(`AMY_120C_ENABLED EQU ${hex16(addr.effect_120c_enabled)}`);
    lines.push(`AMY_120C_PHASE   EQU ${hex16(addr.effect_120c_phase)}`);
  }
  if (needsControllers) {
    if (addr.joypad_1 !== undefined) lines.push(`_joypad_1           EQU ${hex16(addr.joypad_1)}`);
    if (addr.keypad_1 !== undefined) lines.push(`_keypad_1           EQU ${hex16(addr.keypad_1)}`);
    if (addr.joypad_2 !== undefined) lines.push(`_joypad_2           EQU ${hex16(addr.joypad_2)}`);
    if (addr.keypad_2 !== undefined) lines.push(`_keypad_2           EQU ${hex16(addr.keypad_2)}`);
  }
  // SPINNER_ENABLED is emitted once with the runtime state block below. A second
  // lowercase alias collides in the case-insensitive assembler.
  if (needsSprites) {
    lines.push(`AMY_SPRITE_COUNT EQU ${hex16(addr.sprite_count)}`);
    lines.push(`AMY_SPRITE_TABLE EQU ${hex16(addr.sprite_table)}`);
    if (caps.needsSpriteFlicker) {
      lines.push(`AMY_SPRITE_FLICKER_ENABLED EQU ${hex16(addr.sprite_flicker_enabled)}`);
      lines.push(`AMY_SPRITE_FLICKER_PHASE EQU ${hex16(addr.sprite_flicker_phase)}`);
    }
  }
  if (needsTinySound) {
    lines.push(`AMY_TINYSOUND_SLOT_1 EQU ${hex16(addr.tinysound_slot_1)}`);
    lines.push(`AMY_TINYSOUND_SLOT_2 EQU ${hex16(addr.tinysound_slot_2)}`);
  }
  if (addr.exomizer_table !== undefined) {
    lines.push(`AMY_EXOMIZER_TABLE EQU ${hex16(addr.exomizer_table)}`);
  }
  if (addr.upkr_probs !== undefined) {
    lines.push(`AMY_UPKR_PROBS EQU ${hex16(addr.upkr_probs)}`);
  }
  if (needsRandomSeed) {
    lines.push("");
    lines.push("legacy_random_seed  EQU $73C8");
  }
  if (needsSpinner) {
    lines.push("_spinner_1          EQU $73EB");
    lines.push("_spinner_2          EQU $73EC");
  }
  if (needsControllers) {
    lines.push("");
    lines.push("BIOS_JOYPAD_1_RAW   EQU $73EE");
    lines.push("BIOS_JOYPAD_2_RAW   EQU $73EF");
    lines.push("BIOS_KEYPAD_1_RAW   EQU $73F0");
    lines.push("BIOS_KEYPAD_2_RAW   EQU $73F1");
  }
  if (needsFrameCounter) {
    lines.push(`AMY_FRAME_COUNTER EQU ${hex16(addr.frame_counter)}`);
  }
  lines.push("");
  lines.push("VDP_R1_SHADOW       EQU $73C4");
  lines.push("VDP_SPR_PAT_SHADOW  EQU $73F4");
  lines.push("VDP_NAME_SHADOW     EQU $73F6");
  lines.push("VDP_PATTERN_SHADOW  EQU $73F8");
  lines.push("VDP_COLOR_SHADOW    EQU $73FA");
  lines.push("");
  lines.push("VRAM_PATTERN        EQU $0000");
  lines.push("VRAM_NAME           EQU $1800");
  lines.push("VRAM_SPR_ATTR       EQU $1B00");
  lines.push("VRAM_COLOR          EQU $2000");
  lines.push("VRAM_SPR_PAT        EQU $3800");
  if (referencesSymbol("VDP_DATA_PORT")) lines.push("VDP_DATA_PORT       EQU $BE");
  if (referencesSymbol("VDP_CTRL_PORT")) lines.push("VDP_CTRL_PORT       EQU $BF");
  lines.push("");
  lines.push("; ColecoVision BIOS entry points");
  lines.push("PX_TO_PTRN_POS  EQU $07E8");
  lines.push("PUT_FRAME       EQU $080B");
  lines.push("GET_BKGRND      EQU $0898");
  lines.push("CALC_OFFSET     EQU $08C0");
  lines.push("PUTOBJP         EQU $1F67");
  lines.push("ROTATE_90       EQU $1F70");
  lines.push("LOAD_ASCII      EQU $1F7F");
  lines.push("FILL_VRAM       EQU $1F82");
  lines.push("MODE_1          EQU $1F85");
  lines.push("UPDATE_SPINNER  EQU $1F88");
  lines.push("INIT_TABLEP     EQU $1F8B");
  lines.push("GET_VRAMP       EQU $1F8E");
  lines.push("INIT_TABLE      EQU $1FB8");
  lines.push("GET_VRAM        EQU $1FBB");
  lines.push("PUT_VRAM        EQU $1FBE");
  lines.push("WRITE_VRAM      EQU $1FDF");
  lines.push("READ_VRAM       EQU $1FE2");
  lines.push("WRITE_REGISTER  EQU $1FD9");
  lines.push("READ_REGISTER   EQU $1FDC");
  lines.push("TURN_OFF_SOUND  EQU $1FD6");
  lines.push("INIT_SPR_ORDER  EQU $1FC1");
  lines.push("WR_SPR_NM_TBL   EQU $1FC4");
  if (referencesSymbol("GET_RANDOM") || referencesSymbol("AMY_RANDOM_U8")) lines.push("GET_RANDOM      EQU $1FFD");
  if (needsControllers) lines.push("UPDATE_CONTROLLERS EQU $1F76");
  if (caps.controllerBackend === "bios_decoder") lines.push("DECODE_CONTROLLER EQU $1F79");
  if (caps.needsSound) {
    lines.push("PLAY_SOUNDS     EQU $1F61");
    lines.push("UPDATE_SOUND_ADDR EQU $1FF4");
    lines.push("SET_SOUND_TABLE EQU $1FEE");
    lines.push("PLAY_SOUND_SLOT EQU $1FF1");
  }
  if (needsRuntimeState || needsSpinner || needsFrameCounter || needsSprites || needsTinySound || needsSoundState || caps.needs120c || caps.needsBackdropShadow) {
    lines.push("");
    lines.push("; Amy runtime state");
    if (caps.needsBackdropShadow) {
      lines.push(`AMY_VDP_R7_SHADOW EQU ${hex16(addr.vdp_r7_shadow)}`);
    }
    if (caps.needsSleepState) {
      lines.push(`AMY_SLEEP_IDLE_TICKS EQU ${hex16(addr.sleep_idle_ticks)}`);
    }
    if (caps.needsVoiceQueue) {
      lines.push(`AMY_VOICE_MODULE EQU ${hex16(addr.voice_module)}`);
      lines.push(`AMY_VOICE_POINTER EQU ${hex16(addr.voice_pointer)}`);
    }
    if (needsRuntimeState) {
      lines.push(`NO_NMI          EQU ${hex16(addr.no_nmi)}`);
      lines.push(`VDP_STATUS      EQU ${hex16(addr.vdp_status)}`);
      lines.push(`NMI_FLAG        EQU ${hex16(addr.nmi_flag)}`);
      if (caps.needsVdpGuardPending) {
        lines.push(`VDP_GUARD_PENDING EQU ${hex16(addr.vdp_guard_pending)}`);
      }
    }
    if (needsControllers) {
      if (addr.joypad_1 !== undefined) lines.push(`JOYPAD_1        EQU ${hex16(addr.joypad_1)}`);
      if (addr.keypad_1 !== undefined) lines.push(`KEYPAD_1        EQU ${hex16(addr.keypad_1)}`);
      if (addr.joypad_2 !== undefined) lines.push(`JOYPAD_2        EQU ${hex16(addr.joypad_2)}`);
      if (addr.keypad_2 !== undefined) lines.push(`KEYPAD_2        EQU ${hex16(addr.keypad_2)}`);
      if (usesJoypadPressed1 || usesJoypadReleased1) {
        lines.push(`JOYPAD_PREVIOUS_1 EQU ${hex16(addr.joypad_previous_1)}`);
        if (usesJoypadPressed1) lines.push(`JOYPAD_PRESSED_1 EQU ${hex16(addr.joypad_pressed_1)}`);
        if (usesJoypadReleased1) lines.push(`JOYPAD_RELEASED_1 EQU ${hex16(addr.joypad_released_1)}`);
      }
      if (usesJoypadPressed2 || usesJoypadReleased2) {
        lines.push(`JOYPAD_PREVIOUS_2 EQU ${hex16(addr.joypad_previous_2)}`);
        if (usesJoypadPressed2) lines.push(`JOYPAD_PRESSED_2 EQU ${hex16(addr.joypad_pressed_2)}`);
        if (usesJoypadReleased2) lines.push(`JOYPAD_RELEASED_2 EQU ${hex16(addr.joypad_released_2)}`);
      }
    }
    if (needsSpinner) {
      lines.push(`SPINNER_ENABLED EQU ${hex16(addr.spinner_enabled)}`);
      lines.push("SPINNER_1       EQU $73EB");
      lines.push("SPINNER_2       EQU $73EC");
    }
    if (needsSoundState) {
      lines.push(`AMY_SOUND_ENABLED EQU ${hex16(addr.sound_enabled)}`);
      lines.push(`AMY_MUSIC_ENABLED EQU ${hex16(addr.music_enabled)}`);
      lines.push(`AMY_MUSIC_POINTER EQU ${hex16(addr.music_pointer)}`);
      lines.push(`AMY_MUSIC_COUNTER EQU ${hex16(addr.music_counter)}`);
      lines.push(`AMY_SOUND_AREA_COUNT EQU ${hex16(addr.sound_area_count)}`);
      lines.push(`AMY_SOUND_TABLE_POINTER EQU ${hex16(addr.sound_table_pointer)}`);
      lines.push(`AMY_SCREEN_VIEW_POINTER EQU ${hex16(addr.screen_view_pointer)}`);
    }
    if (caps.needsPcm) {
      lines.push(`AMY_PCM_POINTER EQU ${hex16(addr.pcm_pointer)}`);
      lines.push(`AMY_PCM_REMAINING EQU ${hex16(addr.pcm_remaining)}`);
      lines.push(`AMY_PCM_CARRIER EQU ${hex16(addr.pcm_carrier)}`);
    }
    if (caps.needsSampledVoice) {
      lines.push(`AMY_SAMPLE_VOICE_LINE EQU ${hex16(addr.sample_voice_line)}`);
      lines.push(`AMY_SAMPLE_VOICE_BIAS EQU ${hex16(addr.sample_voice_bias)}`);
      lines.push(`AMY_SAMPLE_VOICE_GAP EQU ${hex16(addr.sample_voice_gap)}`);
      lines.push(`AMY_SAMPLE_VOICE_DELAY EQU ${hex16(addr.sample_voice_delay)}`);
    }
    if (needsSprites) {
      lines.push(`AMY_SPRITE_COUNT EQU ${hex16(addr.sprite_count)}`);
      lines.push(`AMY_SPRITE_TABLE EQU ${hex16(addr.sprite_table)}`);
      if (caps.needsSpriteFlicker) {
        lines.push(`AMY_SPRITE_FLICKER_ENABLED EQU ${hex16(addr.sprite_flicker_enabled)}`);
        lines.push(`AMY_SPRITE_FLICKER_PHASE EQU ${hex16(addr.sprite_flicker_phase)}`);
      }
    }
    if (needsTinySound) {
      lines.push(`AMY_TINYSOUND_SLOT_1 EQU ${hex16(addr.tinysound_slot_1)}`);
      lines.push(`AMY_TINYSOUND_SLOT_2 EQU ${hex16(addr.tinysound_slot_2)}`);
    }
    if (needsFrameCounter) {
      lines.push(`AMY_FRAME_COUNTER EQU ${hex16(addr.frame_counter)}`);
    }
  }
  lines.push("");
  lines.push(`; User RAM window: $${ramLayout.userRamStart.toString(16).toUpperCase().padStart(4, "0")}-$${(ramLayout.userRamEndExclusive - 1).toString(16).toUpperCase().padStart(4, "0")}`);
  lines.push("; === END LEGACY MEMORY ===");
  return lines;
}

function emitAmyTimerUpdate(lines, timers, tag = "") {
  const entries = Array.isArray(timers) ? timers : [];
  entries.forEach((timer, index) => {
    const suffix = `${tag}${String(index).padStart(2, "0")}`;
    lines.push(`        ld a,(${timer.activeLabel})`);
    lines.push("        or a");
    lines.push(`        jr z,AMY_TIMER_DONE_${suffix}`);
    lines.push(`        ld hl,${timer.countLabel}`);
    lines.push("        ld e,(hl)");
    lines.push("        inc hl");
    lines.push("        ld d,(hl)");
    lines.push("        ld a,d");
    lines.push("        or e");
    lines.push(`        jr z,AMY_TIMER_DONE_${suffix}`);
    lines.push("        dec de");
    lines.push("        dec hl");
    lines.push("        ld (hl),e");
    lines.push("        inc hl");
    lines.push("        ld (hl),d");
    lines.push("        ld a,d");
    lines.push("        or e");
    lines.push(`        jr nz,AMY_TIMER_DONE_${suffix}`);
    lines.push("        ld a,1");
    lines.push(`        ld (${timer.signalLabel}),a`);
    if (timer.mode === "repeat") {
      lines.push(`        ld hl,${timer.reloadLabel}`);
      lines.push("        ld e,(hl)");
      lines.push("        inc hl");
      lines.push("        ld d,(hl)");
      lines.push(`        ld hl,${timer.countLabel}`);
      lines.push("        ld (hl),e");
      lines.push("        inc hl");
      lines.push("        ld (hl),d");
    } else {
      lines.push("        xor a");
      lines.push(`        ld (${timer.activeLabel}),a`);
    }
    lines.push(`AMY_TIMER_DONE_${suffix}:`);
  });
}

function emitNmiNoNmiEarlyReturn(lines, caps, continueLabel) {
  lines.push("        ld a,(NO_NMI)");
  lines.push("        or a");
  lines.push(`        jr z,${continueLabel}`);
  lines.push("        in a,(VDP_CTRL_PORT)");
  if (caps.needsControllers || caps.needsNmiFlagShadow) {
    lines.push("        ld (NMI_FLAG),a");
  }
  if (caps.needsControllers || caps.needsVdpStatusShadow) {
    lines.push("        ld (VDP_STATUS),a");
  }
  if (caps.needsSpinner) {
    const noEiLabel = `${continueLabel}_NO_EI`;
    lines.push("        ld a,(SPINNER_ENABLED)");
    lines.push("        or a");
    lines.push(`        jr z,${noEiLabel}`);
    lines.push("        ei");
    lines.push(`${noEiLabel}:`);
  }
  lines.push("        pop af");
  lines.push("        ret");
  lines.push(`${continueLabel}:`);
}

function emitNmiVdpGuardEarlyReturn(lines, caps, continueLabel) {
  lines.push("        ld a,($701F)");
  lines.push("        cp $A5");
  lines.push(`        jr nz,${continueLabel}`);
  lines.push("        ld a,1");
  lines.push("        ld (VDP_GUARD_PENDING),a");
  if (caps.needsSpinner) {
    const noEiLabel = `${continueLabel}_NO_EI`;
    lines.push("        ld a,(SPINNER_ENABLED)");
    lines.push("        or a");
    lines.push(`        jr z,${noEiLabel}`);
    lines.push("        ei");
    lines.push(`${noEiLabel}:`);
  }
  lines.push("        pop af");
  lines.push("        ret");
  lines.push(`${continueLabel}:`);
}

function emitJoypadEdgeWaitWrapper(lines, caps) {
  if (!caps.usesJoypadPressed1 && !caps.usesJoypadPressed2 && !caps.usesJoypadReleased1 && !caps.usesJoypadReleased2) return;
  lines.push("AMY_WAIT_FRAMES_WITH_PRESSED:");
  lines.push("        call AMY_WAIT_FRAMES_SAFE");
  emitJoypadEdgeLatch(lines, caps);
  lines.push("        ret");
  lines.push("");
}

// pressed = now and not previous; released = previous and not now.
function emitJoypadEdgeLatch(lines, caps) {
  for (const pad of [1, 2]) {
    if (!caps[`usesJoypadPressed${pad}`] && !caps[`usesJoypadReleased${pad}`]) continue;
    lines.push(`        ld a,(JOYPAD_${pad})`);
    lines.push("        ld b,a");
    lines.push(`        ld a,(JOYPAD_PREVIOUS_${pad})`);
    if (caps[`usesJoypadReleased${pad}`]) {
      lines.push("        ld c,a");
      lines.push("        ld a,b");
      lines.push("        cpl");
      lines.push("        and c");
      lines.push(`        ld (JOYPAD_RELEASED_${pad}),a`);
      lines.push("        ld a,c");
    }
    if (caps[`usesJoypadPressed${pad}`]) {
      lines.push("        cpl");
      lines.push("        and b");
      lines.push(`        ld (JOYPAD_PRESSED_${pad}),a`);
    }
    lines.push("        ld a,b");
    lines.push(`        ld (JOYPAD_PREVIOUS_${pad}),a`);
  }
}

function emitBiosDecoderControllerUpdate(lines, caps, tag = "") {
  for (const pad of [1, 2]) {
    const mask = Number(caps[`decoderSegmentMask${pad}`] || 0);
    if (mask & 1) {
      lines.push("        out ($C0),a");
      lines.push(`        ld h,${pad - 1}`);
      lines.push("        ld l,0");
      lines.push("        call DECODE_CONTROLLER");
      if (caps[`decoderNeedsJoypad${pad}`]) {
        lines.push("        ld a,h");
        lines.push("        add a,a");
        lines.push("        or l");
        lines.push(`        ld (JOYPAD_${pad}),a`);
      }
    }
    if (mask & 2) {
      lines.push("        out ($80),a");
      lines.push(`        ld h,${pad - 1}`);
      lines.push("        ld l,1");
      lines.push("        call DECODE_CONTROLLER");
      lines.push("        ld d,h");
      lines.push("        ld e,l");
      if (caps[`decoderNeedsJoypad${pad}`]) {
        if (mask & 1) lines.push(`        ld a,(JOYPAD_${pad})`);
        else lines.push("        xor a");
        lines.push("        or d");
        lines.push(`        ld (JOYPAD_${pad}),a`);
      }
      if (caps[`decoderNeedsKeypad${pad}`]) {
        const validLabel = `AMY_DECODER_KEYPAD_VALID${tag}_${pad}`;
        lines.push("        ld a,e");
        lines.push("        cp $0F");
        lines.push(`        jr nz,${validLabel}`);
        lines.push("        ld a,$FF");
        lines.push(`${validLabel}:`);
        lines.push(`        ld (KEYPAD_${pad}),a`);
      }
    }
  }
}


function emitNmiControllerService(lines, caps, tag = "") {
  if (caps.needsControllers) {
    if (caps.controllerBackend === "bios_decoder") {
      emitBiosDecoderControllerUpdate(lines, caps, tag);
    } else if (caps.controllerBackend === "bios_cont_scan_compact") {
      lines.push("        call UPDATE_CONTROLLERS");
      lines.push("        call AMY_DECODE_CONTROLLERS");
    } else {
      lines.push("        call UPDATE_CONTROLLERS");
      lines.push("        ld hl,JOYPAD_1");
      lines.push("        ld a,($73EE)");
      lines.push("        and $4F");
      lines.push("        ld (hl),a");
      lines.push("        inc hl");
      lines.push("        ld a,($73F0)");
      lines.push("        and $4F");
      lines.push("        ld (hl),a");
      lines.push("        inc hl");
      lines.push("        ld a,($73EF)");
      lines.push("        and $4F");
      lines.push("        ld (hl),a");
      lines.push("        inc hl");
      lines.push("        ld a,($73F1)");
      lines.push("        and $4F");
      lines.push("        ld (hl),a");
      lines.push("        call AMY_DECODE_CONTROLLERS");
    }
  }
}

function emitNmiFrameCounterService(lines, caps, tag = "") {
  if (caps.needsFrameCounter) {
    lines.push("        ld hl,AMY_FRAME_COUNTER");
    lines.push("        inc (hl)");
    lines.push(`        jr nz,AMY_FRAME_DONE${tag}`);
    lines.push("        inc hl");
    lines.push("        inc (hl)");
    lines.push(`AMY_FRAME_DONE${tag}:`);
  }
}

function emitNmiMusicSoundService(lines, caps, tag = "") {
  if (caps.needsMusic) {
    lines.push("        ld a,(AMY_MUSIC_ENABLED)");
    lines.push("        or a");
    lines.push(`        jp z,AMY_SKIP_MUSIC_UPDATE${tag}`);
    lines.push("        call AMY_UPDATE_MUSIC");
    lines.push(`AMY_SKIP_MUSIC_UPDATE${tag}:`);
  }
  if (caps.needsSound) {
    lines.push("        ld a,(AMY_SOUND_ENABLED)");
    lines.push("        or a");
    lines.push(`        jr z,AMY_SKIP_SOUND_UPDATE${tag}`);
    lines.push(`        call ${caps.needsPcm ? "AMY_PCM_PLAY_SOUNDS" : "PLAY_SOUNDS"}`);
    lines.push("        call UPDATE_SOUND_ADDR");
    lines.push(`AMY_SKIP_SOUND_UPDATE${tag}:`);
  }
}

function emitControllerDecodeRoutine(lines, caps, includeKeypadTable = true) {
  if (caps.needsControllers && caps.controllerBackend !== "bios_decoder" && caps.controllerBackend !== "bios_cont_scan_compact") {
    lines.push("AMY_DECODE_CONTROLLERS:");
    lines.push("        ld ix,JOYPAD_1");
    lines.push("        call AMY_DECODE_CONTROLLER");
    lines.push("        inc ix");
    lines.push("        inc ix");
    lines.push("AMY_DECODE_CONTROLLER:");
    lines.push("        ld a,(ix+0)");
    lines.push("        ld b,a");
    lines.push("        and $40");
    lines.push("        rlca");
    lines.push("        ld c,a");
    lines.push("        ld a,b");
    lines.push("        and $0F");
    lines.push("        or c");
    lines.push("        ld b,a");
    lines.push("        ld a,(ix+1)");
    lines.push("        ld c,a");
    lines.push("        and $40");
    lines.push("        or b");
    lines.push("        ld b,a");
    lines.push("        ld a,c");
    lines.push("        cpl");
    lines.push("        and $0F");
    lines.push("        cp 8");
    lines.push("        jr nz,AMY_NO_BUTTON3");
    lines.push("        ex af,af'");
    lines.push("        ld a,b");
    lines.push("        or $20");
    lines.push("        ld b,a");
    lines.push("        ex af,af'");
    lines.push("AMY_NO_BUTTON3:");
    lines.push("        cp 4");
    lines.push("        jr nz,AMY_NO_BUTTON4");
    lines.push("        ex af,af'");
    lines.push("        ld a,b");
    lines.push("        or $10");
    lines.push("        ld b,a");
    lines.push("        ex af,af'");
    lines.push("AMY_NO_BUTTON4:");
    lines.push("        ld (ix+0),b");
    lines.push("        ld a,c");
    lines.push("        cpl");
    lines.push("        and $0F");
    lines.push("        ld e,a");
    lines.push("        ld d,0");
    lines.push("        ld hl,AMY_KEYPAD_TABLE");
    lines.push("        add hl,de");
    lines.push("        ld a,(hl)");
    lines.push("        ld (ix+1),a");
    lines.push("        ret");
    lines.push("");
    if (includeKeypadTable) {
      lines.push("AMY_KEYPAD_TABLE:");
      lines.push("        db $FF,8,4,5,$FF,7,11,2,$FF,10,0,9,3,1,6,$FF");
      lines.push("");
    }
  }
}

function emitSoundDummyTable(lines, caps) {
  if (caps.needsSound) {
    lines.push("AMY_SOUND_TABLE_DUMMY:");
    lines.push("        dw AMY_SOUND_DUMMY,$702B");
    lines.push("AMY_SOUND_DUMMY:");
    lines.push("        db $FF");
    if (caps.needsMusic) {
      lines.push("AMY_NO_MUSIC_TRACK:");
      lines.push("        dw 0");
    }
    lines.push("");
  }
}

function emitStandardLegacyRuntime(lines, caps) {
  if (!caps.needsNmi) {
    return;
  }
  const usesJoypad1 = !!caps.usesJoypad1;
  const usesKeypad1 = !!caps.usesKeypad1;
  const usesJoypad2 = !!caps.usesJoypad2;
  const usesKeypad2 = !!caps.usesKeypad2;
  const needsOnlyCompactControllers =
    caps.needsControllers &&
    !caps.needsSound &&
    !caps.needsMusic &&
    !caps.needsSpinner &&
    !caps.needsFrameCounter &&
    !caps.needsUserFrameHook &&
    !caps.needs120c;

  const needsOnlyUserHook =
    caps.needsUserFrameHook &&
    !!caps.userFrameHookLabel &&
    !caps.needsControllers &&
    !caps.needsSound &&
    !caps.needsMusic &&
    !caps.needsSpinner &&
    !caps.needsFrameCounter &&
    !caps.needsAmyTimers &&
    !caps.needs120c;

  const emitNoNmiEarlyReturn = (continueLabel) => emitNmiNoNmiEarlyReturn(lines, caps, continueLabel);
  const emitVdpGuardEarlyReturn = (continueLabel) => emitNmiVdpGuardEarlyReturn(lines, caps, continueLabel);
  const emitJoypadPressedWaitWrapper = () => emitJoypadEdgeWaitWrapper(lines, caps);
  const emitBiosDecoderUpdate = () => emitBiosDecoderControllerUpdate(lines, caps);
  lines.push("; --- Runtime init / NMI ---");
  lines.push("Nmi:");
  if (caps.needsNmiAckOnly) {
    lines.push("        push af");
    const needsAckOnlySuppression = caps.needsSpinner || caps.needsFrameCounter;
    if (caps.needsVdpGuardPending) {
      emitVdpGuardEarlyReturn(needsAckOnlySuppression
        ? "AMY_NMI_ACK_ONLY_CHECK_REENTRANCY"
        : "AMY_NMI_ACK_ONLY_READ_STATUS");
    }
    if (needsAckOnlySuppression) emitNoNmiEarlyReturn("AMY_NMI_ACK_ONLY_READ_STATUS");
    lines.push("        in a,(VDP_CTRL_PORT)");
    if (caps.needsNmiFlagShadow) {
      lines.push("        ld (NMI_FLAG),a");
    }
    if (caps.needsVdpStatusShadow) {
      lines.push("        ld (VDP_STATUS),a");
    }
    lines.push("AMY_NMI_ACK_ONLY_CONTINUE:");
    if (caps.needsSpinner) {
      lines.push("        ld a,(SPINNER_ENABLED)");
      lines.push("        or a");
      lines.push("        jr z,AMY_NMI_ACK_ONLY_END");
      lines.push("        ei");
      lines.push("AMY_NMI_ACK_ONLY_END:");
    }
    if (caps.needsFrameCounter) {
      lines.push("        push hl");
      lines.push("        ld hl,AMY_FRAME_COUNTER");
      lines.push("        inc (hl)");
      lines.push("        jr nz,AMY_NMI_FRAME_DONE_ACK");
      lines.push("        inc hl");
      lines.push("        inc (hl)");
      lines.push("AMY_NMI_FRAME_DONE_ACK:");
      lines.push("        pop hl");
    }
    lines.push("        pop af");
    lines.push("        ret");
    lines.push("");
    if (caps.needsSpinner) {
      lines.push("AMY_SPINNER_INT:");
      lines.push("        push af");
      lines.push("        push hl");
      lines.push("        call $1F88");
      lines.push("        pop hl");
      lines.push("        pop af");
      lines.push("        ei");
      lines.push("        reti");
      lines.push("");
    }
    return;
  }

  if (needsOnlyUserHook) {
    lines.push("        push af");
    if (caps.needsVdpGuardPending) emitVdpGuardEarlyReturn("AMY_NMI_COMPACT_CHECK_REENTRANCY");
    emitNoNmiEarlyReturn("AMY_NMI_COMPACT_READ_STATUS");
    lines.push("        in a,(VDP_CTRL_PORT)");
    if (caps.needsNmiFlagShadow) {
      lines.push("        ld (NMI_FLAG),a");
    }
    if (caps.needsVdpStatusShadow) {
      lines.push("        ld (VDP_STATUS),a");
    }
    lines.push("AMY_NMI_COMPACT_CONTINUE:");
    lines.push("        push bc");
    lines.push("        push de");
    lines.push("        push hl");
    lines.push("        push ix");
    lines.push("        push iy");
    lines.push("        ex af,af'");
    lines.push("        push af");
    lines.push("        exx");
    lines.push("        push bc");
    lines.push("        push de");
    lines.push("        push hl");
    lines.push("        ld a,(NO_NMI)");
    lines.push("        or a");
    lines.push("        jr nz,AMY_SKIP_USER_FRAME_HOOK");
    lines.push("        ld a,1");
    lines.push("        ld (NO_NMI),a");
    lines.push(`        call ${caps.userFrameHookLabel}`);
    lines.push("        xor a");
    lines.push("        ld (NO_NMI),a");
    lines.push("AMY_SKIP_USER_FRAME_HOOK:");
    lines.push("        pop hl");
    lines.push("        pop de");
    lines.push("        pop bc");
    lines.push("        exx");
    lines.push("        pop af");
    lines.push("        ex af,af'");
    lines.push("        pop iy");
    lines.push("        pop ix");
    lines.push("        pop hl");
    lines.push("        pop de");
    lines.push("        pop bc");
    lines.push("        pop af");
    lines.push("        ret");
    lines.push("");
    return;
  }


  if (needsOnlyCompactControllers) {
    lines.push("        push af");
    if (caps.needsVdpGuardPending) emitVdpGuardEarlyReturn("AMY_NMI_COMPACT_CONTROLLERS_CHECK_REENTRANCY");
    emitNoNmiEarlyReturn("AMY_NMI_COMPACT_CONTROLLERS_READ_STATUS");
    lines.push("        in a,(VDP_CTRL_PORT)");
    if (caps.needsNmiFlagShadow) {
      lines.push("        ld (NMI_FLAG),a");
    }
    if (caps.needsVdpStatusShadow) {
      lines.push("        ld (VDP_STATUS),a");
    }
    lines.push("AMY_NMI_COMPACT_CONTROLLERS_CONTINUE:");
    lines.push("        push bc");
    lines.push("        push de");
    lines.push("        push hl");
    if (caps.controllerBackend === "bios_decoder") {
      emitBiosDecoderUpdate();
    } else {
      lines.push("        call UPDATE_CONTROLLERS");

      if (usesJoypad1) {
      lines.push("        ld a,($73EE)");
      lines.push("        and $4F");
      lines.push("        ld b,a");
      lines.push("        and $40");
      lines.push("        rlca");
      lines.push("        ld c,a");
      lines.push("        ld a,b");
      lines.push("        and $0F");
      lines.push("        or c");
      lines.push("        ld b,a");
      lines.push("        ld a,($73F0)");
      lines.push("        and $4F");
      lines.push("        ld c,a");
      lines.push("        and $40");
      lines.push("        or b");
      lines.push("        ld b,a");
      lines.push("        ld a,c");
      lines.push("        cpl");
      lines.push("        and $0F");
      lines.push("        ld e,a");
      lines.push("        ld a,e");
      lines.push("        cp 8");
      lines.push("        jr nz,AMY_NO_BUTTON3_1");
      lines.push("        ld a,b");
      lines.push("        or $20");
      lines.push("        ld b,a");
      lines.push("AMY_NO_BUTTON3_1:");
      lines.push("        ld a,e");
      lines.push("        cp 4");
      lines.push("        jr nz,AMY_NO_BUTTON4_1");
      lines.push("        ld a,b");
      lines.push("        or $10");
      lines.push("        ld b,a");
      lines.push("AMY_NO_BUTTON4_1:");
      lines.push("        ld a,b");
      lines.push("        ld (JOYPAD_1),a");
      if (usesKeypad1) {
        lines.push("        ld d,0");
        lines.push("        ld hl,AMY_KEYPAD_TABLE");
        lines.push("        add hl,de");
        lines.push("        ld a,(hl)");
        lines.push("        ld (KEYPAD_1),a");
      }
      } else if (usesKeypad1) {
      lines.push("        ld a,($73F0)");
      lines.push("        cpl");
      lines.push("        and $0F");
      lines.push("        ld e,a");
      lines.push("        ld d,0");
      lines.push("        ld hl,AMY_KEYPAD_TABLE");
      lines.push("        add hl,de");
      lines.push("        ld a,(hl)");
      lines.push("        ld (KEYPAD_1),a");
    }

      if (usesJoypad2) {
      lines.push("        ld a,($73EF)");
      lines.push("        and $4F");
      lines.push("        ld b,a");
      lines.push("        and $40");
      lines.push("        rlca");
      lines.push("        ld c,a");
      lines.push("        ld a,b");
      lines.push("        and $0F");
      lines.push("        or c");
      lines.push("        ld b,a");
      lines.push("        ld a,($73F1)");
      lines.push("        and $4F");
      lines.push("        ld c,a");
      lines.push("        and $40");
      lines.push("        or b");
      lines.push("        ld b,a");
      lines.push("        ld a,c");
      lines.push("        cpl");
      lines.push("        and $0F");
      lines.push("        ld e,a");
      lines.push("        ld a,e");
      lines.push("        cp 8");
      lines.push("        jr nz,AMY_NO_BUTTON3_2");
      lines.push("        ld a,b");
      lines.push("        or $20");
      lines.push("        ld b,a");
      lines.push("AMY_NO_BUTTON3_2:");
      lines.push("        ld a,e");
      lines.push("        cp 4");
      lines.push("        jr nz,AMY_NO_BUTTON4_2");
      lines.push("        ld a,b");
      lines.push("        or $10");
      lines.push("        ld b,a");
      lines.push("AMY_NO_BUTTON4_2:");
      lines.push("        ld a,b");
      lines.push("        ld (JOYPAD_2),a");
      if (usesKeypad2) {
        lines.push("        ld d,0");
        lines.push("        ld hl,AMY_KEYPAD_TABLE");
        lines.push("        add hl,de");
        lines.push("        ld a,(hl)");
        lines.push("        ld (KEYPAD_2),a");
      }
      } else if (usesKeypad2) {
      lines.push("        ld a,($73F1)");
      lines.push("        cpl");
      lines.push("        and $0F");
      lines.push("        ld e,a");
      lines.push("        ld d,0");
      lines.push("        ld hl,AMY_KEYPAD_TABLE");
      lines.push("        add hl,de");
      lines.push("        ld a,(hl)");
      lines.push("        ld (KEYPAD_2),a");
      }
    }

    // Named timers are advanced here too: this shape was chosen without
    // looking at them, and a program with timers and compact controllers
    // otherwise never saw a timer fire.
    if (caps.needsAmyTimers) emitAmyTimerUpdate(lines, caps.amyTimers);

    lines.push("        pop hl");
    lines.push("        pop de");
    lines.push("        pop bc");
    lines.push("        pop af");
    lines.push("        ret");
    lines.push("");
    if (usesKeypad1 || usesKeypad2) {
      lines.push("AMY_KEYPAD_TABLE:");
      lines.push("        db $FF,8,4,5,$FF,7,11,2,$FF,10,0,9,3,1,6,$FF");
      lines.push("");
    }
    emitJoypadPressedWaitWrapper();
    return;
  }

  lines.push("        push af");
    if (caps.needsVdpGuardPending) emitVdpGuardEarlyReturn("AMY_NMI_CHECK_REENTRANCY");
    emitNoNmiEarlyReturn("AMY_NMI_READ_STATUS");
    lines.push("        in a,(VDP_CTRL_PORT)");
  if (caps.needsControllers || caps.needsNmiFlagShadow) {
    lines.push("        ld (NMI_FLAG),a");
  }
  if (caps.needsControllers || caps.needsVdpStatusShadow) {
    lines.push("        ld (VDP_STATUS),a");
  }
  lines.push("AMY_NMI_CONTINUE:");
  lines.push("        push bc");
  lines.push("        push de");
  lines.push("        push hl");
  lines.push("        push ix");
  lines.push("        push iy");
  // The alternate set is saved for the code between here and the music and
  // sound update: the 120-colour effect, the controller decoder, the user
  // hook and the voice queue. The frame counter and the timers are generated
  // right here and use only A, DE and HL. When nothing else sits in that
  // span, saving AF', BC', DE', HL' protected nothing: skip it.
  const needsAlternateSet = !!(caps.needs120c || caps.needsControllers
    || (caps.needsUserFrameHook && caps.userFrameHookLabel) || caps.needsVoiceQueue);
  if (needsAlternateSet) {
    lines.push("        ex af,af'");
    lines.push("        push af");
    lines.push("        exx");
    lines.push("        push bc");
    lines.push("        push de");
    lines.push("        push hl");
  }
  if (caps.needs120c) {
    lines.push("        call AMY_120C_UPDATE");
  }
  emitNmiControllerService(lines, caps);
  emitNmiFrameCounterService(lines, caps);
  if (caps.needsAmyTimers) {
    emitAmyTimerUpdate(lines, caps.amyTimers);
  }
  if (caps.needsUserFrameHook && caps.userFrameHookLabel) {
    lines.push("        ld a,(NO_NMI)");
    lines.push("        or a");
    lines.push("        jr nz,AMY_SKIP_USER_FRAME_HOOK");
    lines.push("        ld a,1");
    lines.push("        ld (NO_NMI),a");
    lines.push(`        call ${caps.userFrameHookLabel}`);
    lines.push("        xor a");
    lines.push("        ld (NO_NMI),a");
    lines.push("AMY_SKIP_USER_FRAME_HOOK:");
  }
  if (caps.needsVoiceQueue) {
    lines.push("        call AMY_VOICE_UPDATE");
  }
  if (needsAlternateSet) {
    lines.push("        pop hl");
    lines.push("        pop de");
    lines.push("        pop bc");
    lines.push("        exx");
    lines.push("        pop af");
    lines.push("        ex af,af'");
  }
  emitNmiMusicSoundService(lines, caps);
  lines.push("        pop iy");
  lines.push("        pop ix");
  lines.push("        pop hl");
  lines.push("        pop de");
  lines.push("        pop bc");
  if (caps.needsSpinner) {
    lines.push("        ld a,(SPINNER_ENABLED)");
    lines.push("        or a");
    lines.push("        jr z,AMY_NMI_END");
    lines.push("        ei");
    lines.push("AMY_NMI_END:");
  }
  lines.push("        pop af");
  lines.push("        ret");
  lines.push("");

  if (caps.needsSpinner) {
    lines.push("AMY_SPINNER_INT:");
    lines.push("        push af");
    lines.push("        push hl");
    lines.push("        call $1F88");
    lines.push("        pop hl");
    lines.push("        pop af");
    lines.push("        ei");
    lines.push("        reti");
    lines.push("");
  }

  emitJoypadPressedWaitWrapper();

  emitControllerDecodeRoutine(lines, caps);

  emitSoundDummyTable(lines, caps);
}

// ---------------------------------------------------------------------------
// Machine-level runtime ("pro floor"). Reached only when the program uses one
// of: on nmi ... raw, on vblank ... saving, controllers manual, poll
// controllers, service vblank, service sound. Every other program goes
// through emitStandardLegacyRuntime() and keeps its bytes.
// ---------------------------------------------------------------------------

// What the handler itself needs saved for the services it runs, as register
// pairs: bc de hl ix iy, afx (AF') and exx (BC' DE' HL').
export function frameHandlerServiceRegisters(caps) {
  const needs = new Set();
  const add = (...names) => names.forEach((name) => needs.add(name));
  if (caps.needs120c || caps.needsVoiceQueue) add("bc", "de", "hl", "ix", "iy", "afx", "exx");
  if (caps.needsControllers) {
    add("bc", "de", "hl");
    // The general decoder walks the pad cells with IX and parks A in AF'.
    if (caps.controllerBackend !== "bios_decoder") add("ix", "afx");
  }
  if (caps.needsFrameCounter) add("hl");
  if (caps.needsAmyTimers) add("de", "hl");
  // OS7 PLAY_SOUNDS / UPDATE_SOUND_ADDR and the Amy music scheduler walk the
  // sound areas with IX and IY.
  if (caps.needsSound || caps.needsMusic) add("bc", "de", "hl", "ix", "iy");
  return needs;
}

const MACHINE_SAVE_ORDER = ["bc", "de", "hl", "ix", "iy"];

function describeSavedRegisters(set) {
  const names = ["AF", ...MACHINE_SAVE_ORDER.filter((name) => set.has(name)).map((name) => name.toUpperCase())];
  if (set.has("afx")) names.push("AF'");
  if (set.has("exx")) names.push("BC'", "DE'", "HL'");
  return names.join(" ");
}

function machineHandlerCaps(caps, machine) {
  const manual = !!machine.controllersManual;
  if (!manual) return caps;
  const nmiCaps = {
    ...caps,
    needsControllers: false,
    usesJoypadPressed1: false,
    usesJoypadPressed2: false,
    usesJoypadReleased1: false,
    usesJoypadReleased2: false
  };
  nmiCaps.needsNmiAckOnly = nmiCaps.needsNmi && !nmiCaps.needs120c && !nmiCaps.needsSound && !nmiCaps.needsVoiceQueue
    && !nmiCaps.needsUserFrameHook && !nmiCaps.needsAmyTimers;
  return nmiCaps;
}

function emitSpinnerInterruptRoutine(lines) {
  lines.push("AMY_SPINNER_INT:");
  lines.push("        push af");
  lines.push("        push hl");
  lines.push("        call $1F88");
  lines.push("        pop hl");
  lines.push("        pop af");
  lines.push("        ei");
  lines.push("        reti");
  lines.push("");
}

// `on vblank Hook saving ...`: one flexible handler. It saves the listed
// registers plus what its own services need, and nothing else.
function emitSavingFrameHandler(lines, caps, machine) {
  const hookSet = new Set();
  for (const name of machine.hookSaving) {
    if (name === "alt") { hookSet.add("afx"); hookSet.add("exx"); }
    else if (name !== "af") hookSet.add(name);
  }
  const serviceSet = frameHandlerServiceRegisters(caps);
  const saved = new Set([...hookSet, ...serviceSet]);
  const hasServices = caps.needsControllers || caps.needsSound || caps.needsMusic || caps.needsFrameCounter
    || caps.needsAmyTimers || caps.needs120c || caps.needsVoiceQueue || caps.needsSpinner;
  lines.push(`; amy: on vblank hook declared 'saving ${machine.hookSaving.join(", ")}'.`);
  lines.push(`; amy: this handler saves ${describeSavedRegisters(saved)}${serviceSet.size ? ` (its own services need ${describeSavedRegisters(serviceSet)})` : ""}.`);
  lines.push(`; amy: ${hasServices ? "NO_NMI still suspends the whole handler; " : "no NO_NMI test; "}no re-entry guard around the hook.`);
  lines.push("Nmi:");
  lines.push("        push af");
  if (caps.needsVdpGuardPending) emitNmiVdpGuardEarlyReturn(lines, caps, hasServices ? "AMY_NMI_CHECK_REENTRANCY" : "AMY_NMI_READ_STATUS");
  if (hasServices) emitNmiNoNmiEarlyReturn(lines, caps, "AMY_NMI_READ_STATUS");
  lines.push("        in a,(VDP_CTRL_PORT)");
  if (caps.needsControllers || caps.needsNmiFlagShadow) lines.push("        ld (NMI_FLAG),a");
  if (caps.needsControllers || caps.needsVdpStatusShadow) lines.push("        ld (VDP_STATUS),a");
  for (const name of MACHINE_SAVE_ORDER) if (saved.has(name)) lines.push(`        push ${name}`);
  if (saved.has("afx")) {
    lines.push("        ex af,af'");
    lines.push("        push af");
  }
  if (saved.has("exx")) {
    lines.push("        exx");
    lines.push("        push bc");
    lines.push("        push de");
    lines.push("        push hl");
  }
  if (caps.needs120c) lines.push("        call AMY_120C_UPDATE");
  emitNmiControllerService(lines, caps);
  emitNmiFrameCounterService(lines, caps);
  if (caps.needsAmyTimers) emitAmyTimerUpdate(lines, caps.amyTimers);
  lines.push(`        call ${caps.userFrameHookLabel}`);
  if (caps.needsVoiceQueue) lines.push("        call AMY_VOICE_UPDATE");
  if (saved.has("exx")) {
    lines.push("        pop hl");
    lines.push("        pop de");
    lines.push("        pop bc");
    lines.push("        exx");
  }
  if (saved.has("afx")) {
    lines.push("        pop af");
    lines.push("        ex af,af'");
  }
  emitNmiMusicSoundService(lines, caps);
  for (const name of [...MACHINE_SAVE_ORDER].reverse()) if (saved.has(name)) lines.push(`        pop ${name}`);
  if (caps.needsSpinner) {
    lines.push("        ld a,(SPINNER_ENABLED)");
    lines.push("        or a");
    lines.push("        jr z,AMY_NMI_END");
    lines.push("        ei");
    lines.push("AMY_NMI_END:");
  }
  lines.push("        pop af");
  lines.push("        ret");
  lines.push("");
}

// Routines behind `poll controllers`, `service vblank` and `service sound`.
// Each is emitted only when the program calls it.
function emitMachineServiceRoutines(lines, caps, machine, state) {
  const raw = !!machine.rawNmi;
  const manual = !!machine.controllersManual;
  const pollsInService = caps.needsControllers && !manual;
  const needsPollRoutine = machine.usesPollControllers || (machine.usesServiceVblank && pollsInService);
  const generalDecoder = caps.needsControllers && caps.controllerBackend !== "bios_decoder";
  if (needsPollRoutine && generalDecoder && !state.decodeRoutineEmitted) {
    emitControllerDecodeRoutine(lines, { ...caps, controllerBackend: null }, !state.keypadTableEmitted);
    state.decodeRoutineEmitted = true;
  }
  if (needsPollRoutine) {
    lines.push("; amy: controller poll and decode on demand. Changes AF BC DE HL"
      + `${generalDecoder ? " IX AF'" : ""}.`);
    lines.push("AMY_POLL_CONTROLLERS:");
    emitNmiControllerService(lines, { ...caps, controllerBackend: generalDecoder ? null : caps.controllerBackend }, "_POLL");
    // With the generated handler and automatic controllers, `wait` latches
    // the edges. Otherwise the poll is the only place that can.
    if (raw || manual) emitJoypadEdgeLatch(lines, caps);
    lines.push("        ret");
    lines.push("");
  }
  // Inside an owned NMI handler the services must still stand aside while
  // the main program publishes a song row or a voice command (NO_NMI).
  const gate = raw && (caps.needsMusic || caps.needsVoiceQueue);
  const emitGate = () => {
    lines.push("        ld a,(NO_NMI)");
    lines.push("        or a");
    lines.push("        ret nz");
  };
  if (machine.usesServiceVblank) {
    const needs = frameHandlerServiceRegisters({ ...caps, needsControllers: pollsInService });
    lines.push(`; amy: the frame services of this program, on demand. Changes AF${needs.size ? ` ${describeSavedRegisters(needs).replace(/^AF ?/, "")}` : ""}.`);
    lines.push("AMY_SERVICE_VBLANK:");
    if (gate) emitGate();
    if (caps.needs120c) lines.push("        call AMY_120C_UPDATE");
    if (pollsInService) lines.push("        call AMY_POLL_CONTROLLERS");
    emitNmiFrameCounterService(lines, caps, "_SVC");
    if (caps.needsAmyTimers) emitAmyTimerUpdate(lines, caps.amyTimers, "SVC_");
    if (caps.needsVoiceQueue) lines.push("        call AMY_VOICE_UPDATE");
    if (!machine.usesServiceSound) {
      emitNmiMusicSoundService(lines, caps, "_SVC");
      lines.push("        ret");
      lines.push("");
    }
  }
  if (machine.usesServiceSound) {
    if (!machine.usesServiceVblank) lines.push("; amy: music and sound update on demand. Changes AF BC DE HL IX IY.");
    lines.push("AMY_SERVICE_SOUND:");
    if (gate) emitGate();
    emitNmiMusicSoundService(lines, caps, "_SVC");
    lines.push("        ret");
    lines.push("");
  }
}

// A VBlank that arrives while the $701F marker is set is deferred: the handler
// returns without reading the VDP status and AMY_RELEASE_VDP_GUARD acknowledges
// it. Acknowledging alone drops that frame's service (controllers, sound,
// timers, frame counter). Where the generated handler provably does not touch
// the VDP beyond its status read, the release routine enters the handler
// instead: the service runs a few cycles late rather than never. `Nmi` ends
// with `ret` and saves every register it uses, so it can be entered from main
// code; the marker is already clear and the VDP interrupt flag is still set, so
// no second NMI can arrive before the handler's own status read.
// Not done (the release keeps acknowledging only) when:
// - there is an `on vblank` hook or the 120-colour service: they may set a VRAM
//   address or write a register, and the release point of a guarded transfer
//   lies between the address bytes and the data;
// - the handler belongs to the programmer (`on nmi ... raw`) or does not exist.
export function deferredVblankRunsFrameService(caps) {
  return !!caps.needsNmi && !!caps.needsVdpGuardPending && !caps.machineRuntime?.rawNmi
    && !caps.needsUserFrameHook && !caps.needs120c;
}

function routeDeferredVblankToFrameService(runtimeText, caps) {
  if (!runtimeText || !deferredVblankRunsFrameService(caps)) return runtimeText;
  return runtimeText.replace(
    /(AMY_RELEASE_VDP_GUARD:[\s\S]*?ld \(VDP_GUARD_PENDING\),a\r?\n)\s*in a,\(VDP_CTRL_PORT\)\r?\n\s*ld \(NMI_FLAG\),a\r?\n\s*ld \(VDP_STATUS\),a\r?\n\s*ret\b/,
    "$1    jp Nmi                  ; deferred VBlank: run its frame service now"
  );
}

function emitLegacyRuntime(lines, caps) {
  const machine = caps.machineRuntime;
  if (!machine) {
    emitStandardLegacyRuntime(lines, caps);
    return;
  }
  if (!caps.needsNmi && !machine.usesPollControllers && !machine.usesServiceVblank && !machine.usesServiceSound) return;
  const state = { decodeRoutineEmitted: false, keypadTableEmitted: false };
  const nmiCaps = machineHandlerCaps(caps, machine);
  const standardEmitsDecode = (candidate) => candidate.needsNmi && !candidate.needsNmiAckOnly
    && candidate.needsControllers && candidate.controllerBackend !== "bios_decoder" && candidate.controllerBackend !== "bios_cont_scan_compact"
    && (candidate.needsSound || candidate.needsMusic || candidate.needsSpinner || candidate.needsFrameCounter
      || candidate.needsUserFrameHook || candidate.needs120c);
  if (machine.rawNmi) {
    lines.push("; --- Runtime init / NMI ---");
    lines.push(`; amy: the NMI vector jumps to ${machine.rawNmi.asmLabel} ('on nmi ${machine.rawNmi.name} raw'). No handler is generated.`);
    if (caps.needsSpinner) emitSpinnerInterruptRoutine(lines);
    emitSoundDummyTable(lines, caps);
  } else if (machine.hookSaving && caps.needsUserFrameHook && caps.userFrameHookLabel) {
    lines.push("; --- Runtime init / NMI ---");
    emitSavingFrameHandler(lines, nmiCaps, machine);
    if (caps.needsSpinner) emitSpinnerInterruptRoutine(lines);
    emitJoypadEdgeWaitWrapper(lines, nmiCaps);
    if (nmiCaps.needsControllers && nmiCaps.controllerBackend !== "bios_decoder") {
      emitControllerDecodeRoutine(lines, { ...nmiCaps, controllerBackend: null });
      state.decodeRoutineEmitted = true;
    }
    emitSoundDummyTable(lines, caps);
  } else {
    if (nmiCaps.needsNmi) {
      emitStandardLegacyRuntime(lines, nmiCaps);
      state.decodeRoutineEmitted = standardEmitsDecode(nmiCaps);
      // The compact controller handler carries its own copy of the keypad table.
      state.keypadTableEmitted = !state.decodeRoutineEmitted && !nmiCaps.needsNmiAckOnly && nmiCaps.needsControllers
        && nmiCaps.controllerBackend !== "bios_decoder" && Boolean(nmiCaps.usesKeypad1 || nmiCaps.usesKeypad2);
    }
  }
  emitMachineServiceRoutines(lines, caps, machine, state);
}

export function analyzeLibraryResolution(project, asmBody) {
  return resolveSelectedLibModulesDetailed(project.selectedLibs || [], asmBody);
}

function formatAsmByteList(bytes) {
  const values = Array.from(bytes || []).map((value) => `$${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`);
  return values.join(",");
}

export function generateAsm(project, asmBody, assetDeclarations = [], metadata = {}) {
  const stripSourceMarkersForScan = (text) => String(text || "").split(/\r?\n/)
    .filter((line) => !/^\s*;\s*@amy-source-line\s+\d+\s*$/i.test(line))
    .join("\n");

  const asmBodyBase = asmBody;
  const megaCartImports = metadata?.megaCart?.imports || [];
  const megaCartRuntimeHints = [
    ...(megaCartImports.some((entry) => entry?.operation === "copy-vram") ? ["AMY_COPY_BYTES_TO_VRAM"] : []),
    ...megaCartImports
      .filter((entry) => entry?.operation === "decompress-vram" && entry?.codec)
      .map((entry) => `${String(entry.codec).toLowerCase()}_decompress`)
  ].map((symbol) => `\n${symbol}\n`).join("");
  const activeSourceText = metadata?.activeSourceText ?? project.sourceText ?? "";
  const projectAsmDependencyText = collectProjectAsmTextForDependencyScan(project, `${activeSourceText}\n${asmBodyBase}`);
  const asmBodyForDependencyScan = `${stripSourceMarkersForScan(asmBodyBase)}\n${projectAsmDependencyText}${megaCartRuntimeHints}`;
  const cartridge = metadata?.cartridge || null;
  const romTitleStart = 0x8024;
  const romCodeStart = cartridge ? romTitleStart + cartridge.bytes.length + 1 : romTitleStart;
  const forceTinySound = sourceHintsTinySound(asmBodyForDependencyScan);
  const alexisRuntimeForCaps = renderAlexisRuntime(asmBodyForDependencyScan, {
    forceTinySound,
    // Native EOS has no $701F guard protocol: its register writes stay on the firmware routine.
    // An owned NMI handler that never reads the marker gets the plain writes too.
    plainRegisterWrites: metadata?.buildTarget?.platform === "adam-native-program" || !!metadata?.machineRuntime?.vdpMarkerUnread
  });
  const runtimeCaps = inferRuntimeCapabilities(
    project,
    `${asmBodyForDependencyScan}\n${alexisRuntimeForCaps || ""}`,
    `${activeSourceText}\n${projectAsmDependencyText}`,
    activeSourceText
  );
  if (metadata?.needsFrameCounter) {
    runtimeCaps.needsFrameCounter = true;
    runtimeCaps.needsNmi = true;
    runtimeCaps.needsNmiAckOnly = runtimeCaps.needsNmi && !runtimeCaps.needsControllers && !runtimeCaps.needsSound;
  }
  if (metadata?.onFrameHook?.asmLabel) {
    runtimeCaps.needsUserFrameHook = true;
    runtimeCaps.userFrameHookLabel = metadata.onFrameHook.asmLabel;
    runtimeCaps.needsNmi = true;
    runtimeCaps.needsNmiAckOnly = false;
  }
  if (Array.isArray(metadata?.amyTimers) && metadata.amyTimers.length) {
    runtimeCaps.needsAmyTimers = true;
    runtimeCaps.amyTimers = metadata.amyTimers;
    runtimeCaps.needsNmi = true;
    runtimeCaps.needsNmiAckOnly = false;
  }
  // Machine-level forms. `machineRuntime` stays undefined for every program
  // that uses none of them, and nothing below changes.
  {
    const declared = metadata?.machineRuntime || null;
    const usesPollControllers = /\bAMY_POLL_CONTROLLERS\b/.test(asmBodyForDependencyScan);
    const usesServiceVblank = /\bAMY_SERVICE_VBLANK\b/.test(asmBodyForDependencyScan);
    const usesServiceSound = /\bAMY_SERVICE_SOUND\b/.test(asmBodyForDependencyScan);
    if (isColecoOs7MemoryProfile(project.memoryProfile)
        && (declared?.rawNmi || declared?.hookSaving || declared?.controllersManual || usesPollControllers || usesServiceVblank || usesServiceSound)) {
      runtimeCaps.machineRuntime = {
        rawNmi: declared?.rawNmi || null,
        hookSaving: declared?.hookSaving || null,
        controllersManual: !!declared?.controllersManual,
        vdpMarkerUnread: !!declared?.vdpMarkerUnread,
        usesPollControllers,
        usesServiceVblank,
        usesServiceSound
      };
      if (declared?.rawNmi) {
        runtimeCaps.needsNmi = true;
        runtimeCaps.needsNmiAckOnly = false;
      }
    }
  }
  const nativeEos = metadata?.buildTarget?.platform === "adam-native-program";
  const asmBodyWithRuntimeInitBase = isColecoOs7MemoryProfile(project.memoryProfile)
    ? injectSgmRamStartup(injectSystemInitInline(asmBodyBase, runtimeCaps))
    : nativeEos ? injectNativeEosInitInline(asmBodyBase, runtimeCaps) : asmBodyBase;
  // With manual controllers or an owned NMI the poll latches the edges; `wait` must not latch them again.
  const asmBodyWithRuntimeInitRaw = (runtimeCaps.machineRuntime?.controllersManual || runtimeCaps.machineRuntime?.rawNmi)
    ? asmBodyWithRuntimeInitBase
    : routeWaitsThroughJoypadEdgeCapture(asmBodyWithRuntimeInitBase, runtimeCaps);
  const asmBodyWithNativeFrameHalts = nativeEos
    ? routeNativeEosFrameHalts(asmBodyWithRuntimeInitRaw, runtimeCaps)
    : asmBodyWithRuntimeInitRaw;
  const asmBodyWithNativeControllers = nativeEos
    ? routeNativeEosControllerReads(asmBodyWithNativeFrameHalts)
    : asmBodyWithNativeFrameHalts;
  const asmBodyWithNativeSprites = nativeEos
    ? routeNativeEosSpriteUpdates(asmBodyWithNativeControllers)
    : asmBodyWithNativeControllers;
  const asmBodyWithNativeSpinner = nativeEos
    ? routeNativeEosSpinnerReads(asmBodyWithNativeSprites)
    : asmBodyWithNativeSprites;
  const asmBodyWithRuntimeInit = nativeEos
    ? relocateNativeEosRamReferences(asmBodyWithNativeSpinner, runtimeCaps)
    : asmBodyWithNativeSpinner;
  const asmBodyWithRuntimeInitForDependencyScan = `${stripSourceMarkersForScan(asmBodyWithRuntimeInit)}\n${projectAsmDependencyText}`;
  const libResolution = resolveSelectedLibModulesDetailed(project.selectedLibs || [], asmBodyWithRuntimeInitForDependencyScan);
  const selectedLibs = libResolution.paths;
  const libs = dedupeCoveredLibraryIncludes(
    resolveSelectedLibModulesDetailed(
      withRequiredAlexisLibs(project, selectedLibs, asmBodyWithRuntimeInitForDependencyScan),
      asmBodyWithRuntimeInitForDependencyScan
    ).paths
  ).sort();
  const bundles = (project.selectedBundles || []).slice().sort();
  const comps = normalizeCompressionIncludes(project.selectedCompression).sort();
  const assetPaths = [
    ...(project.selectedAssets || []),
    ...assetDeclarations.map((asset) => asset.path)
  ];
  const assets = [...new Set(assetPaths.map(normalizeAsmIncludePath))].sort();
  const embeddedProjectFiles = new Map(
    (project.projectFiles || []).map((file) => [normalizeAsmIncludePath(file.path), file])
  );
  // Deferred frame service: AMY_RELEASE_VDP_GUARD must be the routed copy (it ends with `jp Nmi`).
  // A program that uses `update sprites` used to take the routine from the library file
  // coleco_vdp_guard.asm, as an include, where routeDeferredVblankToFrameService() cannot reach
  // it: such a program still lost the frame service of a VBlank that arrived inside a marker.
  // The file holds that one routine, so it is left out of the includes and the routine comes
  // from the runtime catalogue like in every other program.
  const GUARD_RELEASE_LIB = "src/alexis_lib/coleco_vdp_guard.asm";
  const routeGuardReleaseFromCatalogue = !nativeEos && deferredVblankRunsFrameService(runtimeCaps)
    && libs.map(normalizeAsmIncludePath).includes(GUARD_RELEASE_LIB);
  const libsForListing = routeGuardReleaseFromCatalogue ? libs.filter((path) => normalizeAsmIncludePath(path) !== GUARD_RELEASE_LIB) : libs;
  const { headerIncludes, codeIncludes: libCodeIncludes } = splitHeaderAndCodeIncludes(libsForListing);
  const fx16RandomIncluded = libCodeIncludes.includes("src/alexis_lib/coleco_math_fx16_random.asm");
  const excludedRuntimeSourcePaths = expandCoveredLibrarySourcePaths(libCodeIncludes);
  // If a concrete .asm library file is already included, do not auto-emit runtime helpers
  // sourced from that same file. This avoids duplicate symbol bodies and silent address drift.
  const alexisRuntimeRaw = renderAlexisRuntime((nativeEos ? asmBodyWithRuntimeInitForDependencyScan : asmBodyForDependencyScan)
    + (routeGuardReleaseFromCatalogue ? "\n    call AMY_RELEASE_VDP_GUARD\n" : ""), {
    forceTinySound,
    excludedSourcePaths: excludedRuntimeSourcePaths,
    plainRegisterWrites: nativeEos || !!metadata?.machineRuntime?.vdpMarkerUnread
  });
  const alexisRuntime = nativeEos
    ? routeNativeEosControllerReads(routeNativeEosFrameHalts(relocateNativeEosRamReferences(alexisRuntimeRaw, runtimeCaps), runtimeCaps))
    : routeDeferredVblankToFrameService(alexisRuntimeRaw, runtimeCaps);
  // The transpiler has already removed inactive compile-time branches. Scanning the
  // original source here would resurrect codec dependencies from disabled pictures
  // or decompress statements; the generated ASM and active asset declarations are
  // the authoritative inputs for final runtime selection.
  const dependencyScanText = `${asmBodyWithRuntimeInitForDependencyScan}${megaCartRuntimeHints}`;
  const inferredCompression = inferRequiredCompressionIncludes(dependencyScanText, assetDeclarations);
  const compIncludes = [...new Set([...comps.map(normalizeAsmIncludePath), ...inferredCompression.map(normalizeAsmIncludePath)])];

  const lines = [];
  lines.push("; ----------------------------------------------");
  lines.push(`; Amy Studio build: ${project.projectName}`);
  lines.push("; Compile with AmysCVAssembly.");
  lines.push(`; Memory profile: ${project.memoryProfile || "unspecified"}`);
  for (const replacement of libResolution.replacements) {
    const resolvedText = replacement.resolved.length
      ? replacement.resolved.join(", ")
      : "(omitted; no referenced symbols)";
    lines.push(`; Method 2 lib resolution: ${replacement.umbrella} -> ${resolvedText}`);
  }
  lines.push("; ----------------------------------------------");
  lines.push("");

  if (nativeEos) lines.push(...buildNativeEosPreamble(runtimeCaps));

  if (isColecoOs7MemoryProfile(project.memoryProfile)) {
    lines.push(...buildLegacyGeneratedHeaders(
      {
        ...runtimeCaps,
        needsRandomSeed: runtimeCaps.needsRandomSeed || fx16RandomIncluded
      },
      `${asmBodyWithRuntimeInit}\n${alexisRuntime || ""}`,
      { romTitleStart, romCodeStart }
    ));
    lines.push("");
  }

  for (const inc of headerIncludes) lines.push(`include "${inc}"`);
  if (headerIncludes.length) lines.push("");

  if (isColecoOs7MemoryProfile(project.memoryProfile)) {
    lines.push("; --- ColecoVision header ---");
    lines.push("        org     $8000");
    lines.push("");
    if (cartridge) lines.push("        db $AA,$55        ; use default ColecoVision title screen");
    else lines.push("        db $55,$AA        ; no default ColecoVision title screen");
    lines.push("        dw 0              ; no sprite table copy");
    lines.push("        dw 0              ; unused");
    lines.push("        dw OS7_WORK_BUFFER ; OS7 graphics-transform work buffer");
    lines.push("        dw 0              ; unused");
    lines.push("        dw Start          ; cartridge entry point");
    lines.push("        db $C9,0,0        ; RST $08");
    lines.push("        db $C9,0,0        ; RST $10");
    lines.push("        db $C9,0,0        ; RST $18");
    lines.push("        db $C9,0,0        ; RST $20");
    lines.push("        db $C9,0,0        ; RST $28");
    lines.push("        db $C9,0,0        ; RST $30");
    if (runtimeCaps.needsSpinner) lines.push("        jp AMY_SPINNER_INT ; RST $38 / spinner");
    else lines.push("        db $C9,0,0        ; RST $38 / spinner");
    if (runtimeCaps.machineRuntime?.rawNmi) lines.push(`        jp ${runtimeCaps.machineRuntime.rawNmi.asmLabel} ; NMI vector: on nmi ${runtimeCaps.machineRuntime.rawNmi.name} raw`);
    else if (runtimeCaps.needsNmi) lines.push("        jp Nmi            ; NMI vector");
    else lines.push("        db $C9,0,0        ; NMI vector inactive");
    lines.push("");
    if (cartridge) {
      lines.push("; --- BIOS title metadata ($8024) ---");
      lines.push("AMY_CARTRIDGE_TITLE:");
      lines.push(`        db ${formatAsmByteList(cartridge.bytes)},$00`);
      lines.push("");
    }
    emitLegacyRuntime(lines, runtimeCaps);
  }

  if (libCodeIncludes.length || compIncludes.length) {
    lines.push("; --- Runtime includes ---");
    for (const inc of libCodeIncludes) lines.push(`include "${inc}"`);
    for (const inc of compIncludes) lines.push(`include "${inc}"`);
    lines.push("");
  }

  if (alexisRuntime) {
    // Preserve the regular frame count, fallback and controller-edge wrappers.
    // `pcm manual`: the program pumps with `pump pcm`; `wait` keeps its plain form.
    const runtime = runtimeCaps.needsPcm && !/\bAMY_PCM_MANUAL\b/.test(asmBodyBase)
      ? alexisRuntime.replace(/(AMY_WAIT_FRAMES_SAFE_NMI_ON:\r?\n\s*xor a\r?\n\s*ld \(NMI_FLAG\),a)/i,
          "$1\n    push de\n    push hl\n    call AMY_PCM_FRAME\n    pop hl\n    pop de\n    jr c,AMY_WAIT_FRAMES_SAFE_NMI_ON_DONE")
      : alexisRuntime;
    lines.push(runtime);
    lines.push("");
  }
  if (runtimeCaps.needsPcm) lines.push(renderColecoPcmRuntime(runtimeCaps.needsSound, runtimeCaps.needsSampledVoice), "");
  if (runtimeCaps.needsSampledVoice) lines.push(renderColecoSampledVoiceRuntime(), "");

  if (bundles.length) {
    lines.push("; --- Selected SDCC bundles ---");
    for (const bundle of bundles) lines.push(`; bundle: ${bundle}`);
    lines.push("; Port selected routines before direct assembly.");
    lines.push("");
  }

  if (assets.length) {
    lines.push("; --- Project assets ---");
    for (const assetPath of assets) {
      const safePath = assetPath.replace(/\\/g, "/");
      const assetLabel = assetLabelForPath(safePath, assetDeclarations);
      lines.push(`${assetLabel}:`);
      const embeddedFile = embeddedProjectFiles.get(safePath);
      if (embeddedFile) {
        lines.push(...formatInlineDbLines(decodeProjectFileBytes(embeddedFile)));
      } else {
        lines.push(`    incbin "${safePath}"`);
      }
      if (runtimeCaps.needsPcm) lines.push(`${assetLabel}_AMY_PCM_END:`);
    }
    lines.push("");
  }

  lines.push("; --- Program ---");
  lines.push(asmBodyWithRuntimeInit.trimEnd());
  if (asmBodyWithRuntimeInit.includes("; Amy native FujiNet mailbox") &&
      !/^\s*include\s+"include\/fujinet_mailbox\.inc"/im.test(asmBodyWithRuntimeInit)) {
    lines.push('include "include/fujinet_mailbox.inc"');
  }
  lines.push("");

  if (metadata?.fujinetCartridgeImage) {
    // The FujiNet cartridge maps its mailbox over $F800-$FFFF and keeps it live
    // only for an exact 32 KiB image carrying "FUJI" at $FCFC. FORG runs after
    // the optimizer, pads with $FF and refuses to move backward.
    lines.push("; --- FujiNet cartridge image ---");
    lines.push("AMY_PROGRAM_END:");
    lines.push('        forg    $7800,"a FujiNet cartridge program must end below the mailbox at $F800 (30 KiB)"');
    lines.push("        forg    $7CFC");
    lines.push('        db      "FUJI"');
    lines.push("        forg    $8000");
    lines.push("");
  }

  return lines.join("\n");
}
