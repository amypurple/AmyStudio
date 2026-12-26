import { parseTypedSpeech } from "./typedSpeech.js";

// SP0256-AL2 ROM addresses in the same order as tools/decode-sp0256-phrases.mjs.
// MUTE POINT phonemes use a neutral AL2 variant when the chip has several.
const ALLOPHONES = {
  OY: 0x05, AY: 0x06, EH: 0x07, K: 0x2A, P: 0x09, JH: 0x0A,
  N: 0x0B, IH: 0x0C, T: 0x11, R: 0x0E, AX: 0x0F, M: 0x10,
  DH: 0x12, IY: 0x13, EY: 0x14, D: 0x15, UW: 0x1F, AO: 0x17,
  AA: 0x18, Y: 0x31, AE: 0x1A, HH: 0x1B, B: 0x1C, TH: 0x1D,
  UH: 0x1E, AW: 0x20, V: 0x23, G: 0x24, SH: 0x25, ZH: 0x26,
  RR: 0x27, F: 0x28, Z: 0x2B, NG: 0x2C, L: 0x2D, W: 0x2E,
  CH: 0x32, ER: 0x33, OW: 0x35, S: 0x37, AH: 0x0F
};
const PAUSES = { ".": 0x02, ",": 0x04, Q: 0x00 };

export function encodeTypedSp0256Speech(text, { mode = "english" } = {}) {
  const { phonemes } = parseTypedSpeech(text, mode);
  const bytes = [];
  let spoken = false;
  for (const { name, repeats = 1 } of phonemes) {
    if (Object.hasOwn(PAUSES, name)) {
      if (spoken && !Object.values(PAUSES).includes(bytes.at(-1))) bytes.push(PAUSES[name]);
      else if (bytes.length && PAUSES[name] > bytes.at(-1)) bytes[bytes.length - 1] = PAUSES[name];
      continue;
    }
    if (!Object.hasOwn(ALLOPHONES, name)) {
      throw new Error(`No SP0256 pronunciation for phoneme '${name}'. Check the bracketed pronunciation.`);
    }
    spoken = true;
    for (let i = 0; i < repeats; i++) bytes.push(ALLOPHONES[name]);
  }
  if (!spoken) throw new Error("Enter text containing a spoken sound.");
  return Uint8Array.from([...bytes, 0xFF]);
}

export function formatTypedSp0256Source(name, bytes) {
  if (!/^[a-z_]\w*$/i.test(name)) throw new Error("Data label must be an Amy identifier.");
  const routine = "Speak" + name;
  const data = name + "Allophones";
  const rows = [`data ${data} bytes`];
  for (let i = 0; i < bytes.length; i += 16) {
    rows.push("  " + Array.from(bytes.slice(i, i + 16), (value) =>
      "$" + value.toString(16).toUpperCase().padStart(2, "0")).join(","));
  }
  rows.push("end data", "", `sub ${routine}:`, "  u8 VoiceModule = 0", "  voice detect into VoiceModule",
    "  voice reset VoiceModule", `  voice speak ${data} using VoiceModule`, "  return", "end sub");
  return { routine, source: rows.join("\n") };
}
