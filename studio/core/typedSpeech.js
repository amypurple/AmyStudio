import { DICT, DIPH, FRIC, ROMAN_C, ROMAN_V, SONOR, STOPS, VOWELS } from "./typedSpeechTables.js";

// Browser adaptation of the MUTE POINT voice.py signal path and phoneme model.
// The oversampled renderer uses streaming filters and its own seeded noise.
const RATE = 16000;
const LIMIT = 6 * RATE;
const TAU = 2 * Math.PI;
const MOODS = {
  grand: { contour: [0, 0, 0, 0, 0], rate: 0.92, reed: 0.5, mix: 0.40, breath: 0.03, vibrato: 0.45, accent: 3 },
  mock: { contour: [6, 1, 10, 3, -3], rate: 1.10, reed: 1.5, mix: 0.28, breath: 0.03, vibrato: 0.5, accent: 4 },
  angry: { contour: [5, 3, 1, -2, -8], rate: 0.82, reed: 0.5, mix: 0.55, breath: 0.02, vibrato: 0, accent: 5, tremolo: true },
  plead: { contour: [4, 8, 11, 8, 6], rate: 1.35, reed: 2, mix: 0.10, breath: 0.12, vibrato: 0.8, accent: 3 },
  cold: { contour: [0, 0, -1, -3, -5], rate: 1.15, reed: 0.5, mix: 0.30, breath: 0.03, vibrato: 0, accent: 2 }
};
const COMMON = {
  HELLO: "HH AX L OW1",
  WORLD: "W ER1 L D",
  GAME: "G EY1 M",
  READY: "R EH1 D IY",
  START: "S T AA1 R T",
  TEST: "T EH1 S T",
  GOOD: "G UH1 D",
  LUCK: "L AH1 K",
  PRESS: "P R EH1 S",
  FIRE: "F AY1 ER",
  LEVEL: "L EH1 V AX L",
  PLAYER: "P L EY1 ER",
  SAVE: "S EY1 V",
  YES: "Y EH1 S"
};
const segment = (ms, formants, options = {}) => ({
  ms, formants, voice: 0, aspiration: 0, noise: 0, center: 2500,
  width: 1500, nasal: 0, ...options
});

function phoneme(name, stress = false, length = 1) {
  if (Object.hasOwn(VOWELS, name)) {
    const [f1, f2, f3, ms] = VOWELS[name];
    return [segment(ms * length * (stress ? 1.25 : 1), [f1, f2, f3], { voice: 1, vowel: true, stress })];
  }
  if (Object.hasOwn(DIPH, name)) {
    const [from, to, ms] = DIPH[name];
    return [segment(ms * length * (stress ? 1.2 : 1), from, { to, voice: 1, vowel: true, stress })];
  }
  if (Object.hasOwn(SONOR, name)) {
    const [f1, f2, f3, ms, voice, kind] = SONOR[name];
    return [segment(ms, [f1, f2, f3], { voice, nasal: Number(kind === "N") })];
  }
  if (Object.hasOwn(FRIC, name)) {
    const [center, width, noise, voice, ms, locus] = FRIC[name];
    return [segment(ms, [300, locus, 2600], { center, width, noise, voice })];
  }
  if (Object.hasOwn(STOPS, name)) {
    const [center, width, noise, voiced, closure, breath, locus] = STOPS[name];
    const parts = [segment(closure, [220, locus, 2500], { voice: voiced * 0.18 }),
      segment(14, [300, locus, 2500], { center, width, noise, voice: voiced * 0.2 })];
    if (breath) parts.push(segment(breath, null, { aspiration: 0.45 }));
    return parts;
  }
  if (name === "CH" || name === "JH") {
    const voiced = name === "JH";
    return [phoneme(voiced ? "D" : "T")[0],
      segment(voiced ? 60 : 75, [300, 1900, 2600], { center: 2400, width: 700, noise: 0.5, voice: voiced ? 0.4 : 0 })];
  }
  if (name === "HH") return [segment(65, null, { aspiration: 0.6 })];
  if (name === "RR") return [segment(110, [420, 1250, 1600], { voice: 0.8, trill: true })];
  if (name === "Q") return [segment(28, null, { click: true })];
  if (name === "." || name === ",") return [segment(name === "." ? 50 : 190, null)];
  throw new Error(`Unknown phoneme '${name}'. Check the bracketed pronunciation.`);
}

