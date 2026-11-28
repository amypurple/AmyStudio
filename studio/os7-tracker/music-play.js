// music-play.js - what the ColecoVision plays: a frame-by-frame model of the OS7
// sound engine and of Amy's Tiny Sound driver, then an SN76489 render.
// The OS7 part is os7music.py's model (checked against the real BIOS); the Tiny
// part follows the driver source (coleco_tiny_sound.asm).
import { TINY_NOTES, tinyIndex, STEEL_DRUM, FPS } from './music-core.js';

export function envValues(atn, av, ap, n) {
  let step = av >> 4; if (step > 7) step -= 16;
  const vals = av & 15, per = ap >> 4, first = ap & 15;
  const out = []; let a = atn, left = first, k = vals - 1;
  for (let f = 0; f < n; f++) {
    out.push(Math.max(0, Math.min(15, a)));
    left -= 1;
    if (left === 0 && k > 0) { a += step; k -= 1; left = per; }
  }
  return out;
}
function sweepValues(n0, nv, pf, fs) {
  const per = pf >> 4, first = pf & 15; const out = []; let n = n0;
  const d = first + per * (nv - 1); let left = first, k = nv - 1;
  for (let f = 0; f < d; f++) { out.push(n & 1023); left -= 1; if (left === 0 && k > 0) { n += fs; k -= 1; left = per; } }
  return out;
}

// one OS7 stream -> per-frame [period|null, atn, ctrl|null]
export function timeline(b, ch, frames, loop) {
  const res = []; let i = 0, per = null, ctrl = null, mark = -1;
  while (res.length < frames) {
    if (i >= b.length) break;
    const c = b[i];
    if ((c & 0x30) === 0x10) { if ((c & 8) && loop && res.length > mark) { mark = res.length; i = 0; continue; } break; }
    if (c & 0x20) { for (let k = 0; k < (c & 31); k++) res.push([per, 15, ctrl]); i += 1; continue; }
    const typ = c & 3;
    if (ch === 0) {
      if (typ === 0) { ctrl = b[i + 2] & 7; const atn = b[i + 2] >> 4, n = b[i + 3]; for (let k = 0; k < n; k++) res.push([null, atn, ctrl]); i += 4; }
      else { ctrl = b[i + 1] & 7; const atn = b[i + 1] >> 4, n = b[i + 2]; for (const a of envValues(atn, b[i + 3], b[i + 4], n)) res.push([null, a, ctrl]); i += 5; }
      continue;
    }
    const n0 = b[i + 1] | ((b[i + 2] & 3) << 8), atn = b[i + 2] >> 4;
    if (typ === 0) { for (let k = 0; k < b[i + 3]; k++) res.push([n0, atn, null]); per = n0; i += 4; }
    else if (typ === 2) { for (const a of envValues(atn, b[i + 4], b[i + 5], b[i + 3])) res.push([n0, a, null]); per = n0; i += 6; }
    else {
      const nv = b[i + 3], pf = b[i + 4]; let fs = b[i + 5]; if (fs > 127) fs -= 256;
      const d = (pf & 15) + (pf >> 4) * (nv - 1);
      const ps = sweepValues(n0, nv, pf, fs);
      const ats = typ === 3 ? envValues(atn, b[i + 6], b[i + 7], d) : new Array(d).fill(atn);
      for (let k = 0; k < d; k++) res.push([ps[k], ats[k], null]);
      per = ps.length ? ps[ps.length - 1] : n0;
      i += typ === 3 ? 8 : 6;
    }
  }
  while (res.length < frames) res.push([per, 15, ctrl]);
  return res.slice(0, frames);
}

