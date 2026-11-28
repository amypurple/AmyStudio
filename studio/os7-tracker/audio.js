// audio.js - playback: song / pattern / previews through the SN76489 model, with a scope tap.
import { buildProject, songFrames, Stream, playNote, toneN, bassN, FPS } from './music-core.js';
import { simulate, simulateSeq, render, timeline, tinyTimeline, TINY_FIX } from './music-play.js';
import { T, sc, status } from './state.js';
import { voiceOf } from './grid.js';

let audio = null, src = null, analyser = null, info = null;
export const getAnalyser = () => analyser;
export const isPlaying = () => !!src;

function ctx() {
  if (!audio) {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audio.createAnalyser(); analyser.fftSize = 1024; analyser.connect(audio.destination);
  }
  if (audio.state === 'suspended') audio.resume();
  return audio;
}

// column mutes (melody, harmony, bass, drums) applied to chip states
export function applyMutes(states, s) {
  const m = T.mute; if (!m.some(Boolean)) return states;
  const three = s.voices.some((v) => v.kind === 'tone3');
  return states.map((st) => {
    const x = st.slice();
    if (m[0]) x[3] = 15;
    if (m[1]) x[4] = 15;
    if (three) { if (m[2]) x[5] = 15; if (m[3]) x[6] = 15; }
    else if ((x[7] & 3) === 3 && !(x[7] & 4) ? m[2] : m[3]) x[6] = 15;
    return x;
  });
}

export function playStates(states, { loop = false, offset = 0, onFrame = null } = {}) {
  stop();
  const a = ctx(); const samples = render(states, a.sampleRate);
  const buf = a.createBuffer(1, samples.length, a.sampleRate); buf.copyToChannel(samples, 0);
  src = a.createBufferSource(); src.buffer = buf; src.loop = loop; src.connect(analyser);
  const off = Math.min(Math.max(0, offset), Math.max(0, buf.duration - 0.01));
  src.start(0, off);
  const me = src;
  info = { t0: a.currentTime - off, len: buf.duration, loop, onFrame, states };
  src.onended = () => { if (src === me) { src = null; info = null; if (T.onStop) T.onStop(); } };
  requestAnimationFrame(tick);
}
function tick() {
  if (!src || !info) return;
  let t = audio.currentTime - info.t0;
  if (info.loop) t %= info.len;
  const f = Math.min(info.states.length - 1, Math.floor(t * FPS));
  if (T.onFrame) T.onFrame(f, info.states[f], !!info.onFrame);
  if (info.onFrame) info.onFrame(f);
  requestAnimationFrame(tick);
}
export function stop() {
  if (src) { const s = src; src = null; try { s.stop(); } catch (e) { /* already stopped */ } }
  info = null; if (T.onStop) T.onStop();
}

export function songStates(s) {
  TINY_FIX.hold = !!T.tinyFix;
  const p = buildProject([s]); const sng = p.songs[Math.min(T.seqSel || 0, p.songs.length - 1)];
  if (!sng) throw new Error('nothing to play in this entry');
  if (sng.seq) { const loops = sng.seq.loop; return { states: simulateSeq(sng.seq, sng.frames + (loops ? 0 : 45)), frames: sng.frames, loops, seq: sng.seq }; }
  const loops = sng.raw ? true : s.loop;
  const frames = sng.frames + (loops ? 0 : 45);
  return { states: simulate(sng.voices, frames, loops), frames: sng.frames, loops };
}
export const secStartStep = (s, name) => { let t = 0; for (const x of s.order) { if (x === name) return t; t += s.sections[x].steps; } return 0; };

