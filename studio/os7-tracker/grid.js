// grid.js - a section's lanes as one cell per step (the tracker view) and back to score tokens.
import { laneEvents } from './music-core.js';

// ---------------------------------------------------------------- grid model
export const COLS = ['tone1', 'tone2', 'pitch', 'noise'];
export const COLNAME = { tone1: 'Melody', tone2: 'Harmony', pitch: 'Bass', noise: 'Drums' };
export const colTitle = (k, v) => (v && v.kind === 'tone3' ? 'Tone 3' : COLNAME[k]);
export const voiceOf = (s, kind) => s.voices.find((v) => v.kind === kind || (kind === 'pitch' && v.kind === 'tone3'));
export function secStart(s, name) { let t = 0; for (const x of s.order) { if (x === name) return t; t += s.sections[x].steps; } return -1; }

export function laneCells(s, v, name) {
  const { steps, lanes, where } = s.sections[name];
  const cells = new Array(steps).fill(null);
  if (!v) return cells;
  const toks = lanes[v.name] || (v.kind === 'noise' ? [['.'.repeat(steps), where]] : [[`r:${steps}`, where]]);
  const ev = laneEvents(s, v, toks, steps, name);
  if (v.kind === 'noise') { for (const [t, , c] of ev) cells[t] = { t: 'drum', c }; return cells; }
  let end = 0;
  if (ev.length && ev[0][0] > 0) cells[0] = { t: 'off' };   // silence before the first note
  for (const [t, ln, n, ins, atn] of ev) {
    if (t > end && end > 0) cells[end] = { t: 'off' };
    cells[t] = { t: 'note', n, inst: ins, atn, ln };
    end = t + ln;
  }
  if (end < steps && end > 0) cells[end] = { t: 'off' };
  if (v.kind === 'tone1' && s.opts.hits[v.name]) {
    const base = secStart(s, name);
    for (const h of s.opts.hits[v.name]) { const r = h - base; if (r >= 0 && r < steps) cells[r] = { ...(cells[r] || { t: 'off' }), hit: true }; }
  }
  return cells;
}

export function cellsToTokens(s, v, cells) {
  const steps = cells.length;
  if (v.kind === 'noise') {
    const out = [];
    for (let b = 0; b < steps; b += s.bar) {
      out.push(cells.slice(b, b + s.bar).map((c) => (c && c.t === 'drum' ? c.c : '.')).join(''));
      if (b + s.bar < steps) out.push('|');
    }
    return out;
  }
  const marks = [];
  for (let i = 0; i < steps; i++) if (cells[i] && (cells[i].t === 'note' || cells[i].t === 'off')) marks.push(i);
  if (!marks.length || marks[0] !== 0) marks.unshift(0);
  const out = []; let t = 0;
  for (let k = 0; k < marks.length; k++) {
    const p = marks[k], q = k + 1 < marks.length ? marks[k + 1] : steps;
    const c = cells[p];
    let tok;
    if (c && c.t === 'note') {
      tok = `${c.n}:${q - p}`;
      if (c.inst && c.inst !== v.inst) tok += c.inst;
      if (c.atn !== undefined && c.atn !== v.atn && v.kind !== 'pitch') tok += `!${c.atn}`;
    } else tok = `r:${q - p}`;
    out.push(tok); t = q;
    if (t < steps && s.bar && t % s.bar === 0) out.push('|');
  }
  return out;
}

