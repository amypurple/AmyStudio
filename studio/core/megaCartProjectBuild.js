import { buildMegaCartImage } from "./megaCartImage.js";
import { buildMegaCartLinkMap } from "./megaCartLinkMap.js";
import { projectFileBytes } from "./utils/projectFiles.js";
import { fingerprintBuildInputs } from "./incrementalBuildCache.js";

function normalizedPath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^@project\//i, "");
}

function sourceDescriptor(source) {
  return typeof source === "string"
    ? { path: source, kind: /\.(?:asm|inc)$/i.test(source) ? "asm" : "asset" }
    : source || {};
}

function findProjectFile(project, path) {
  const wanted = normalizedPath(path).toLowerCase();
  return (project.projectFiles || []).find((entry) => normalizedPath(entry.path).toLowerCase() === wanted) || null;
}

function requiredProjectFileBytes(file, context) {
  if (typeof file?.base64 !== "string" || !file.base64) {
    throw new Error(`${context} has no embedded file content. MegaCart project files must provide non-empty base64 data.`);
  }
  const bytes = projectFileBytes(file);
  if (!bytes.length) throw new Error(`${context} is empty.`);
  return bytes;
}

function normalizedAssembly(result, logicalStart, logicalEnd) {
  const bytes = result instanceof Uint8Array
    ? result
    : result?.bytes || result?.binary;
  if (!(bytes instanceof Uint8Array)) throw new TypeError("MegaCart ASM compiler must return bytes or { bytes, symbols, sourceDebugMap }.");
  const symbols = Object.entries(result?.symbols || {})
    .filter(([, address]) => Number.isInteger(address) && address >= logicalStart && address < logicalEnd)
    .map(([name, address]) => ({ name, address }));
  return { bytes, symbols, sourceMap: result?.sourceDebugMap || result?.sourceMap || null };
}

export function projectFileContentFingerprint(entry) {
  return fingerprintBuildInputs(projectFileBytes(entry));
}

export function megaCartOutputFingerprint({ output, project, sizeKb, buildSignature = "" }) {
  const parts = [sizeKb, buildSignature, JSON.stringify({
    name: output.name || "",
    type: output.type || "",
    bank: Number(output.bank),
    exports: Array.isArray(output.exports) ? output.exports : [],
    sources: (output.sources || []).map((source) => sourceDescriptor(source))
  })];
  for (const rawSource of output.sources || []) {
    const source = sourceDescriptor(rawSource);
    const file = findProjectFile(project, source.path);
    parts.push(normalizedPath(source.path).toLowerCase(), source.kind || "");
    if (!file) {
      parts.push("missing");
      continue;
    }
    parts.push(projectFileBytes(file));
  }
  return fingerprintBuildInputs(...parts);
}

function outputCacheKey(output) {
  return `${Number(output.bank)}:${String(output.name || "").toLowerCase()}`;
}

function bankSourceSymbols(source, filename) {
  const imports = new Map();
  const exports = [];
  const text = source.replace(/^[\t ]*(import[\t ]+fixed|export)[\t ]+([^;\r\n']+)(?:[;'][^\r\n]*)?$/gim, (_, directive, list) => {
    const names = list.split(",").map((name) => name.trim());
    if (names.some((name) => !/^[A-Za-z_]\w*$/.test(name))) {
      throw new Error(`${filename}: invalid MegaCart ${directive} symbol list.`);
    }
    if (/^export/i.test(directive)) exports.push(...names);
    else for (const name of names) imports.set(name.toLowerCase(), name);
    return "";
  });
  return { text, imports, exports };
}

function resolveFixedSymbol(result, name) {
  const key = name.toLowerCase();
  const candidates = [key, ...["uvar", "udata", "uproc", "ufunc"].map((kind) => `amy_${kind}_${key}`)];
  const addresses = new Set(Object.entries(result?.symbols || {})
    .filter(([symbol]) => candidates.includes(symbol.toLowerCase()))
    .map(([, address]) => address));
  if (addresses.size !== 1) throw new Error(`MegaCart fixed import '${name}' is ${addresses.size ? "ambiguous" : "undefined"}.`);
  const [address] = addresses;
  if (!Number.isInteger(address) || address < 0x6000 || address >= 0xC000) {
    throw new Error(`MegaCart fixed import '${name}' must be in RAM or the fixed ROM window.`);
  }
  return address;
}