// Tiny Sound stream (bytes after the speed byte) -> per-frame [period, atn]
const DATA6TO8 = [8, 11, 9, 12, 8, 11, 7, 10];
// TINY_FIX.hold: model the corrected driver (a hold step still runs the envelope and the arpeggio)
export const TINY_FIX = { hold: true };
export function tinyTimeline(data, speed, frames, frame0 = 0) {
  const res = [];
  let pos = 0, count = 0;
  const iy = new Array(16).fill(0);
  let N = 0, atn = 15, fstep = 0, envA = null, envK = 0, sweep = null, sweepK = 0;
  const read = () => data[pos++];
  const freqChange = (f) => { const idx = iy[DATA6TO8[(f + frame0) & 7]]; N = TINY_NOTES[Math.max(0, Math.min(TINY_FIX.hold ? TINY_NOTES.length - 1 : 111, idx))]; };
  const loadSpecial = (bytes) => {
    N = bytes[0] | ((bytes[1] & 3) << 8); atn = bytes[1] >> 4;
    fstep = bytes[4]; const fs = fstep > 127 ? fstep - 256 : fstep;
    sweep = fstep ? sweepValues(N, bytes[2], bytes[3], fs) : null; sweepK = 0;
    envA = envValues(atn, bytes[5], bytes[6], 400); envK = 0;
  };
  for (let f = 0; f < frames; f++) {
    if (count) {
      count -= 1;
      if (envA) { envK++; atn = envA[Math.min(envK, envA.length - 1)]; }
      if (fstep) { if (sweep) { sweepK = Math.min(sweepK + 1, sweep.length - 1); N = sweep[sweepK]; } }
      else freqChange(f);
    } else {
      count = speed - 1;
      let done = false, guard = 0;
      while (!done && guard++ < 64) {
        const c = read();
        if (c === undefined) { done = true; break; }
        if (c === 0) {
          if (TINY_FIX.hold) {
            if (envA) { envK++; atn = envA[Math.min(envK, envA.length - 1)]; }
            if (fstep) { if (sweep) { sweepK = Math.min(sweepK + 1, sweep.length - 1); N = sweep[sweepK]; } } else freqChange(f);
          }
          done = true; break;
        }
        if (c === 0xff) { pos = 0; continue; }
        if (c === 0xfe) { loadSpecial(STEEL_DRUM); done = true; break; }
        if (c === 1) { atn = 15; fstep = 0; envA = null; done = true; break; }
        if (c === 2) { iy[13] = read(); iy[14] = read(); iy[15] = read(); continue; }
        if (c === 3) { const b = [read(), read(), read(), read(), read(), read(), read()]; loadSpecial(b); done = true; break; }
        const b = c - 1, cv = (b >> 7) & 1, note = (b & 63) + 1;
        const idx = tinyIndex(note);
        iy[7] = idx - cv; iy[8] = idx; iy[9] = idx + cv;
        let a = idx;
        if (b & 0x40) a = tinyIndex(read());
        iy[10] = a - cv; iy[11] = a; iy[12] = a + cv;
        fstep = 0; sweep = null;
        atn = iy[13] >> 4;
        envA = envValues(atn, iy[14], iy[15], 400); envK = 0;
        freqChange(f);
        done = true;
      }
    }
    res.push([N, atn]);
  }
  return res;
}

// a song's music entries -> per-frame PSG state [p1,p2,p3,a1,a2,a3,an,ctrl]
export function simulate(entries, frames, loop = true, phase = 0) {
  const st = [0, 0, 0, 15, 15, 15, 15, 0];
  const tls = entries.map((e) => (e.kind === 'tiny'
    ? { ch: e.ch, tiny: true, tl: tinyTimeline(e.data, e.step, frames, phase) }
    : { ch: e.ch, tiny: false, tl: timeline(e.data, e.ch, frames, loop) }));
  const out = [];
  for (let f = 0; f < frames; f++) {
    for (const { ch, tiny, tl } of tls) {
      const v = tl[f];
      if (tiny) { st[ch - 1] = v[0]; st[2 + ch] = v[1]; continue; }
      const [per, atn, ctrl] = v;
      if (ch === 0) { st[6] = atn; if (ctrl !== null) st[7] = ctrl; }
      else { if (per !== null) st[ch - 1] = per; st[2 + ch] = atn; }
    }
    out.push(st.slice());
  }
  return out;
}