function englishPhonemes(text) {
  const tokens = [];
  const words = text.toUpperCase().match(/\[[^\[\]]*\]|[A-Z']+|[,;:.?!]|[^\s]/g) || [];
  for (const word of words) {
    if (word.startsWith("[") && word.endsWith("]")) {
      tokens.push(...word.slice(1, -1).trim().split(/\s+/).filter(Boolean), ".");
    } else if (/^[,;:]$/.test(word)) {
      tokens.push(",");
    } else if (/^[.?!]$/.test(word)) {
      tokens.push(".");
    } else {
      const spelling = Object.hasOwn(COMMON, word) ? COMMON[word] : Object.hasOwn(DICT, word) ? DICT[word] : null;
      if (!spelling) throw new Error(`Unknown word '${word}'. Enter its pronunciation in brackets, e.g. [HH AX L OW1].`);
      tokens.push(...spelling.split(" "), ".");
    }
  }
  while (tokens.at(-1) === ".") tokens.pop();
  return tokens.map((token) => ({ name: token.replace(/[012]$/, ""), stress: /[12]$/.test(token) }));
}

function syllablePhonemes(text) {
  const out = [];
  let stressed = false;
  const source = text.toLowerCase().replace(/\s+/g, " ");
  for (let i = 0; i < source.length;) {
    const char = source[i++];
    if (char === "'") stressed = true;
    else if (char === "-") continue;
    else if (char === " " || ",.?".includes(char)) out.push({ name: char === " " ? "." : "," });
    else if (char === "^") {
      const value = /^[+-]?\d+/.exec(source.slice(i))?.[0];
      const vowel = out.findLast(({ name }) => Object.hasOwn(VOWELS, name) || Object.hasOwn(DIPH, name));
      if (!vowel || !value || Math.abs(Number(value)) > 24) throw new Error("Use ^ followed by a pitch from -24 to 24 after a vowel.");
      vowel.pin = Number(value);
      i += value.length;
    } else if (char === "r" && source[i] === "r") {
      i++;
      out.push({ name: "RR" });
    } else if (Object.hasOwn(ROMAN_V, char)) {
      let count = 1;
      while (source[i] === char) { i++; count++; }
      out.push({ name: ROMAN_V[char], stress: stressed, length: 1 + 0.55 * (count - 1), repeats: count });
      stressed = false;
    } else if (Object.hasOwn(ROMAN_C, char)) out.push({ name: ROMAN_C[char] });
    else throw new Error(`Unknown syllable character '${char}'. Try romanized syllables such as ka 'zuu-zuu.`);
  }
  return out;
}

function resonator() {
  let y1 = 0, y2 = 0;
  return (input, frequency, bandwidth) => {
    const radius = Math.exp(-TAU * bandwidth / RATE);
    const b = 2 * radius * Math.cos(TAU * frequency / RATE);
    const c = radius * radius;
    const output = (1 - b + c) * input + b * y1 - c * y2;
    y2 = y1;
    y1 = output;
    return output;
  };
}

function pulse(phase) {
  const p = phase - Math.floor(phase);
  if (p < 0.4) return 0.5 * (1 - Math.cos(Math.PI * p / 0.4));
  return p < 0.56 ? Math.cos(0.5 * Math.PI * (p - 0.4) / 0.16) : 0;
}

function seededNoise(text) {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 0) / 2147483648 - 1;
  };
}