// play the whole song (optionally from a step) or only the current section, looping
export function playSong({ fromStep = 0, pattern = false } = {}) {
  const s = sc();
  try {
    if (pattern && s.voices.length) {
      const one = { ...s, order: [T.sec], loop: true, opts: { ...s.opts, chain: false, noiseloop: null, hits: Object.fromEntries(Object.entries(s.opts.hits).map(([k, h]) => [k, h.map((x) => x - secStartStep(s, T.sec))])) } };
      const { states, frames } = songStates(one);
      playStates(applyMutes(states, s), { loop: true, onFrame: (f) => T.onRow && T.onRow(T.sec, Math.floor((f % frames) / s.step), f) });
      return;
    }
    const { states, frames, loops, seq } = songStates(s);
    const table = !s.voices.length && seq;
    const starts = []; if (table) { let t = 0; for (const st of seq.steps) { starts.push(t); t += st.frames; } }
    playStates(applyMutes(states, s), {
      loop: loops && T.loop, offset: (table ? (starts[fromStep] || 0) : fromStep * s.step) / FPS,
      onFrame: (f) => {
        if (table) { const g = f % frames; let k = starts.length - 1; while (k > 0 && starts[k] > g) k--; if (T.onSeq) T.onSeq(T.seqSel || 0, f >= frames && !loops ? -1 : k); }
        if (!s.voices.length) { if (T.onRow) T.onRow(null, -1, f); return; }
        let st = Math.floor((f % frames) / s.step);
        for (const n of s.order) { const k = s.sections[n].steps; if (st < k) { if (T.onRow) T.onRow(n, st, f); return; } st -= k; }
      },
    });
  } catch (e) { status(e.message, 'err'); }
}

const toneStates = (tl) => tl.map(([n, a]) => [n || 1, 1, 1, a, 15, 15, 15, 0]);
// one note through an instrument, as the OS7 engine would play it
export function instTimeline(s, name, noteName = 'A4', frames = 48, atn = null) {
  const [kind, p] = s.inst[name]; const v = voiceOf(s, 'tone1');
  const st = new Stream(1, 0, 'preview');
  playNote(st, kind, p, toneN(noteName), atn ?? (v ? v.atn : 3), frames);
  return timeline(st.b, 1, frames + 6, false);
}
export function tryInst(name, noteName = 'A4') { try { playStates(toneStates(instTimeline(sc(), name, noteName))); } catch (e) { status(e.message, 'err'); } }
export function previewNote(v, noteName, instName) {
  try {
    const s = sc();
    if (v.kind === 'pitch') { const d = Object.values(s.drums).find((x) => x.ctrl === 3) || { atn: 1, env: [8, 1, 2, 1] }; tryNoise(3, d.atn, d.env, 30, bassN(noteName)); return; }
    playStates(toneStates(instTimeline(s, instName || v.inst, noteName, Math.max(12, s.step * 3), v.atn)));
  } catch (e) { /* out of range: no preview */ }
}
export function tryNoise(ctrl, atn, env, frames, bassPeriod = 200) {
  const st = new Stream(0, 0, 'preview');
  if (env) st.nenv(ctrl, atn, frames, ...env); else st.nz(ctrl, atn, frames);
  const tl = timeline(st.b, 0, frames + 10, false);
  playStates(tl.map(([, a, c]) => [1, 1, bassPeriod, 15, 15, 15, a, c === null ? ctrl : c]));
}
export function tryDrum(c) { const d = sc().drums[c]; if (d) tryNoise(d.ctrl, d.atn, d.env, Math.max(12, d.max || 24)); }
export function entryStates(e, extra = 10) {
  if (e.kind === 'tiny') {
    TINY_FIX.hold = !!T.tinyFix;
    let steps = 0, i = 0; const d = e.data;
    while (i < d.length && d[i] !== 0xff) { const c = d[i++]; if (c === 2) { i += 3; continue; } if (c === 3) i += 7; else if (c > 3 && c < 0xfe && ((c - 4) & 0x40)) i++; steps++; }
    return tinyTimeline(d, e.step, Math.min(3600, Math.max(1, steps) * e.step)).map(([n, a]) => { const st = [1, 1, 1, 15, 15, 15, 15, 4]; st[e.ch - 1] = n || 1; st[2 + e.ch] = a; return st; });
  }
  const frames = (e.stream ? e.stream.t : 0) || Math.max(1, timelineLen(e.data));
  const tl = timeline(e.data, e.ch, frames + extra, false);
  return tl.map(([n, a, c]) => { const st = [1, 1, 1, 15, 15, 15, 15, 4]; if (e.ch === 0) { st[6] = a; st[7] = c === null ? 4 : c; } else { st[e.ch - 1] = n || 1; st[2 + e.ch] = a; } return st; });
}
function timelineLen(data) { let t = 0, i = 0; const tl = timeline(data, data[0] >> 6, 2000, false); for (i = tl.length - 1; i >= 0; i--) if (tl[i][1] < 15) { t = i + 1; break; } return t; }
export function playEntry(e) { try { playStates(entryStates(e)); } catch (err) { status(err.message, 'err'); } }