// SN76489 render (same model as os7music.py / psgsynth.py), mono float samples
export function render(states, sr = 44100, mute = []) {
  const CLK = 3579545;
  let r = 0x4000; const wh = new Int8Array(32767);
  for (let i = 0; i < 32767; i++) { wh[i] = r & 1; r = (r >> 1) | (((r & 1) ^ ((r >> 1) & 1)) << 14); }
  const pe = new Int8Array(15); pe[0] = 1;
  const vol = []; for (let a = 0; a < 15; a++) vol.push(10 ** (-2 * a / 20)); vol.push(0);
  const n = Math.floor(states.length * sr / FPS);
  const out = new Float32Array(n);
  const ph = [0, 0, 0]; let nph = 0;
  for (let k = 0; k < states.length; k++) {
    const a = Math.floor(k * sr / FPS), b = Math.min(Math.floor((k + 1) * sr / FPS), n);
    const s = states[k];
    const f = [0, 1, 2].map((c) => CLK / (32 * (s[c] || 1024)));
    const ctrl = s[7];
    const sf = (ctrl & 3) === 3 ? f[2] : CLK / (512 << (ctrl & 3));
    const seq = ctrl & 4 ? wh : pe;
    for (let i = a; i < b; i++) {
      let mix = 0;
      for (let c = 0; c < 3; c++) {
        ph[c] += f[c] / sr;
        if (f[c] < 20000 && !mute[c]) mix += vol[s[3 + c]] * ((ph[c] % 1) < 0.5 ? 1 : -1);
      }
      nph += sf / sr;
      if (!mute[3]) mix += vol[s[6]] * (seq[Math.floor(nph) % seq.length] * 2 - 1);
      out[i] = mix;
    }
    for (let c = 0; c < 3; c++) ph[c] %= 1e6;
  }
  // DC blocker (~10 Hz) and level
  let px = 0, py = 0;
  for (let i = 0; i < n; i++) { const x = out[i] / 4 * 0.9; py = x - px + 0.9986 * py; px = x; out[i] = Math.max(-1, Math.min(1, py)); }
  return out;
}

export function wavBytes(samples, sr = 44100) {
  const buf = new ArrayBuffer(44 + samples.length * 2); const dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) dv.setInt16(44 + i * 2, Math.round(samples[i] * 32767), true);
  return new Uint8Array(buf);
}

// a play-song list (chained song): each step clears the four music areas and starts its sounds.
// Later areas win a channel, as in OS7. TINY_PHASE: the Tiny driver steps its arpeggio from a
// free-running frame counter.
export function simulateSeq(seq, frames, phase = 0) {
  const st = [0, 0, 0, 15, 15, 15, 15, 0]; const out = []; let f = 0, guard = 0;
  while (f < frames && guard++ < 100000) {
    for (const [si, step] of seq.steps.entries()) {
      if (f >= frames) break;
      // after the last step of a list without loop nothing is stopped: looping streams keep playing
      const n = !seq.loop && si === seq.steps.length - 1 ? frames - f : Math.min(step.frames, frames - f);
      // a step started from the interrupt is advanced once in the same interrupt: its first frame is never heard
      const skip = f > 0 ? 1 : 0;
      const tls = step.entries.slice().sort((a, b) => a.area - b.area).map((e) => (e.kind === 'tiny'
        ? { ch: e.ch, tiny: true, tl: tinyTimeline(e.data, e.step, n + skip, f + phase - skip + 8).slice(skip) } : { ch: e.ch, tiny: false, tl: timeline(e.data, e.ch, n + skip, true).slice(skip) }));
      for (let k = 0; k < n; k++) {
        st[3] = st[4] = st[5] = st[6] = 15;
        for (const { ch, tiny, tl } of tls) {
          const v = tl[k];
          if (tiny) { st[ch - 1] = v[0]; st[2 + ch] = v[1]; continue; }
          if (ch === 0) { st[6] = v[1]; if (v[2] !== null) st[7] = v[2]; } else { if (v[0] !== null) st[ch - 1] = v[0]; st[2 + ch] = v[1]; }
        }
        out.push(st.slice());
      }
      f += n;
    }
    if (!seq.loop) break;
  }
  while (out.length < frames) { const x = st.slice(); x[3] = x[4] = x[5] = x[6] = 15; out.push(x); }
  return out;
}
export const simulateSong = (sng, frames, loops) => (sng.seq ? simulateSeq(sng.seq, frames) : simulate(sng.voices, frames, loops));
