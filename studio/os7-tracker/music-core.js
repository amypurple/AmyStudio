// music-core.js - OS7 + Tiny Sound music for Amy (ColecoVision), in JavaScript.
// A port of kit/os7music.py (scores -> OS7 sound data) and of the Foamy & Fizz
// helpers tiny.py (Tiny Sound melody/harmony) and halfnoise.py (repeating drums),
// so the tracker produces the same bytes as the command-line pipeline.
// Works in the browser and in Node (ES module, no dependencies).

export const NAMES = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
export const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const CHAN = { noise: 0, tone1: 1, tone2: 2, tone3: 3, pitch: 3 };
const MUSIC_AREAS = [0x702B, 0x7035, 0x703F, 0x7049];
export const FPS = 3579545 / (228 * 262);

export const INST_DEFAULTS = {
  plain: {},
  pluck: { avals: 4, astep: 1, per: 2, first: 2, longper: 0, longfrom: 0 },
  slide: { depth: 12, vals: 5, per: 1, first: 1, avals: 4, astep: 1, bper: 4, bfirst: 6 },
  fall: { havals: 2, hastep: 1, hper: 8, hfirst: 8, vals: 9, div: 40, per: 2, first: 1, tatn: 1, avals: 6, astep: 1, aper: 3, afirst: 2 },
  vibrato: { head: 18, havals: 2, hastep: 1, hper: 12, hfirst: 6, depth: 1, per: 3, first: 2, fade: 24, cap: 7 },
  ping: { vals: 8, div: 30, per: 3, first: 3, avals: 5, astep: 2, aper: 4, afirst: 4 },
};

export class ScoreError extends Error {}

const pyRound = (x) => { const f = Math.floor(x), d = x - f; if (d > 0.5) return f + 1; if (d < 0.5) return f; return f % 2 === 0 ? f : f + 1; };

