import { estimateMdkRleDecodeCycles, estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";
import { estimateDanDecodeCycles } from "./codecEstimatedan.js";
import { estimateDanRamDecodeCycles } from "./codecEstimatedanRam.js";
import {
  estimateAplibDirectCycles, estimatePletterDirectCycles, estimateMegalzDirectCycles,
  estimateExomizerDirectCycles, estimateUpkrDirectCycles
} from "./codecEstimateentropy.js";
import { estimateLightDecodeCycles } from "./codecEstimatelight.js";
import { estimateLightRamDecodeCycles } from "./codecEstimateLightRam.js";
import { estimateZxDecodeCycles } from "./codecEstimatezx.js";
import { estimateExtraRamDecodeCycles } from "./codecEstimateExtraRam.js";
import { estimateExoRamDecodeCycles } from "./codec-estimator-exo-ram.js";
import { estimateUpkrRamDecodeCycles } from "./codec-estimator-upkr-ram.js";
import { estimateEntropyRam1Cycles } from "./codecEstimateentropyRam1.js";
import { estimateAmyzFast } from "./codecEstimateamyz.js";
import { estimateAmyzTinyRamCycles } from "./amyz-tiny-ram.js";
import {
  estimateAmyzStandardDecodeCycles, estimateAmyzSharedDecodeCycles, estimateAmyzTinyDirectCycles
} from "./codecEstimateamyzStandard.js";

/**
 * Return a validated console estimate for a packed stream, or null if the
 * codec, decoder path or output size has no validated model. This API never
 * substitutes host browser time for console cycles.
 */
export function estimateCodecDecodeTiming(codec, packed, { path = "direct", outputBytes, table } = {}) {
  if (codec === "bitbuster") codec = "bitbuster12";
  if (!["direct", "ram", "ram-upload"].includes(path)) throw new RangeError("Unknown decoder path");
  if (!(packed instanceof Uint8Array)) throw new TypeError("Expected packed bytes");
  if (outputBytes !== undefined && (outputBytes < 1 || outputBytes > 6144)) return null;
  let estimate;
  let evidence = "instruction-derived and emulator-verified";
  if (codec === "mdkrle") {
    estimate = estimateMdkRleDecodeCycles(packed);
  } else if (codec === "amyz") {
    estimate = estimateAmyzStandardDecodeCycles(packed);
  } else if (codec === "amyzfast") {
    estimate = estimateAmyzFast(packed);
    evidence += "; assumes the 45-byte expanded lookup table";
  } else if (codec === "amyzshared" && table instanceof Uint8Array) {
    estimate = estimateAmyzSharedDecodeCycles(packed, table);
  } else if (codec === "amyzt" && path === "direct") {
    estimate = estimateAmyzTinyDirectCycles(packed);
  } else if (codec === "amyzt") {
    estimate = estimateAmyzTinyRamCycles(packed);
    estimate.ramUpload = estimate.ram + estimateOs7VramUploadCycles(estimate.outputBytes);
    evidence = "emulator-verified benchmark RAM adapter plus measured OS7 upload model";
  } else if (["zx0", "zx1", "zx2", "zx7"].includes(codec)) {
    estimate = estimateZxDecodeCycles(codec, packed);
  } else if (path === "direct" && ["dan1", "dan2", "dan3"].includes(codec)) {
    estimate = estimateDanDecodeCycles(codec, packed);
    evidence = "instruction-derived with an emulator-calibrated match cost";
  } else if (["dan1", "dan2", "dan3"].includes(codec)) {
    estimate = estimateDanRamDecodeCycles(codec, packed);
    evidence = "emulator-verified benchmark RAM adapter; not an Amy runtime routine";
  } else if (path === "direct" && ["msc1", "nibble", "lzf", "bitbuster12"].includes(codec)) {
    const result = estimateLightDecodeCycles(codec, packed);
    estimate = { ...result, direct: result.cycles };
  } else if (["msc1", "nibble", "lzf"].includes(codec)) {
    estimate = estimateLightRamDecodeCycles(codec, packed);
    evidence = "emulator-verified benchmark RAM adapter; not an Amy runtime routine";
  } else if (path === "direct" && codec === "aplib") {
    estimate = estimateAplibDirectCycles(packed);
  } else if (path === "direct" && codec === "pletter") {
    estimate = estimatePletterDirectCycles(packed);
  } else if (path === "direct" && codec === "megalz") {
    estimate = estimateMegalzDirectCycles(packed);
  } else if (path === "direct" && codec === "exomizer") {
    estimate = estimateExomizerDirectCycles(packed);
  } else if (path === "direct" && codec === "upkr") {
    estimate = estimateUpkrDirectCycles(packed);
  } else if (codec === "exomizer" || codec === "upkr") {
    estimate = codec === "exomizer" ? estimateExoRamDecodeCycles(packed) : estimateUpkrRamDecodeCycles(packed);
    evidence = "emulator-verified benchmark RAM adapter; not an Amy runtime routine";
  } else if (["aplib", "megalz"].includes(codec)) {
    estimate = estimateEntropyRam1Cycles(codec, packed);
    evidence = "emulator-verified benchmark RAM adapter; not an Amy runtime routine";
  } else if (["bitbuster12", "pletter"].includes(codec)) {
    estimate = estimateExtraRamDecodeCycles(codec, packed);
    evidence = "emulator-verified benchmark RAM adapter; not an Amy runtime routine";
  } else {
    return null;
  }
  if (outputBytes !== undefined && estimate.outputBytes !== outputBytes) {
    throw new Error("Decoded length does not match the expected size");
  }
  if (estimate.outputBytes < 1 || estimate.outputBytes > 6144) return null;
  return {
    codec,
    path,
    cycles: estimate[path === "ram-upload" ? "ramUpload" : path],
    outputBytes: estimate.outputBytes,
    target: "GearColeco NTSC / OS7, display and NMI off, realistic VDP",
    evidence,
    stagingBytes: path === "ram-upload" ? estimate.outputBytes : 0
  };
}

export function summarizeCodecDecodeTiming(codec, components) {
  const summary = {};
  for (const path of ["direct", "ram", "ram-upload"]) {
    const estimates = [];
    for (const { name, bytes, outputBytes } of components) {
      try {
        const result = estimateCodecDecodeTiming(codec, bytes, { path, outputBytes });
        if (!result) break;
        estimates.push({ name, ...result });
      } catch {
        // A timing parser must not invalidate an otherwise verified asset.
        break;
      }
    }
    if (!estimates.length || estimates.length !== components.length) continue;
    summary[path] = {
      target: estimates[0].target,
      evidence: estimates[0].evidence,
      ...Object.fromEntries(estimates.map(({ name, cycles }) => [`${name}Cycles`, cycles])),
      totalCycles: estimates.reduce((sum, { cycles }) => sum + cycles, 0),
      stagingBytes: Math.max(...estimates.map(({ stagingBytes }) => stagingBytes))
    };
  }
  return summary;
}

export function codecDecodeTimingSortKey(result, path) {
  const cycles = result.z80DecodeTiming?.[path]?.totalCycles;
  return Number.isSafeInteger(cycles) && cycles > 0 ? cycles : Number.POSITIVE_INFINITY;
}
