// Nominal uninterrupted rate of the native PCM pump: one write per 447 T-states.
const PCM_RATE = Math.round(3579545 / 447);
const attenuation = Array.from({ length: 16 }, (_, level) => level === 15 ? 0 : 10 ** (-level / 10));

function resample(samples, sampleRate, count) {
  const step = sampleRate / PCM_RATE;
  const output = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const start = i * step;
    const end = Math.min(samples.length, start + step);
    let sum = 0;
    for (let j = Math.floor(start); j < end; j++) {
      sum += samples[j] * (Math.min(j + 1, end) - Math.max(j, start));
    }
    output[i] = sum / (end - start);
  }
  return output;
}

export function encodeColecoPcm4(samples, sampleRate, { label = "SoundData", gainPercent = 125 } = {}) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(label)) throw new Error("Use an Amy identifier for the PCM label.");
  if (!samples.length || !Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error("No audio samples to convert.");
  const count = Math.ceil(samples.length * PCM_RATE / sampleRate);
  const byteCount = Math.ceil(count / 2);
  if (byteCount > 65535) throw new Error("PCM4 clips are limited to 65,535 packed bytes. Trim the recording first.");
  const mono = resample(samples, sampleRate, count);
  let peak = 0;
  let dc = 0;
  const dcMix = 1 - Math.exp(-2 * Math.PI * 45 / PCM_RATE);
  for (let i = 0; i < mono.length; i++) {
    dc += dcMix * (mono[i] - dc);
    mono[i] -= dc;
    peak = Math.max(peak, Math.abs(mono[i]));
  }
  const bytes = new Uint8Array(byteCount).fill(255);
  if (peak > 0) {
    const gain = 0.36 * gainPercent / (125 * peak);
    for (let i = 0; i < count; i++) {
      const fade = Math.min(1, i / 32, (count - 1 - i) / 64);
      const amplitude = Math.max(0, Math.min(1, attenuation[4] + mono[i] * gain)) * fade;
      let closest = 15;
      for (let level = 14; level >= 0; level--) {
        if (Math.abs(attenuation[level] - amplitude) < Math.abs(attenuation[closest] - amplitude)) closest = level;
      }
      const index = i >> 1;
      bytes[index] = i & 1 ? (bytes[index] & 240) | closest : (closest << 4) | 15;
    }
  }
  const lines = [`data ${label} bytes`];
  for (let i = 0; i < byteCount; i += 16) {
    lines.push("  " + Array.from(bytes.subarray(i, i + 16), value => "$" + value.toString(16).toUpperCase().padStart(2, "0")).join(","));
  }
  lines.push("end data");
  return { digitalKind: "pcm4", bytes, byteCount, nibbleCount: byteCount * 2, sampleRate: PCM_RATE,
    durationSec: byteCount * 2 / PCM_RATE, alexisSource: lines.join("\n") };
}

export function pcm4PreviewSamples(bytes) {
  const samples = new Float32Array(bytes.length * 2);
  const dcMix = 1 - Math.exp(-2 * Math.PI * 45 / PCM_RATE);
  let dc = 0;
  for (let i = 0; i < samples.length; i++) {
    const byte = bytes[i >> 1];
    const value = attenuation[i & 1 ? byte & 15 : byte >> 4];
    dc += dcMix * (value - dc);
    samples[i] = value - dc;
  }
  return samples;
}