export async function buildMegaCartProject({
  project,
  manifest,
  fixedBank,
  fixedSymbols = [],
  fixedSourceMap = null,
  compileAsm,
  compileAmyBank = null,
  compileFixed = null,
  incrementalCache = null,
  buildSignature = ""
}) {
  if (manifest?.target?.platform !== "colecovision-megacart") return null;
  const sizeKb = Number(manifest.target.romSizeKb || project?.target?.romSizeKb || 128);
  const outputs = Array.isArray(manifest.outputs) ? manifest.outputs : [];
  const fixedOutputs = outputs.filter((output) => output.type === "fixed-bank");
  if (fixedOutputs.length !== 1) throw new Error("MegaCart project requires exactly one fixed-bank output.");
  const switchableBanks = [];
  const rebuiltOutputs = [];
  const reusedOutputs = [];
  const outputFingerprints = {};
  let fixedPreview = null;
  const linkedFixedSymbols = new Map();
  for (const output of outputs.filter((entry) => entry.type === "switchable-bank")) {
    const logicalBank = Number(output.bank);
    const cacheKey = outputCacheKey(output);
    const sources = (output.sources || []).map((rawSource) => {
      const source = sourceDescriptor(rawSource);
      const file = findProjectFile(project, source.path);
      if (!file) throw new Error(`MegaCart ${output.name} cannot find '${source.path}'.`);
      const bytes = requiredProjectFileBytes(file, `MegaCart ${output.name} source '${source.path}'`);
      const symbols = ["amy", "asm"].includes(source.kind)
        ? bankSourceSymbols(new TextDecoder().decode(bytes), source.path)
        : null;
      return { source, bytes, symbols };
    });
    const imports = new Map();
    for (const { symbols } of sources) {
      for (const [key, name] of symbols?.imports || []) {
        fixedPreview ??= typeof compileFixed === "function"
          ? await compileFixed({ preview: true })
          : fixedBank;
        const address = resolveFixedSymbol(fixedPreview, name);
        linkedFixedSymbols.set(name, address);
        imports.set(key, { name, address });
      }
    }
    const sourceFingerprint = megaCartOutputFingerprint({ output, project, sizeKb, buildSignature });
    const fingerprint = imports.size ? fingerprintBuildInputs(sourceFingerprint, JSON.stringify([...imports])) : sourceFingerprint;
    outputFingerprints[output.name || `bank ${logicalBank}`] = sourceFingerprint;
    const cached = incrementalCache instanceof Map ? incrementalCache.get(cacheKey) : null;
    if (cached?.fingerprint === fingerprint) {
      switchableBanks.push(cached.bank);
      reusedOutputs.push(output.name || `bank ${logicalBank}`);
      continue;
    }
    const chunks = [];
    let symbols = [];
    let sourceMap = null;
    const asmParts = [];
    for (const { source, bytes, symbols: sourceSymbols } of sources) {
      if (source.kind === "amy") {
        if (typeof compileAmyBank !== "function") {
          throw new Error(`MegaCart ${output.name} uses Amy source '${source.path}', but no bank-local Amy compiler is available.`);
        }
        asmParts.push(await compileAmyBank(sourceSymbols.text, source.path, {
          bank: logicalBank,
          outputName: output.name || `bank${logicalBank}`
        }));
      } else if (source.kind === "asm") asmParts.push(sourceSymbols.text);
      else chunks.push(bytes);
    }
    if (asmParts.length) {
      if (chunks.length) throw new Error(`MegaCart ${output.name} cannot mix ASM and binary assets in one output yet.`);
      const equates = [...imports.values()].map(({ name, address }) => `${name} equ $${address.toString(16)}`);
      const source = [...asmParts, ...equates].join("\n");
      const assembled = normalizedAssembly(
        await compileAsm(source, `${output.name || `bank${logicalBank}`}.asm`),
        0xC000,
        0xFFC0
      );
      chunks.push(assembled.bytes);
      symbols = assembled.symbols;
      sourceMap = assembled.sourceMap;
    }
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    if (!length) throw new Error(`MegaCart ${output.name || `bank ${logicalBank}`} produced an empty switchable bank.`);
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const exports = Array.isArray(output.exports) ? [...output.exports] : [];
    const manifestExports = new Set(exports.map((name) => String(name).trim().toLowerCase()));
    for (const { symbols: sourceSymbols } of sources) {
      exports.push(...(sourceSymbols?.exports || []).filter((name) => !manifestExports.has(name.toLowerCase())));
    }
    const bank = {
      bank: logicalBank - 1,
      logicalBank,
      id: output.name || `bank ${logicalBank}`,
      bytes,
      symbols,
      exports,
      sourceMap
    };
    switchableBanks.push(bank);
    rebuiltOutputs.push(output.name || `bank ${logicalBank}`);
    if (incrementalCache instanceof Map) incrementalCache.set(cacheKey, { fingerprint, bank });
  }

  const preliminaryLinkMap = buildMegaCartLinkMap({
    sizeKb,
    fixedBank: { bytes: new Uint8Array(0), symbols: [], sourceMap: null },
    switchableBanks
  });
  const resolvedFixedBank = typeof compileFixed === "function"
    ? await compileFixed({ linkMap: preliminaryLinkMap })
    : fixedBank;
  for (const [name, address] of linkedFixedSymbols) {
    if (resolveFixedSymbol(resolvedFixedBank, name) !== address) {
      throw new Error(`MegaCart fixed import '${name}' moved during linking.`);
    }
  }
  const normalizedFixed = normalizedAssembly(resolvedFixedBank, 0x8000, 0xC000);
  const resolvedFixedSymbols = fixedSymbols.length ? fixedSymbols : normalizedFixed.symbols;
  const resolvedFixedSourceMap = fixedSourceMap || normalizedFixed.sourceMap;

  const built = buildMegaCartImage({ sizeKb, fixedBank: normalizedFixed.bytes, switchableBanks });
  const linkMap = buildMegaCartLinkMap({
    sizeKb,
    fixedBank: { bytes: normalizedFixed.bytes, symbols: resolvedFixedSymbols, sourceMap: resolvedFixedSourceMap },
    switchableBanks
  });
  return {
    ...built,
    linkMap,
    incremental: {
      rebuiltOutputs: [fixedOutputs[0].name || "fixed", ...rebuiltOutputs],
      reusedOutputs,
      outputFingerprints
    }
  };
}