function render(segments, mood, noise) {
  const vowel = segments.findLast((part) => part.vowel);
  if (vowel) vowel.ms *= 1.35;
  let next = [500, 1500, 2500];
  for (let i = segments.length - 1; i >= 0; i--) {
    const part = segments[i];
    next = part.formants ||= next;
    part.samples = Math.round(part.ms * mood.rate * RATE / 1000);
  }
  const lastPart = segments.at(-1);
  segments.push({ ...segment(30, lastPart.to || lastPart.formants), samples: 480 });
  const length = segments.reduce((total, part) => total + part.samples, 0);
  if (length > LIMIT) throw new Error("Speech is limited to six seconds per clip. Split this line into shorter clips.");
  const samples = new Float32Array(length);
  const [r1, r2, r3, fric, horn] = Array.from({ length: 5 }, resonator);
  const formants = segments[0].formants.slice();
  let pos = 0, phase = 0, voicing = 0, last = 0, reed = 0, previous = 0, noiseLast = 0;
  let low = 0, dc = 0, envelope = 0, peak = 0;
  for (const part of segments) {
    for (let i = 0; i < part.samples; i++, pos++) {
      const glide = i / part.samples;
      const contour = Math.min(3.999999, 4 * pos / length);
      const index = Math.floor(contour);
      const pitch = part.pin ?? (mood.contour[index] + (mood.contour[index + 1] - mood.contour[index]) *
        (contour - index) + (part.stress ? mood.accent * Math.sin(Math.PI * glide) : 0));
      const t = pos / RATE;
      phase += 104 * 2 ** ((pitch + mood.vibrato * Math.sin(TAU * 5.8 * t)) / 12) / RATE;
      const p = pulse(phase);
      const r = pulse(phase * mood.reed + 0.31);
      voicing += 0.025 * (part.voice - voicing);
      const trem = (mood.tremolo ? 0.82 + 0.18 * Math.sin(TAU * 31 * t) : 1) *
        (part.trill && Math.sin(TAU * 27 * t) > 0 ? 0.2 : 1);
      const n = noise();
      let signal = ((p - last) + mood.mix * (r - reed)) * voicing * trem +
        n * 0.06 * (part.aspiration + mood.breath * voicing);
      last = p; reed = r;
      for (let j = 0; j < 3; j++) {
        const from = part.formants[j];
        const to = part.to?.[j] ?? from;
        formants[j] += 0.006 * (0.93 * (from + (to - from) * glide) - formants[j]);
      }
      signal = r3(r2(r1(signal, formants[0], 70 + 110 * part.nasal),
        formants[1], 95 + 260 * part.nasal), formants[2], 150 + 300 * part.nasal);
      let value = signal - 0.8 * previous + fric(n - noiseLast, part.center, part.width) * part.noise * 0.043;
      previous = signal; noiseLast = n;
      if (part.click) value += 0.07 * (Math.sin(TAU * 1250 * i / RATE) +
        0.7 * Math.sin(TAU * 2650 * i / RATE)) * Math.exp(-520 * i / RATE);
      low += 0.74 * (value - low);
      dc += 0.065 * (low - dc);
      value = low - dc + 0.20 * horn(low - dc, 1100, 650);
      envelope += 0.015 * (Math.abs(value) - envelope);
      value /= Math.sqrt(Math.max(0.00015, envelope));
      value *= Math.min(1, pos / 96, (length - pos - 1) / 96);
      samples[pos] = value;
      peak = Math.max(peak, Math.abs(value));
    }
  }
  if (peak < 0.00001) throw new Error("Enter text containing a spoken sound.");
  for (let i = 0; i < length; i++) samples[i] *= 0.94 / peak;
  return { samples, sampleRate: RATE };
}

export function parseTypedSpeech(text, mode = "english") {
  const source = String(text || "").trim();
  if (!source || source.length > 160) throw new Error("Enter 1–160 characters of speech.");
  if (mode !== "english" && mode !== "syllables") throw new Error("Choose English or romanized syllables.");
  const phonemes = mode === "english" ? englishPhonemes(source) : syllablePhonemes(source);
  if (!phonemes.length) throw new Error("Enter text containing a spoken sound.");
  return { source, phonemes };
}

export function synthesizeTypedSpeech(text, { mode = "english", mood = "grand" } = {}) {
  if (!Object.hasOwn(MOODS, mood)) throw new Error("Choose a supported speech mood.");
  const { source, phonemes } = parseTypedSpeech(text, mode);
  const segments = phonemes.flatMap(({ name, stress, length, pin }) => {
    const parts = phoneme(name, stress, length);
    if (pin !== undefined) parts[0].pin = pin;
    return parts;
  });
  return render(segments, MOODS[mood], seededNoise(`${mode}|${mood}|${source}`));
}