export function hz(name) {
  const m = /^([A-G][#b]?)(-?\d)$/.exec(name);
  if (!m || !(m[1] in NAMES)) throw new ScoreError(`bad note name ${name}`);
  return 440 * 2 ** ((NAMES[m[1]] - 9) / 12 + (+m[2]) - 4);
}
export function midi(name) {
  const m = /^([A-G][#b]?)(-?\d)$/.exec(name);
  if (!m || !(m[1] in NAMES)) throw new ScoreError(`bad note name ${name}`);
  return NAMES[m[1]] + 12 * (+m[2] + 1);
}
export const noteName = (m) => NN[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export function toneN(name) {
  const n = pyRound(111861 / hz(name));
  if (n < 1 || n > 1023) throw new ScoreError(`${name}: tone period ${n} outside 1..1023 (lowest tone note is A2)`);
  return n;
}
export function bassN(name) {
  const n = pyRound(7457 / hz(name));
  if (n < 1 || n > 1023) throw new ScoreError(`${name}: periodic-noise period ${n} outside 1..1023`);
  return n;
}
const nib = (v, what) => { if (v < 0 || v > 15) throw new ScoreError(`${what} = ${v} outside 0..15`); return v; };

// bytes from pasted text: $1F, 0x1F, 1Fh or decimal; ';' comments, labels and db/defb words are skipped
export function parseBytes(text) {
  const out = [];
  for (let l of text.split(/\r?\n/)) {
    l = l.replace(/;.*/, '').replace(/^\s*[\w.]+:/, ' ');
    for (const m of l.matchAll(/\$([0-9a-f]{1,2})\b|\b0x([0-9a-f]{1,2})\b|\b([0-9a-f]{1,2})h\b|\b(\d{1,3})\b/gi)) {
      const v = m[1] ? parseInt(m[1], 16) : m[2] ? parseInt(m[2], 16) : m[3] ? parseInt(m[3], 16) : +m[4];
      if (v > 255) throw new ScoreError(`byte value ${v} is over 255`);
      out.push(v);
    }
  }
  return out;
}
export const isTiny = (sc, v) => sc.opts.engine === 'tiny' && (v.kind === 'tone1' || v.kind === 'tone2') && (!sc.opts.tinyVoices || sc.opts.tinyVoices.includes(v.name));
export function periodNote(n, bass = false) {
  if (!n) return '-';
  const f = 3579545 / 32 / n / (bass ? 15 : 1);
  const m = Math.round(69 + 12 * Math.log2(f / 440));
  return `${NN[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}
const envText = (av, ap) => { let st = av >> 4; if (st > 7) st -= 16; return `env ${av & 15} levels, ${st >= 0 ? '+' : ''}${st} each, first after ${ap & 15}f then every ${ap >> 4}f`; };
const sweepText = (nv, pf, fs) => `sweep ${nv} values, ${fs >= 0 ? '+' : ''}${fs} per step, first after ${pf & 15}f then every ${pf >> 4}f`;
// OS7 sound data -> one line per item: { off, bytes, ch, frames, text }
export function disasm(b) {
  const out = []; let i = 0;
  while (i < b.length) {
    const c = b[i], ch = c >> 6; let n = 1, text, frames = 0, kind = 'note';
    if ((c & 0x30) === 0x10) { text = c & 8 ? 'REPEAT (back to the start)' : 'END'; kind = 'end'; }
    else if (c & 0x20) { frames = c & 31; text = `rest ${frames} frames`; kind = 'rest'; }
    else {
      const typ = c & 3;
      if (ch === 0) {
        if (typ === 0) { n = 4; frames = b[i + 3] ?? 0; text = `noise ctrl ${b[i + 2] & 7} atn ${b[i + 2] >> 4}, ${frames} frames`; }
        else if (typ === 2) { n = 5; frames = b[i + 2] ?? 0; text = `noise ctrl ${b[i + 1] & 7} atn ${b[i + 1] >> 4}, ${frames} frames, ${envText(b[i + 3] ?? 0, b[i + 4] ?? 0)}`; }
        else { text = `noise type ${typ} (not decoded)`; kind = 'bad'; }
      } else {
        const per = (b[i + 1] ?? 0) | (((b[i + 2] ?? 0) & 3) << 8), atn = (b[i + 2] ?? 0) >> 4;
        const head = `tone ${ch} ${periodNote(per)} (period ${per}) atn ${atn}`;
        if (typ === 0) { n = 4; frames = b[i + 3] ?? 0; text = `${head}, ${frames} frames`; }
        else if (typ === 2) { n = 6; frames = b[i + 3] ?? 0; text = `${head}, ${frames} frames, ${envText(b[i + 4] ?? 0, b[i + 5] ?? 0)}`; }
        else {
          const nv = b[i + 3] ?? 0, pf = b[i + 4] ?? 0; let fs = b[i + 5] ?? 0; if (fs > 127) fs -= 256;
          frames = (pf & 15) + (pf >> 4) * Math.max(0, nv - 1); n = typ === 3 ? 8 : 6;
          text = `${head}, ${sweepText(nv, pf, fs)} = ${frames} frames` + (typ === 3 ? `, ${envText(b[i + 6] ?? 0, b[i + 7] ?? 0)}` : '');
        }
      }
    }
    out.push({ off: i, bytes: b.slice(i, i + n), ch, frames, text, kind });
    i += n;
  }
  return out;
}
export const os7Frames = (b) => { let t = 0; for (const x of disasm(b)) { if (x.kind === 'end') break; t += x.frames; } return t; };
// Tiny Sound data (after the speed byte) -> lines
export function disasmTiny(d) {
  const out = []; let i = 0, step = 0;
  while (i < d.length) {
    const c = d[i]; let n = 1, text, steps = 1;
    if (c === 0) { let k = 1; while (d[i + k] === 0) k++; n = k; steps = k; text = `hold ${k} step${k > 1 ? 's' : ''}`; }
    else if (c === 0xff) { text = 'LOOP (back to the start)'; steps = 0; }
    else if (c === 0xfe) text = 'steel-drum hit (built-in)';
    else if (c === 1) text = 'note off';
    else if (c === 2) { n = 4; steps = 0; text = `instrument: atn ${d[i + 1] >> 4}, ${envText(d[i + 2] ?? 0, d[i + 3] ?? 0)}`; }
    else if (c === 3) { n = 8; text = 'special note (7 raw OS7 bytes)'; }
    else {
      const b = c - 1, vib = b >> 7, arp = (b >> 6) & 1, code = (b & 63) + 1;
      const nm = (k) => periodNote(TINY_NOTES[Math.max(0, Math.min(TINY_NOTES.length - 1, tinyIndex(k)))]);
      text = `note ${nm(code)}` + (vib ? ' vibrato' : '');
      if (arp) { n = 2; text += ` arpeggio with ${nm(d[i + 1])}`; }
    }
    out.push({ off: i, bytes: d.slice(i, i + n), step, steps, text });
    step += steps; i += n;
  }
  return out;
}

// ---------------------------------------------------------------- OS7 stream
export class Stream {
  constructor(ch, floor = 0, where = '') {
    this.ch = ch; this.h = ch << 6; this.b = []; this.t = 0; this.floor = floor; this.where = where;
    this.lastPlain = null; this.lastRest = null; this.atns = [];
  }
  _atn(atn, mutedOk = false) {
    nib(atn, 'attenuation');
    if (atn < this.floor && !mutedOk) throw new ScoreError(`${this.where}: attenuation ${atn} below the music floor ${this.floor}`);
    this.atns.push(atn);
  }
  _brk() { this.lastPlain = null; }
  at(t) { if (t < this.t) throw new ScoreError(`${this.where}: event at frame ${t} before ${this.t}`); this.rest(t - this.t); }
  _restmax() { return this.ch === 3 ? 30 : 31; }
  rest(n) {
    if (n <= 0) return;
    if (this.lastRest === this.b.length - 1) {
      const have = this.b[this.b.length - 1] & 31;
      const k = Math.min(n, this._restmax() - have);
      this.b[this.b.length - 1] += k; this.t += k; n -= k;
    }
    while (n > 0) { const k = Math.min(n, this._restmax()); this.b.push(this.h | 0x20 | k); n -= k; this.t += k; }
    this._brk(); this.lastRest = this.b.length - 1;
  }
  note(n, atn, frames, merge = true) {
    this._atn(atn, atn === 15);
    if (frames <= 0) return;
    if (merge && this.lastPlain && this.lastPlain[1] === n && this.lastPlain[2] === atn) {
      const i = this.lastPlain[0]; const room = 255 - this.b[i + 3]; const k = Math.min(room, frames);
      this.b[i + 3] += k; this.t += k; frames -= k;
    }
    while (frames > 0) {
      const k = Math.min(frames, 255); const i = this.b.length;
      this.b.push(this.h, n & 255, (atn << 4) | (n >> 8), k); frames -= k; this.t += k; this.lastPlain = [i, n, atn];
    }
  }
  env(n, atn, frames, avals = 4, astep = 1, per = 2, first = 2) {
    this._atn(atn); this._brk();
    const k = Math.min(frames, 255);
    if (k <= 0) throw new ScoreError(`${this.where}: envelope note of ${frames} frames`);
    this.b.push(this.h | 2, n & 255, (atn << 4) | (n >> 8), k, ((astep & 15) << 4) | nib(avals, 'avals'), (nib(per, 'per') << 4) | nib(first, 'first'));
    this.t += k;
    if (frames > k) this.note(n, Math.min(15, atn + astep * (avals - 1)), frames - k);
  }
  _checkSweep(n, nvals, fstep) {
    if (nvals < 1 || nvals > 255) throw new ScoreError(`${this.where}: sweep count ${nvals} outside 1..255`);
    const last = n + fstep * (nvals - 1);
    if (n < 1 || n > 1023 || last < 1 || last > 1023) throw new ScoreError(`${this.where}: sweep ${n} -> ${last} leaves 1..1023`);
  }
  sweep(n, atn, nvals, fstep, per = 1, first = 1) {
    this._atn(atn); this._brk();
    if (fstep < -128 || fstep > 127) throw new ScoreError(`${this.where}: frequency step ${fstep} outside -128..127`);
    this._checkSweep(n, nvals, fstep);
    this.b.push(this.h | 1, n & 255, (atn << 4) | (n >> 8), nvals, (nib(per, 'per') << 4) | nib(first, 'first'), fstep & 255);
    const d = first + per * (nvals - 1); this.t += d; return d;
  }
  sweepenv(n, atn, nvals, fstep, per, first, avals, astep, aper, afirst) {
    this._atn(atn); this._brk();
    if (fstep < -128 || fstep > 127) throw new ScoreError(`${this.where}: frequency step ${fstep} outside -128..127`);
    this._checkSweep(n, nvals, fstep);
    this.b.push(this.h | 3, n & 255, (atn << 4) | (n >> 8), nvals, (nib(per, 'per') << 4) | nib(first, 'first'), fstep & 255,
      ((astep & 15) << 4) | nib(avals, 'avals'), (nib(aper, 'aper') << 4) | nib(afirst, 'afirst'));
    const d = first + per * (nvals - 1); this.t += d; return d;
  }
  nz(ctrl, atn, frames) {
    this._atn(atn); this._brk();
    while (frames > 0) { const k = Math.min(frames, 255); this.b.push(0, 0, (atn << 4) | (nib(ctrl, 'ctrl') & 7), k); frames -= k; this.t += k; }
  }
  nenv(ctrl, atn, frames, avals = 4, astep = 1, per = 1, first = 1) {
    this._atn(atn); this._brk();
    const k = Math.min(frames, 255);
    if (k <= 0) throw new ScoreError(`${this.where}: noise hit of ${frames} frames`);
    this.b.push(0x02, (atn << 4) | (ctrl & 7), k, ((astep & 15) << 4) | nib(avals, 'avals'), (nib(per, 'per') << 4) | nib(first, 'first'));
    this.t += k;
    if (frames > k) this.nz(ctrl, Math.min(15, atn + astep * (avals - 1)), frames - k);
  }
  end(repeat = false) { this.b.push(this.h | 0x10 | (repeat ? 8 : 0)); }
}

export function playNote(v, kind, p, N, atn, fr) {
  if (kind === 'plain') v.note(N, atn, fr);
  else if (kind === 'pluck') {
    const per = p.longper && fr >= p.longfrom ? p.longper : p.per;
    v.env(N, atn, fr, p.avals, p.astep, per, p.first);
  } else if (kind === 'slide') {
    const d = Math.floor(Math.floor(N * p.depth / 100) / (p.vals - 1));
    const start = N + (p.vals - 1) * d;
    const took = v.sweep(start, atn, p.vals, -d, p.per, p.first);
    if (fr - took <= 0) throw new ScoreError(`${v.where}: slide note too short (${fr} frames)`);
    v.env(N, atn, fr - took, p.avals, p.astep, p.bper, p.bfirst);
  } else if (kind === 'fall') {
    const tail = p.first + p.per * (p.vals - 1);
    if (fr - tail <= 0) throw new ScoreError(`${v.where}: fall note too short (${fr} frames, tail ${tail})`);
    v.env(N, atn, fr - tail, p.havals, p.hastep, p.hper, p.hfirst);
    v.sweepenv(N, Math.min(15, atn + p.tatn), p.vals, Math.max(1, Math.floor(N / p.div)), p.per, p.first, p.avals, p.astep, p.aper, p.afirst);
  } else if (kind === 'vibrato') {
    const head = Math.min(p.head, fr);
    v.env(N, atn, head, p.havals, p.hastep, p.hper, p.hfirst);
    let left = fr - head, up = true, a = atn + 1;
    const seg = p.first + p.per * 2, dd = p.depth;
    while (left >= seg) {
      v.sweep(up ? N - dd : N + dd, a, 3, up ? dd : -dd, p.per, p.first);
      left -= seg; up = !up;
      if (left < p.fade && a < p.cap) a += 1;
    }
    if (left) v.note(N, Math.min(15, a + 1), left);
  } else if (kind === 'ping') {
    const d = v.sweepenv(N, atn, p.vals, Math.max(1, Math.floor(N / p.div)), p.per, p.first, p.avals, p.astep, p.aper, p.afirst);
    if (d > fr) throw new ScoreError(`${v.where}: ping lasts ${d} frames, note only ${fr}`);
    v.rest(fr - d);
  } else throw new ScoreError(`unknown instrument kind ${kind}`);
}

// ---------------------------------------------------------------- score text
export const NOTE_RE = /^([A-G][#b]?-?\d|r)(?::(\d+))?([A-Za-z_]\w*)?(?:!(\d+))?$/;
const toInt = (s, where) => { const v = /^0x/i.test(s) ? parseInt(s, 16) : /^-?\d+$/.test(s) ? parseInt(s, 10) : NaN; if (Number.isNaN(v)) throw new ScoreError(`${where}: ${s} is not a number`); return v; };
const kv = (tokens, where) => { const o = {}; for (const t of tokens) { const i = t.indexOf('='); if (i < 0) throw new ScoreError(`${where}: expected key=value, got ${t}`); o[t.slice(0, i)] = t.slice(i + 1); } return o; };

export function newScore() {
  return {
    title: '', prefix: 'Mus', table: null, layout: 'noisebass', step: 6, bar: 16, floor: 3, loop: true,
    voices: [], inst: Object.fromEntries(Object.entries(INST_DEFAULTS).map(([k, v]) => [k, [k, { ...v }]])),
    drums: {}, sections: {}, order: [], effects: [], raws: [], seqs: [], comments: [], opts: {},
  };
}

// '#!' option lines (Tiny Sound, key, hits, drum loop): kept as text and as a parsed object
export function parseOptions(lines) {
  const o = { engine: 'os7', tinyVoices: null, key: null, tiny: {}, hits: {}, noiseloop: null, chain: false };
  for (const l of lines) {
    let m;
    if ((m = /^#!\s*engine\s+(\w+)(.*)$/.exec(l))) { o.engine = m[1]; const n = m[2].trim().split(/\s+/).filter(Boolean); o.tinyVoices = n.length ? n : null; }
    else if ((m = /^#!\s*chain\s+(on|\d+)/.exec(l))) o.chain = m[1] === 'on' ? true : +m[1];
    else if ((m = /^#!\s*noiseloop\s+(.+)$/.exec(l))) o.noiseloop = m[1].trim().split(/\s+/);
    else if ((m = /^#!\s*key\s+(\S+)\s+(major|minor)/.exec(l))) o.key = { tonic: m[1], mode: m[2] };
    else if ((m = /^#!\s*tiny\s+(\w+)\s+(.*)$/.exec(l))) { const d = {}; for (const [, k, v] of m[2].matchAll(/(\w+)=(\d+)/g)) d[k] = +v; o.tiny[m[1]] = d; }
    else if ((m = /^#!\s*hits\s+(\w+)\s+([\d,]+)/.exec(l))) o.hits[m[1]] = m[2].split(',').map(Number);
  }
  return o;
}

export function parse(text, fname = 'score') {
  const sc = newScore();
  let curSec = null, curFx = null, curLane = null, curRaw = null, curSeq = null;
  const optLines = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    const where = `${fname}:${idx + 1}`;
    if (/^#!/.test(raw)) { optLines.push(raw.trim()); return; }
    if (/^#/.test(raw) && !sc.voices.length && !sc.title) sc.comments.push(raw);
    const line = raw.replace(/(^|\s)#.*/, '').replace(/\s+$/, '');
    if (!line.trim()) { curFx = null; curLane = null; curRaw = null; curSeq = null; return; }
    const indented = /^[ \t]/.test(raw);
    const tok = line.trim().split(/\s+/);
    if (curFx && indented) { curFx.cmds.push([tok, where]); return; }
    if (curRaw && indented) { curRaw.data.push(...parseBytes(line)); return; }
    if (curSeq && indented) {
      if (tok[0] === 'loop' || tok[0] === 'end') curSeq.loop = tok[0] === 'loop';
      else curSeq.steps.push({ frames: toInt(tok[0], where), names: tok.slice(1) });
      return;
    }
    curFx = null; curRaw = null; curSeq = null;
    if (indented && curLane && !tok[0].endsWith(':')) { for (const t of tok) curLane.push([t, where]); return; }
    curLane = null;
    const d = tok[0];
    if (d.endsWith(':')) {
      if (!curSec) throw new ScoreError(`${where}: lane line outside a section`);
      const name = d.slice(0, -1);
      if (!sc.voices.some((v) => v.name === name)) throw new ScoreError(`${where}: unknown voice ${name}`);
      const lanes = sc.sections[curSec].lanes;
      curLane = lanes[name] || (lanes[name] = []);
      for (const t of tok.slice(1)) curLane.push([t, where]);
      return;
    }
    if (d === 'title') sc.title = line.trim().split(/\s+/).length > 1 ? line.trim().replace(/^title\s+/, '') : '';
    else if (d === 'prefix' || d === 'table' || d === 'layout') sc[d] = tok[1];
    else if (d === 'step') sc.step = toInt(tok[1], where);
    else if (d === 'bpm') { const f = 3600 / (+tok[1] * (tok[2] ? toInt(tok[2], where) : 4)); sc.step = pyRound(f); }
    else if (d === 'bar') sc.bar = toInt(tok[1], where);
    else if (d === 'floor') sc.floor = toInt(tok[1], where);
    else if (d === 'loop') sc.loop = ['on', 'yes', '1', 'true'].includes(tok[1].toLowerCase());
    else if (d === 'voice') {
      if (!(tok[2] in CHAN)) throw new ScoreError(`${where}: channel must be tone1/tone2/tone3/pitch/noise`);
      const o = kv(tok.slice(3), where);
      sc.voices.push({ name: tok[1], kind: tok[2], ch: CHAN[tok[2]], atn: toInt(o.atn ?? (tok[2] === 'pitch' ? '15' : '4'), where), inst: o.inst ?? 'plain', len: toInt(o.len ?? '1', where), label: o.label ?? null, const: o.const ?? null });
    } else if (d === 'inst') {
      const kind = tok[2];
      if (!(kind in INST_DEFAULTS)) throw new ScoreError(`${where}: instrument kind must be one of ${Object.keys(INST_DEFAULTS).join(', ')}`);
      const p = { ...INST_DEFAULTS[kind] };
      for (const [k, v] of Object.entries(kv(tok.slice(3), where))) { if (!(k in p)) throw new ScoreError(`${where}: ${kind} has no parameter ${k}`); p[k] = toInt(v, where); }
      sc.inst[tok[1]] = [kind, p];
    } else if (d === 'drum') {
      if (tok[1].length !== 1 || '.|r'.includes(tok[1])) throw new ScoreError(`${where}: a drum name is one character`);
      const o = kv(tok.slice(2), where);
      const env = o.env ? o.env.split(',').map((x) => toInt(x, where)) : null;
      sc.drums[tok[1]] = { ctrl: toInt(o.ctrl ?? '4', where), atn: toInt(o.atn ?? '4', where), env, max: toInt(o.max ?? '0', where) };
    } else if (d === 'section') {
      const o = kv(tok.slice(2), where);
      const steps = 'bars' in o ? toInt(o.bars, where) * sc.bar : 'steps' in o ? toInt(o.steps, where) : (() => { throw new ScoreError(`${where}: section needs bars=N or steps=N`); })();
      curSec = tok[1];
      if (curSec in sc.sections) throw new ScoreError(`${where}: section ${curSec} defined twice`);
      sc.sections[curSec] = { steps, lanes: {}, where };
    } else if (d === 'play') sc.order.push(...tok.slice(1));
    else if (d === 'effect') {
      const o = kv(tok.slice(3), where);
      if (!(tok[2] in CHAN) || tok[2] === 'pitch') throw new ScoreError(`${where}: effect channel must be noise/tone1/tone2/tone3`);
      curFx = { name: tok[1], ch: CHAN[tok[2]], kind: tok[2], const: o.const ?? null, label: o.label ?? null, cmds: [], where };
      sc.effects.push(curFx);
    } else if (d === 'raw') {
      // raw NAME [music] [noise|tone1|tone2|tone3]: OS7 sound data given as bytes on the indented lines
      const flags = tok.slice(2);
      const k = flags.find((x) => x in CHAN && x !== 'pitch');
      const o = kv(flags.filter((x) => x.includes('=')), where);
      curRaw = { name: tok[1], music: flags.includes('music'), ch: k ? CHAN[k] : null, tiny: flags.includes('tiny'), area: 'area' in o ? toInt(o.area, where) : null, same: o.same ?? null, data: [], where };
      sc.raws.push(curRaw);
    } else if (d === 'seq') {
      // seq NAME: a chained song. Indented lines: "<frames> <sound> <sound> ..." then "loop" or "end"
      curSeq = { name: tok[1], steps: [], loop: false, where };
      sc.seqs.push(curSeq);
    } else throw new ScoreError(`${where}: unknown directive ${d}`);
  });
  for (const r of sc.raws) {
    if (r.same) { const t = sc.raws.find((x) => x.name === r.same); if (!t) throw new ScoreError(`${r.where}: raw ${r.name}: same=${r.same} not found`); r.ch = t.ch ?? (t.data[0] >> 6); r.tiny = t.tiny; continue; }
    if (!r.data.length) throw new ScoreError(`${r.where}: raw ${r.name} has no bytes`);
    if (r.ch === null) r.ch = r.data[0] >> 6;
  }
  for (const q of sc.seqs) for (const st of q.steps) {
    if (st.names.length < 1 || st.names.length > 4) throw new ScoreError(`${q.where}: seq ${q.name}: a step starts 1 to 4 sounds`);
    if (st.frames < 1 || st.frames > 32767) throw new ScoreError(`${q.where}: seq ${q.name}: step length ${st.frames} outside 1..32767 frames`);
    for (const n of st.names) if (!sc.raws.some((r) => r.name === n)) throw new ScoreError(`${q.where}: seq ${q.name}: unknown sound ${n}`);
  }
  if (sc.voices.length && sc.raws.some((r) => r.music)) throw new ScoreError('a score has either voices or raw music streams, not both');
  sc.optLines = optLines;
  sc.opts = parseOptions(optLines);
  checkLayout(sc);
  return sc;
}

function checkLayout(sc) {
  const kinds = sc.voices.map((v) => v.kind);
  const chans = sc.voices.map((v) => v.ch);
  if (new Set(chans).size !== chans.length) throw new ScoreError('two voices use the same channel');
  if (sc.voices.length > 4) throw new ScoreError('at most 4 music voices');
  if (sc.layout === 'noisebass') {
    if (kinds.includes('tone3')) throw new ScoreError('noisebass: tone 3 is the muted bass pitch, declare it as "pitch"');
    if (sc.voices.length && (!kinds.includes('pitch') || !kinds.includes('noise'))) throw new ScoreError('noisebass needs a pitch voice (tone 3) and a noise voice');
  } else if (sc.layout === 'threetone') {
    if (kinds.includes('pitch')) throw new ScoreError('threetone: tone 3 is audible, declare it as "tone3", not "pitch"');
  } else throw new ScoreError('layout must be noisebass or threetone');
  if (!sc.order.length && sc.voices.length) throw new ScoreError('no play order (play A B ...)');
  for (const s of sc.order) if (!(s in sc.sections)) throw new ScoreError(`play order names unknown section ${s}`);
}

// tokens -> events [start, len, what, inst, atn, where]
export function laneEvents(sc, v, toks, steps, sec) {
  const out = []; let t = 0, ln = v.len, inst = v.inst, atn = v.atn;
  if (v.kind === 'noise') {
    for (const [tk, where] of toks) {
      if (tk === '|') { if (sc.bar && t % sc.bar) throw new ScoreError(`${where}: bar line at step ${t} of section ${sec}, not on a bar`); continue; }
      for (const c of tk) {
        if (c === '.') t += 1;
        else if (c in sc.drums) { out.push([t, null, c, null, null, where]); t += 1; }
        else throw new ScoreError(`${where}: unknown drum ${c} in lane ${v.name}`);
      }
    }
  } else {
    for (const [tk, where] of toks) {
      if (tk === '|') { if (sc.bar && t % sc.bar) throw new ScoreError(`${where}: bar line at step ${t} of section ${sec}, not on a bar (remove the | if a note crosses the bar)`); continue; }
      if (tk.startsWith('inst=')) { inst = tk.slice(5); continue; }
      if (tk.startsWith('atn=')) { atn = toInt(tk.slice(4), where); continue; }
      if (tk.startsWith('len=')) { ln = toInt(tk.slice(4), where); continue; }
      const m = NOTE_RE.exec(tk);
      if (!m) throw new ScoreError(`${where}: bad token ${tk}`);
      if (m[2]) ln = +m[2];
      if (ln <= 0) throw new ScoreError(`${where}: zero length`);
      const ins = m[3] || inst;
      if (!(ins in sc.inst)) throw new ScoreError(`${where}: unknown instrument ${ins}`);
      const a = m[4] ? +m[4] : atn;
      if (m[1] !== 'r') out.push([t, ln, m[1], ins, a, where]);
      t += ln;
    }
  }
  if (t !== steps) throw new ScoreError(`section ${sec}, voice ${v.name}: ${t} steps, section has ${steps}`);
  return out;
}

function defaultLane(v, steps, where) { return v.kind !== 'noise' ? [[`r:${steps}`, where]] : [['.'.repeat(steps), where]]; }

function buildVoice(sc, v, order, over = null) {
  const U = sc.step;
  const st = new Stream(v.ch, sc.floor, `voice ${v.name}`);
  let base = 0;
  for (const sec of order) {
    let { steps, lanes, where: swhere } = sc.sections[sec];
    let ev = over ? over.ev : laneEvents(sc, v, lanes[v.name] || defaultLane(v, steps, swhere), steps, sec);
    if (over) steps = over.steps;
    if (v.kind === 'noise') {
      ev.forEach(([s0, , c, , , where], k) => {
        const nxt = k + 1 < ev.length ? ev[k + 1][0] : steps;
        const dr = sc.drums[c];
        let n = (nxt - s0) * U;
        if (dr.max) n = Math.min(n, dr.max);
        st.where = where; st.at(base + s0 * U);
        if (dr.env) { const [a, s, p, f] = dr.env; st.nenv(dr.ctrl, dr.atn, n, a, s, p, f); } else st.nz(dr.ctrl, dr.atn, n);
      });
    } else {
      for (const [s0, ln, name, ins, atn, where] of ev) {
        st.where = where; st.at(base + s0 * U);
        if (v.kind === 'pitch') st.note(bassN(name), 15, ln * U);
        else { const [kind, p] = sc.inst[ins]; playNote(st, kind, p, toneN(name), atn, ln * U); }
      }
    }
    base += steps * U; st.at(base);
  }
  st.end(sc.loop);
  return st;
}

export function songFrames(sc) { return sc.order.reduce((a, s) => a + sc.sections[s].steps, 0) * sc.step; }

function buildEffect(sc, fx) {
  const st = new Stream(fx.ch, 0, `effect ${fx.name}`);
  let stepf = 1;
  for (const [tok, where] of fx.cmds) {
    st.where = where;
    const c = tok[0], a = tok.slice(1);
    if (c === 'step') { stepf = toInt(a[0], where); continue; }
    if (c === 'rest') { st.rest(toInt(a[0], where)); continue; }
    if (c === 'note') {
      for (const tk of a) {
        const m = NOTE_RE.exec(tk);
        if (!m || !m[2]) throw new ScoreError(`${where}: effect notes need a length: ${tk}`);
        const fr = +m[2] * stepf;
        if (m[1] === 'r') { st.rest(fr); continue; }
        const [kind, p] = sc.inst[m[3] || 'plain'];
        playNote(st, kind, p, toneN(m[1]), +(m[4] || 0), fr);
      }
      continue;
    }
    const pos = a.filter((x) => !x.includes('='));
    const o = kv(a.filter((x) => x.includes('=')), where);
    const env = o.env ? o.env.split(',').map((x) => toInt(x, where)) : null;
    const atn = toInt(o.atn ?? '0', where);
    const perOf = (x) => (/^[A-G]/.test(x) ? toneN(x) : toInt(x, where));
    if (c === 'tone') { const n = perOf(pos[0]), f = toInt(o.f, where); if (env) st.env(n, atn, f, ...env); else st.note(n, atn, f, false); }
    else if (c === 'sweep') {
      const n = perOf(pos[0]);
      const args = [['vals', '2'], ['step', '1'], ['per', '1'], ['first', '1']].map(([k, dv]) => toInt(o[k] ?? dv, where));
      if (env) st.sweepenv(n, atn, args[0], args[1], args[2], args[3], env[0], env[1], env[2], env[3]); else st.sweep(n, atn, ...args);
    } else if (c === 'noise') { const ctrl = toInt(pos[0], where), f = toInt(o.f, where); if (env) st.nenv(ctrl, atn, f, ...env); else st.nz(ctrl, atn, f); }
    else throw new ScoreError(`${where}: unknown effect command ${c}`);
    if ((c === 'noise') !== (fx.ch === 0)) throw new ScoreError(`${where}: ${c} command on the wrong channel for effect ${fx.name}`);
  }
  st.end(false);
  return st;
}

// ---------------------------------------------------------------- Tiny Sound
// The Amy runtime's Tiny Sound period table (AMY_TINY_SOUND_DATA_NOTES, 112 entries).
export const TINY_NOTES = [0x3ff, 0x3f8, 0x3db, 0x3bf, 0x3a4, 0x389, 0x36f, 0x356, 0x33e, 0x327, 0x310, 0x2f9, 0x2e3, 0x2ce, 0x2ba, 0x2a6,
  0x293, 0x280, 0x26e, 0x25c, 0x24b, 0x23a, 0x22a, 0x21a, 0x20b, 0x1fc, 0x1ed, 0x1df, 0x1d1, 0x1c4, 0x1b7, 0x1ab,
  0x19f, 0x193, 0x187, 0x17c, 0x171, 0x167, 0x15d, 0x153, 0x149, 0x140, 0x137, 0x12e, 0x125, 0x11d, 0x115, 0x10d,
  0x105, 0x0fe, 0x0f6, 0x0ef, 0x0e8, 0x0e2, 0x0db, 0x0d5, 0x0cf, 0x0c9, 0x0c3, 0x0be, 0x0b8, 0x0b3, 0x0ae, 0x0a9,
  0x0a4, 0x0a0, 0x09b, 0x097, 0x092, 0x08e, 0x08a, 0x086, 0x082, 0x07f, 0x07b, 0x077, 0x074, 0x071, 0x06d, 0x06a,
  0x067, 0x064, 0x061, 0x05f, 0x05c, 0x059, 0x056, 0x054, 0x052, 0x050, 0x04d, 0x04b, 0x049, 0x047, 0x045, 0x043,
  0x041, 0x03f, 0x03d, 0x03b, 0x039, 0x038, 0x036, 0x035, 0x033, 0x032, 0x030, 0x02f, 0x02d, 0x02c, 0x02b, 0x02a, 0x029, 0x028, 0x027];
// A note code c plays TINY_NOTES[2c-7]; the current driver supports codes 4..60.
export const tinyIndex = (c) => 2 * c - 7;
export function tinyCode(name, vib) {
  const f = hz(name);
  let best = 4, bestErr = Infinity;
  for (let c = 4; c <= 60; c++) { const e = Math.abs(Math.log2(3579545 / 32 / TINY_NOTES[tinyIndex(c)] / f)); if (e < bestErr) { bestErr = e; best = c; } }
  const cents = 1200 * Math.log2(3579545 / 32 / TINY_NOTES[tinyIndex(best)] / f);
  if (Math.abs(cents) > 30) throw new ScoreError(`${name}: outside the Tiny Sound range (${cents.toFixed(0)} cents off)`);
  return best + (vib ? 128 : 0);
}
export function scaleOf(key) {
  if (!key) return null;
  const t = NAMES[key.tonic];
  const steps = key.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return steps.map((x) => (t + x) % 12);
}
export function thirdAbove(name, scale) {
  const m = midi(name), pc = m % 12;
  let up = 4;
  if (scale.includes(pc)) { const i = scale.indexOf(pc); up = (((scale[(i + 2) % 7] - pc) % 12) + 12) % 12; }
  return noteName(m + up);
}
function instBytes(sc, v, ins) {
  let [kind, p] = sc.inst[ins];
  if (kind !== 'pluck') [kind, p] = sc.inst[v.inst];
  return [2, (v.atn & 15) << 4, 0x10 | p.avals, (p.per << 4) | p.first];
}
const sameArr = (a, b) => a && b && a.length === b.length && a.every((x, i) => x === b[i]);
export const STEEL_DRUM = [0x5f, 0x11, 0x0c, 0x11, 0x30, 0x1d, 0x22];

function tinyChordStream(sc, v, scale, beat) {
  const pv = sc.voices.find((x) => x.kind === 'pitch');
  const out = []; let cur = null;
  for (const sec of sc.order) {
    const { steps, lanes, where } = sc.sections[sec];
    const ev = laneEvents(sc, pv, lanes[pv.name] || defaultLane(pv, steps, where), steps, sec);
    const root = new Array(steps).fill(null);
    for (const [st, ln, n] of ev) for (let t = st; t < st + ln; t++) root[t] = n;
    for (let t = 0; t < steps; t += beat) {
      const r = root[t];
      if (r === null) { out.push(1, ...new Array(beat - 1).fill(0)); continue; }
      let third = thirdAbove(r, scale);
      if (((scale[2] - scale[0]) % 12 + 12) % 12 === 3 && midi(r) % 12 === scale[4]) third = noteName(midi(r) + 4);
      let m = midi(third);
      while (m < 55) m += 12;
      while (m > 66) m -= 12;
      third = noteName(m);
      const f5 = (midi(r) % 12) + 7;
      const d = (((f5 - m) % 12) + 12) % 12;
      const fm = d ? m + d : m + 12;
      const fifth = noteName(fm);
      const ib = instBytes(sc, v, v.inst); ib[1] = (v.atn & 15) << 4;
      if (!sameArr(ib, cur)) { out.push(...ib); cur = ib; }
      out.push(tinyCode(third, false) + 64, tinyCode(fifth, false), ...new Array(beat - 1).fill(0));
    }
  }
  out.push(255);
  return out;
}

export function tinyStream(sc, v) {
  const scale = scaleOf(sc.opts.key);
  const opt = { ...(sc.opts.tiny[v.name] || {}) };
  if (sc.opts.hits[v.name]) opt.hits = sc.opts.hits[v.name];
  if (opt.chords) return tinyChordStream(sc, v, scale, opt.chords);
  const vibFrom = opt.vib ?? 999, arpFrom = opt.arp ?? 999;
  const out = []; let cur = null; let base = 0;
  const rest = (t, n) => {
    const hits = (opt.hits || []).map((h) => h - base).filter((h) => t <= h && h < t + n);
    if (hits.length) {
      const r = [];
      if (hits[0] > t) r.push(1, ...new Array(hits[0] - t - 1).fill(0));
      hits.forEach((h, i) => { const end = i + 1 < hits.length ? hits[i + 1] : t + n; r.push(0xfe, ...new Array(end - h - 1).fill(0)); });
      return r;
    }
    if (opt.drum && n >= 4 && t % sc.bar === sc.bar - 4) {
      if (opt.drum === 1) return [0xfe, ...new Array(n - 1).fill(0)];
      const a = opt.drum - 1;
      return [3, 0x5f, (a << 4) | 1, 0x0c, 0x11, 0x30, 0x1d, 0x22, ...new Array(n - 1).fill(0)];
    }
    return [1, ...new Array(n - 1).fill(0)];
  };
  for (const sec of sc.order) {
    const { steps, lanes, where } = sc.sections[sec];
    const ev = laneEvents(sc, v, lanes[v.name] || defaultLane(v, steps, where), steps, sec);
    let t = 0;
    for (const [st, ln, n, ins, atn] of ev) {
      if (st > t) out.push(...rest(t, st - t));
      const vib = sc.inst[ins][0] === 'vibrato' || ln >= vibFrom;
      const ib = instBytes(sc, v, ins); ib[1] = (atn & 15) << 4;
      if (!sameArr(ib, cur)) { out.push(...ib); cur = ib; }
      if (scale && ln >= arpFrom) out.push(tinyCode(n, vib) + 64, tinyCode(thirdAbove(n, scale), false), ...new Array(ln - 1).fill(0));
      else out.push(tinyCode(n, vib), ...new Array(ln - 1).fill(0));
      t = st + ln;
    }
    if (t < steps) out.push(...rest(t, steps - t));
    base += steps;
  }
  out.push(255);
  return out;
}

// ---------------------------------------------------------------- project -> sound table
// One project = several songs (share the music areas) + effects; as build.sh did:
// os7music (all scores) -> Tiny melody/harmony where '#! engine tiny' -> repeating drums ('#! noiseloop').
// a lane that repeats exactly inside its section is stored once and looped (OS7 repeat byte)
function lanePeriod(v, ev, steps) {
  if (!ev.length) return { steps, ev };
  for (let P = 1; P <= steps / 2; P++) {
    if (steps % P) continue;
    const first = ev.filter((e) => e[0] < P); let ok = first.length && first[0][0] === 0;
    for (let k = 0; ok && k < steps / P; k++) {
      const g = ev.filter((e) => e[0] >= k * P && e[0] < (k + 1) * P);
      ok = g.length === first.length && g.every((e, i) => e[0] - k * P === first[i][0] && e[1] === first[i][1] && e[2] === first[i][2] && e[3] === first[i][3] && e[4] === first[i][4] && (v.kind === 'noise' || e[0] - k * P + e[1] <= P));
    }
    if (ok) return { steps: P, ev: first };
  }
  return { steps, ev };
}
// '#! chain on' (cut at sections) or '#! chain N' (also every N bars): the song becomes a play-song
// list. Each piece of each voice is its own stream; identical pieces are stored once, and a piece
// that repeats inside itself is stored as one period that loops. A cut is only made where no
// melody note or drum is still sounding.
function tinySteps(flat) {
  const steps = []; let i = 0, inst = null, sounding = false;
  while (i < flat.length && flat[i] !== 0xff) {
    const b = []; const before = inst;
    while (flat[i] === 2) { inst = flat.slice(i, i + 4); b.push(...inst); i += 4; }
    const c = flat[i++]; b.push(c); let note = false;
    if (c === 3) { b.push(...flat.slice(i, i + 7)); i += 7; sounding = true; }
    else if (c === 0xfe) sounding = true;
    else if (c === 1) sounding = false;
    else if (c !== 0) { note = true; sounding = true; if ((c - 4) & 0x40) b.push(flat[i++]); }
    steps.push({ b, hold: c === 0, held: c === 0 && sounding, note, before, silent: c === 1 || (c === 0 && !sounding) });
  }
  return steps;
}
function chainSong(sc) {
  const U = sc.step; const total = sc.order.reduce((a, x) => a + sc.sections[x].steps, 0);
  const every = typeof sc.opts.chain === 'number' ? sc.opts.chain * sc.bar : 0;
  let cuts = new Set(); { let b = 0; for (const sec of sc.order) { const n = sc.sections[sec].steps; for (let t = 0; t < n; t += every || n) cuts.add(b + t); b += n; } }
  const absEvents = (v, order) => { const out = []; let b = 0; for (const sec of order) { const { steps, lanes, where } = sc.sections[sec]; for (const e of laneEvents(sc, v, lanes[v.name] || defaultLane(v, steps, where), steps, sec)) out.push([e[0] + b, ...e.slice(1)]); b += steps; } return [out, b]; };
  const data = sc.voices.map((v) => {
    if (isTiny(sc, v)) return { v, tiny: tinySteps(tinyStream(sc, v)) };
    let ev;
    if (v.kind === 'noise' && sc.opts.noiseloop) { const [one, n] = absEvents(v, sc.opts.noiseloop); ev = []; for (let b = 0; b < total; b += n) for (const e of one) if (e[0] + b < total) ev.push([e[0] + b, ...e.slice(1)]); }
    else ev = absEvents(v, sc.order)[0];
    return { v, ev };
  });
  // drop the cuts that would break a sounding note
  for (const { v, ev, tiny } of data) for (const c of [...cuts]) {
    if (!c) continue;
    if (tiny) { if (tiny[c] && tiny[c].held) cuts.delete(c); continue; }
    if (v.kind === 'pitch') continue;                       // the muted pitch voice can be cut anywhere
    if (v.kind === 'noise') { const k = ev.findLast((e) => e[0] < c); if (k && !ev.some((e) => e[0] === c)) { const dr = sc.drums[k[2]]; if (!dr.max || k[0] * U + dr.max > c * U) cuts.delete(c); } continue; }
    if (ev.some((e) => e[0] < c && e[0] + e[1] > c)) cuts.delete(c);
  }
  cuts = [...cuts].sort((a, b) => a - b);
  const entries = []; const seen = {}; const count = {};
  const steps = cuts.map((a, ci) => {
    const b = ci + 1 < cuts.length ? cuts[ci + 1] : total; const n = b - a; const list = [];
    data.forEach(({ v, ev, tiny }, i) => {
      let e;
      if (tiny) {
        const part = tiny.slice(a, b); if (part.every((x) => x.silent)) return;
        const bytes = part.flatMap((x) => x.b);
        const first = part.find((x) => x.note || x.b[0] === 2);
        if (first && first.note && first.b[0] !== 2 && part[0].before) bytes.unshift(...part[0].before);
        else if (first && first.note && first.b[0] !== 2) { const k = part.indexOf(first); const ins = tiny.slice(0, a + k + 1).reverse().find((x) => x.b[0] === 2); if (ins) bytes.unshift(...ins.b.slice(0, 4)); }
        bytes.push(0, 0xff);                               // one spare step: the list restarts the voice a frame before the loop would
        e = { kind: 'tiny', ch: v.kind === 'tone1' ? 1 : 2, step: U, data: bytes, bytes: bytes.length + 4 };
      } else {
        let part = [];
        for (const x of ev) {
          if (v.kind === 'pitch') { const s0 = Math.max(x[0], a), s1 = Math.min(x[0] + x[1], b); if (s1 > s0) part.push([s0 - a, s1 - s0, ...x.slice(2)]); }
          else if (x[0] >= a && x[0] < b) part.push([x[0] - a, ...x.slice(1)]);
        }
        if (!part.length) return;
        const lp = lanePeriod(v, part, n);
        const st = buildVoice({ ...sc, loop: lp.steps < n }, v, [sc.order[0]], lp);
        e = { kind: 'os7', ch: v.ch, stream: st, data: st.b, bytes: st.b.length };
      }
      const key = JSON.stringify([v.name, e.kind, e.data]);
      if (!seen[key]) {
        count[v.name] = (count[v.name] || 0) + 1;
        const tag = `${v.name}${count[v.name]}`;
        Object.assign(e, { const: `Snd${sc.prefix}${tag}`, label: `${sc.prefix}${tag}`, area: MUSIC_AREAS[i], role: 'music', voice: tag, song: sc.prefix });
        seen[key] = e; entries.push(e);
      }
      list.push(seen[key]);
    });
    if (!list.length) list.push(entries[0]);
    return { frames: n * U, entries: list, at: a };
  });
  return { entries, seq: { name: 'Song', label: `${sc.prefix}Song`, owner: sc.prefix, loop: sc.loop, steps } };
}

export function buildProject(scores) {
  const entries = []; let nmus = 0, minAreas = 0; const songs = []; const seqs = [];
  for (const sc of scores) {
    if (sc.voices.length && sc.opts.chain) {
      const c = chainSong(sc); entries.push(...c.entries); seqs.push(c.seq);
      nmus = Math.max(nmus, sc.voices.length); songs.push({ sc, frames: songFrames(sc), seq: c.seq, voices: c.entries });
      continue;
    }
    if (!sc.voices.length && sc.raws.some((r) => r.area !== null && r.area !== undefined)) {
      // table mode (imported sound tables): every raw is one table entry at its own area
      const byName = {};
      for (const r of sc.raws) {
        const t = r.same ? sc.raws.find((x) => x.name === r.same) : r; const K = r.area ?? 0;
        const e = { const: `Snd${sc.prefix}${r.name}`, label: `${sc.prefix}${r.name}`, dataLabel: `${sc.prefix}${t.name}`, shared: !!r.same, area: 0x702B + 10 * K, role: K < 4 ? 'music' : 'effect',
          kind: t.tiny ? 'tiny' : 'os7', ch: t.ch, step: t.tiny ? t.data[0] : undefined, data: t.tiny ? t.data.slice(1) : t.data, bytes: r.same ? 0 : t.data.length + (t.tiny ? 3 : 0), song: null, owner: sc.prefix, raw: true, voice: r.name };
        byName[r.name] = e; entries.push(e); minAreas = Math.max(minAreas, K + 1);
      }
      for (const q of sc.seqs) {
        const seq = { name: q.name, label: `${sc.prefix}${q.name}`, owner: sc.prefix, loop: q.loop, steps: q.steps.map((st) => ({ frames: st.frames, entries: st.names.map((n) => byName[n]) })) };
        seqs.push(seq); songs.push({ sc, frames: q.steps.reduce((a, st) => a + st.frames, 0), seq, voices: [], name: q.name });
      }
      continue;
    }
    if (!sc.voices.length) {
      const mr = sc.raws.filter((r) => r.music);
      if (mr.length > 4) throw new ScoreError(`${sc.prefix}: at most 4 raw music streams`);
      if (mr.length) {
        const vs = mr.map((r, i) => ({ const: `Snd${sc.prefix}${r.name}`, label: `${sc.prefix}${r.name}`, area: MUSIC_AREAS[i], role: 'music', kind: 'os7', ch: r.ch, data: r.data, bytes: r.data.length, voice: r.name, song: sc.prefix, raw: true }));
        entries.push(...vs); nmus = Math.max(nmus, vs.length);
        songs.push({ sc, frames: Math.max(1, ...mr.map((r) => os7Frames(r.data))), voices: vs, raw: true });
      }
      continue;
    }
    const voices = [];
    sc.voices.forEach((v, i) => {
      const label = v.label || `${sc.prefix}${v.name}`;
      const constName = v.const || `Snd${sc.prefix}${v.name}`;
      let e;
      if (isTiny(sc, v)) {
        const data = tinyStream(sc, v);
        const ch = v.kind === 'tone1' ? 1 : 2;
        e = { const: constName, label, area: MUSIC_AREAS[i], role: 'music', kind: 'tiny', ch, step: sc.step, data, bytes: data.length + 4 };
      } else {
        let st;
        if (v.kind === 'noise' && sc.opts.noiseloop) {
          const loopSc = { ...sc, loop: true };
          st = buildVoice(loopSc, v, sc.opts.noiseloop);
        } else st = buildVoice(sc, v, sc.order);
        e = { const: constName, label, area: MUSIC_AREAS[i], role: 'music', kind: 'os7', ch: v.ch, stream: st, data: st.b, bytes: st.b.length };
      }
      e.voice = v.name; e.song = sc.prefix; voices.push(e); entries.push(e);
    });
    nmus = Math.max(nmus, sc.voices.length);
    songs.push({ sc, frames: songFrames(sc), voices });
  }
  const effects = scores.flatMap((sc) => sc.effects.map((fx) => [sc, fx]));
  const tableMode = (sc) => !sc.voices.length && sc.raws.some((r) => r.area !== null && r.area !== undefined);
  const rawFx = scores.flatMap((sc) => (tableMode(sc) ? [] : sc.raws.filter((r) => !r.music).map((r) => [sc, r])));
  const fxChans = [0, 1, 2, 3].filter((c) => effects.some(([, f]) => f.ch === c) || rawFx.some(([, r]) => r.ch === c));
  const fxArea = Object.fromEntries(fxChans.map((c, i) => [c, 0x702B + 10 * (nmus + i)]));
  for (const [sc, fx] of effects) {
    const st = buildEffect(sc, fx);
    entries.push({ const: fx.const || `Snd${fx.name}`, label: fx.label || `Sfx${fx.name}`, area: fxArea[fx.ch], role: 'effect', kind: 'os7', ch: fx.ch, stream: st, data: st.b, bytes: st.b.length, song: null, owner: sc.prefix, fx: fx.name });
  }
  for (const [sc, r] of rawFx) entries.push({ const: `Snd${sc.prefix}${r.name}`, label: `${sc.prefix}${r.name}`, area: fxArea[r.ch], role: 'effect', kind: 'os7', ch: r.ch, data: r.data, bytes: r.data.length, song: null, raw: true, owner: sc.prefix });
  // a play-song list can only name sounds 1 to 63: the sounds the lists start go first in the table
  if (seqs.length) {
    const used = new Set(seqs.flatMap((q) => q.steps.flatMap((st) => st.entries)));
    const inTable = new Set(scores.filter(tableMode).map((sc) => sc.prefix));
    const first = entries.filter((e) => used.has(e) || inTable.has(e.owner)), rest = entries.filter((e) => !first.includes(e));
    if ([...used].some((e) => first.indexOf(e) >= 63)) throw new ScoreError(`the play-song lists start ${used.size} different sounds and the table places some after number 63, the highest a list can name. Keep one game's sound table per project, or use fewer pieces (a coarser "chained" setting).`);
    entries.length = 0; entries.push(...first, ...rest);
  }
  for (const q of seqs) q.bytes = q.steps.reduce((a, st) => a + 2 + st.entries.length, 2);
  const seen = new Set();
  for (const e of entries) for (const k of [e.const, e.label]) { if (seen.has(k)) throw new ScoreError(`name ${k} used twice across the songs (give each song its own prefix)`); seen.add(k); }
  return { entries, songs, seqs, areas: Math.max(nmus + fxChans.length, minAreas), nmus };
}

const hex2 = (b) => '$' + b.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (w) => '$' + w.toString(16).toUpperCase().padStart(4, '0');

// Amy source: consts + sound table + data blocks (the same text sound.alexis holds)
export function toAmy(project, scores, table = 'FzSoundTable') {
  const { entries, songs, areas } = project;
  const L = [];
  entries.forEach((e, i) => L.push(`const ${e.const} = ${i + 1}`));
  const first = scores.find((s) => s.voices.length) || scores[0];
  L.push(`const ${first.prefix}Areas = ${areas}`);
  for (const s of songs) L.push(`const ${s.sc.prefix}${s.name || ''}${s.name ? 'Frames' : 'LoopFrames'} = ${s.frames}`);
  L.push('');
  L.push(`data ${table} words ` + entries.map((e) => `@${e.dataLabel || e.label},${hex4(e.area)}`).join(',') + ',0');
  for (const q of project.seqs || []) {
    // play-song list: frames (word), then (count-1)<<6 | first sound, the other sounds; ends with 0 or the address to loop to
    const b = [];
    for (const st of q.steps) {
      const ids = st.entries.map((e) => entries.indexOf(e) + 1);
      b.push(st.frames & 255, st.frames >> 8, ((ids.length - 1) << 6) | ids[0], ...ids.slice(1));
    }
    L.push(`data ${q.label} bytes`);
    for (let i = 0; i < b.length; i += 20) L.push('  ' + b.slice(i, i + 20).map(hex2).join(','));
    L.push('end data', q.loop ? `data ${q.label}End words @${q.label}` : `data ${q.label}End words 0`);
  }
  for (const e of entries) {
    if (e.shared) continue;
    if (e.kind === 'tiny') {
      L.push(`data ${e.label} bytes ${e.ch === 1 ? '$44' : '$84'}`);
      L.push(`data ${e.label}P words @sndtiny_${e.ch}`);
      L.push(`data ${e.label}B bytes`);
      const body = [e.step, ...e.data];
      for (let i = 0; i < body.length; i += 24) L.push('  ' + body.slice(i, i + 24).map(hex2).join(','));
      L.push('end data');
    } else {
      L.push(`data ${e.label} bytes`);
      for (let i = 0; i < e.data.length; i += 20) L.push('  ' + e.data.slice(i, i + 20).map(hex2).join(','));
      L.push('end data');
    }
  }
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- score text writer
const laneTokens = (toks) => toks.map(([t]) => t);
export function serialize(sc) {
  const L = [...(sc.comments || [])];
  for (const l of sc.optLines || []) L.push(l);
  if (sc.title) L.push(`title  ${sc.title}`);
  L.push(`prefix ${sc.prefix}`);
  if (sc.table) L.push(`table  ${sc.table}`);
  if (sc.voices.length) {
    L.push(`step   ${sc.step}`, `bar    ${sc.bar}`, `loop   ${sc.loop ? 'on' : 'off'}`, `layout ${sc.layout}`, `floor  ${sc.floor}`);
    for (const v of sc.voices) {
      let s = `voice ${v.name.padEnd(5)} ${v.kind}`;
      if (v.kind !== 'pitch' && v.kind !== 'noise') s += ` atn=${v.atn} inst=${v.inst}`;
      L.push(s);
    }
  } else L.push(`step   ${sc.step}`);
  for (const [name, [kind, p]] of Object.entries(sc.inst)) {
    if (name === kind && JSON.stringify(p) === JSON.stringify(INST_DEFAULTS[kind])) continue;
    const d = INST_DEFAULTS[kind];
    const parts = Object.entries(p).filter(([k, v]) => !(k in d) || ['avals', 'astep', 'per', 'first'].includes(k) || v !== d[k]).map(([k, v]) => `${k}=${v}`);
    L.push(`inst ${name} ${kind}${parts.length ? ' ' + parts.join(' ') : ''}`);
  }
  for (const [c, d] of Object.entries(sc.drums)) {
    let s = `drum ${c} ctrl=${d.ctrl} atn=${d.atn}`;
    if (d.env) s += ` env=${d.env.join(',')}`;
    if (d.max) s += ` max=${d.max}`;
    L.push(s);
  }
  for (const [name, sec] of Object.entries(sc.sections)) {
    L.push('', sec.steps % sc.bar === 0 ? `section ${name} bars=${sec.steps / sc.bar}` : `section ${name} steps=${sec.steps}`);
    for (const v of sc.voices) {
      const toks = sec.lanes[v.name];
      if (!toks) continue;
      const words = laneTokens(toks);
      // one line per 4 bars where bar lines exist
      const lines = []; let cur = [], bars = 0;
      for (const w of words) { cur.push(w); if (w === '|') { bars++; if (bars % 4 === 0) { lines.push(cur.join(' ')); cur = []; } } }
      if (cur.length) lines.push(cur.join(' '));
      L.push(`${(v.name + ':').padEnd(7)}${lines[0] || ''}`);
      for (const l of lines.slice(1)) L.push('       ' + l);
    }
  }
  if (sc.order.length) L.push(`play ${sc.order.join(' ')}`);
  for (const fx of sc.effects) {
    let s = `effect ${fx.name} ${fx.kind || ['noise', 'tone1', 'tone2', 'tone3'][fx.ch]}`;
    if (fx.const) s += ` const=${fx.const}`;
    if (fx.label) s += ` label=${fx.label}`;
    L.push(s);
    for (const [tok] of fx.cmds) L.push('  ' + tok.join(' '));
  }
  for (const r of sc.raws || []) {
    L.push('', `raw ${r.name}${r.music ? ' music' : ''} ${['noise', 'tone1', 'tone2', 'tone3'][r.ch]}${r.tiny ? ' tiny' : ''}${r.area !== null && r.area !== undefined ? ' area=' + r.area : ''}${r.same ? ' same=' + r.same : ''}`);
    for (let k = 0; k < r.data.length; k += 16) L.push('  ' + r.data.slice(k, k + 16).map(hex2).join(','));
  }
  for (const q of sc.seqs || []) {
    L.push('', `seq ${q.name}`);
    for (const st of q.steps) L.push(`  ${st.frames} ${st.names.join(' ')}`);
    L.push(q.loop ? '  loop' : '  end');
  }
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- assembler source -> score (sound table + play-song lists)
function asmValue(t) {
  let n = 0, label = null;
  for (const part of t.split('+')) {
    const x = part.trim(); let m;
    if ((m = /^(?:0x|\$)([0-9a-f]+)$/i.exec(x))) n += parseInt(m[1], 16);
    else if ((m = /^([0-9a-f]+)h$/i.exec(x))) n += parseInt(m[1], 16);
    else if (/^\d+$/.test(x)) n += +x;
    else if (/^[A-Za-z_.][\w.]*$/.test(x)) label = x;
    else throw new ScoreError(`cannot read "${t}" in the assembler text`);
  }
  return { n, label };
}
export function parseAsm(text) {
  const blocks = []; let cur = null;
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/;.*/, '');
    const lm = /^\s*([A-Za-z_.][\w.]*):/.exec(line);
    if (lm) { cur = { name: lm[1], items: [] }; blocks.push(cur); line = line.slice(lm[0].length); }
    const m = /^\s*\.?(db|dw|defb|defw|byte|word)\b(.*)$/i.exec(line);
    if (!m || !cur) continue;
    const w = /^(dw|defw|word)$/i.test(m[1]);
    for (const part of m[2].split(',')) { if (part.trim()) cur.items.push({ w, ...asmValue(part.trim()) }); }
  }
  const streams = {}, seqs = []; let table = null;
  for (const b of blocks) {
    const it = b.items; if (!it.length) continue;
    if (it.every((x) => x.w) && it.length % 2 === 0 && it[0].label) { table = []; for (let i = 0; i < it.length; i += 2) table.push({ label: it[i].label, area: Math.round((it[i + 1].n - 0x702B) / 10) }); }
    else if (it[0].w && !it[0].label) {
      const q = { name: b.name, steps: [], loop: false }; let i = 0;
      while (i < it.length) {
        const d = it[i++]; if (d.label) { q.loop = true; break; } if (!d.n) break;
        const hdr = it[i++].n; const ids = [hdr & 63]; for (let k = 0; k < hdr >> 6; k++) ids.push(it[i++].n & 63);
        q.steps.push({ frames: d.n, ids });
      }
      seqs.push(q);
    } else if (it.length > 2 && !it[0].w && it[1].w && it[1].label && /tiny/i.test(it[1].label)) streams[b.name] = { tiny: true, ch: it[0].n >> 6, data: it.slice(2).map((x) => x.n & 255) };
    else streams[b.name] = { tiny: false, ch: it[0].n >> 6, data: it.filter((x) => !x.w).map((x) => x.n & 255) };
  }
  return { streams, table, seqs };
}
export function asmToScore(text, prefix = 'Raw', title = 'Imported sound table') {
  const { streams, table, seqs } = parseAsm(text);
  if (!table) return null;
  const clean = (n) => n.replace(/[^A-Za-z0-9]/g, '');
  const L = [`title  ${title}`, `prefix ${prefix}`]; const names = []; const first = {};
  table.forEach((t, i) => {
    const st = streams[t.label]; if (!st) throw new ScoreError(`sound table entry ${i + 1}: no data found for ${t.label}`);
    let name = clean(t.label);
    if (t.label in first) { name = `${name}x${i + 1}`; L.push('', `raw ${name} ${['noise', 'tone1', 'tone2', 'tone3'][st.ch]} area=${t.area} same=${first[t.label]}`); }
    else {
      first[t.label] = name;
      L.push('', `raw ${name} ${['noise', 'tone1', 'tone2', 'tone3'][st.ch]}${st.tiny ? ' tiny' : ''} area=${t.area}`);
      for (let k = 0; k < st.data.length; k += 16) L.push('  ' + st.data.slice(k, k + 16).map(hex2).join(','));
    }
    names.push(name);
  });
  for (const q of seqs) {
    L.push('', `seq ${clean(q.name)}`);
    for (const st of q.steps) { for (const id of st.ids) if (!names[id - 1]) throw new ScoreError(`${q.name}: sound ${id} is not in the table`); L.push(`  ${st.frames} ${st.ids.map((id) => names[id - 1]).join(' ')}`); }
    L.push(q.loop ? '  loop' : '  end');
  }
  return L.join('\n') + '\n';
}

// a score that is a sound table (imported streams at fixed areas) with play-song lists
export const isTable = (sc) => !sc.voices.length && sc.raws.some((r) => r.area !== null && r.area !== undefined);
// Tiny Sound note codes that fall outside the driver's period table.
export function tinyProblems(data) {
  const bad = []; let i = 0, step = 0;
  while (i < data.length) {
    const c = data[i++];
    if (c === 0xff) continue;
    if (c === 2) { i += 3; continue; }
    if (c === 3) { i += 7; step++; continue; }
    if (c === 0 || c === 1 || c === 0xfe) { step++; continue; }
    const b = (c - 4) & 255, vibrato = b >>> 7;
    if (2 * (b & 63) + 1 + vibrato >= TINY_NOTES.length) bad.push({ step, code: c });
    if (b & 0x40) { const p = data[i++]; if (2 * ((p - 4) & 63) + 1 + vibrato >= TINY_NOTES.length) bad.push({ step, code: p }); }
    step++;
  }
  return bad;
}
