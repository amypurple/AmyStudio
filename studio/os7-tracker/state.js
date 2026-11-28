// state.js - the project in memory: songs (score text + parsed score), cursor, undo, storage.
import { parse, serialize, buildProject, ScoreError } from './music-core.js';
import { FOAMY_SONGS } from './songs.js';

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORE = 'amy-os7-tracker-v2';

// T: everything the page shares. refresh() is filled in by app.js.
export const T = {
  songs: [], si: 0, sec: null, cur: { row: 0, col: 0 }, anchor: null, clip: null,
  octave: 5, tab: 'song', fx: 0, follow: true, loop: true,
  mute: [false, false, false, false], undo: {}, redo: {}, seqSel: 0, tinyFix: true,
  refresh: () => {}, project: null, projectError: '',
};
export const song = () => T.songs[T.si];
export const sc = () => T.songs[T.si].sc;
export const hasPattern = (s) => s.voices.length > 0;

export function status(text, kind = 'ok') {
  const el = $('status'); el.textContent = text; el.dataset.kind = kind;
  clearTimeout(status.t);
  if (kind === 'ok') status.t = setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 4000);
}

export function load(list) {
  let saved = null;
  if (!list) { try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { saved = null; } }
  const src = list || (saved && saved.length ? saved : FOAMY_SONGS);
  const out = [];
  for (const s of src) { try { out.push({ file: s.file || 'song', text: s.text, sc: parse(s.text, s.file || 'song') }); } catch (e) { console.warn(e); } }
  T.songs = out.length ? out : FOAMY_SONGS.map((s) => ({ file: s.file, text: s.text, sc: parse(s.text, s.file) }));
  T.si = 0; T.sec = null; T.cur = { row: 0, col: 0 }; T.anchor = null; T.undo = {}; T.redo = {};
}
export function save() { try { localStorage.setItem(STORE, JSON.stringify(T.songs.map((s) => ({ file: s.file, text: s.text })))); } catch (e) { /* storage may be off */ } }
export function resetStore() { try { localStorage.removeItem(STORE); } catch (e) { /* storage off */ } }
export const projectJSON = () => JSON.stringify({ format: 'amy-os7-tracker', version: 2, songs: T.songs.map((s) => ({ file: s.file, text: s.text })) }, null, 1);

export function rebuildProject() {
  try { T.project = buildProject(T.songs.map((x) => x.sc)); T.projectError = ''; }
  catch (e) { T.project = null; T.projectError = e.message; }
}

// '#!' lines are regenerated from the options object after every edit
export function syncOptLines(s) {
  const o = s.opts; const L = [];
  if (o.engine === 'tiny') L.push('#! engine tiny' + (o.tinyVoices && o.tinyVoices.length ? ' ' + o.tinyVoices.join(' ') : ''));
  if (o.chain) L.push('#! chain ' + (o.chain === true ? 'on' : o.chain));
  if (o.noiseloop && o.noiseloop.length) L.push('#! noiseloop ' + o.noiseloop.join(' '));
  if (o.key) L.push(`#! key ${o.key.tonic} ${o.key.mode}`);
  for (const [v, d] of Object.entries(o.tiny)) { const p = Object.entries(d).filter(([, x]) => x).map(([k, x]) => `${k}=${x}`); if (p.length) L.push(`#! tiny ${v} ${p.join(' ')}`); }
  for (const [v, h] of Object.entries(o.hits)) if (h && h.length) L.push(`#! hits ${v} ${[...h].sort((a, b) => a - b).join(',')}`);
  s.optLines = L;
}

// Apply a change to the current score. The change is made on a copy, written back to
// text, parsed again and encoded; if any step fails nothing is kept and the error is shown.
export function commit(mutator, quiet = false) {
  const s = song(); const before = s.text;
  let ok = false;
  try {
    const copy = parse(s.text, s.file);
    mutator(copy);
    syncOptLines(copy);
    const text = serialize(copy);
    const sc2 = parse(text, s.file);
    buildProject([sc2]);
    if (text !== before) {
      (T.undo[T.si] = T.undo[T.si] || []).push(before);
      if (T.undo[T.si].length > 300) T.undo[T.si].shift();
      T.redo[T.si] = [];
    }
    s.text = text; s.sc = sc2; save(); ok = true;
    if (!quiet) status('');
  } catch (e) {
    status((e instanceof ScoreError ? '' : 'Error: ') + e.message, 'err');
  }
  T.refresh();
  return ok;
}
export function setText(text, file) {
  const s = song(); const sc2 = parse(text, file || s.file); buildProject([sc2]);
  (T.undo[T.si] = T.undo[T.si] || []).push(s.text); T.redo[T.si] = [];
  s.text = text; s.sc = sc2; save();
}
function swap(from, to, label) {
  const a = T[from][T.si]; if (!a || !a.length) return;
  (T[to][T.si] = T[to][T.si] || []).push(song().text);
  const t = a.pop(); song().text = t; song().sc = parse(t, song().file); save(); T.refresh(); status(label);
}
export const undoLast = () => swap('undo', 'redo', 'Undone');
export const redoLast = () => swap('redo', 'undo', 'Redone');

export function addSong(text, file = 'new') {
  const s2 = parse(text, file); buildProject([s2]);
  T.songs.push({ file, text, sc: s2 }); T.si = T.songs.length - 1; T.sec = null; T.cur = { row: 0, col: 0 }; T.anchor = null; save();
}
export function freePrefix(base) {
  const used = new Set(T.songs.map((s) => s.sc.prefix));
  if (!used.has(base)) return base;
  for (let i = 2; i < 99; i++) if (!used.has(base + i)) return base + i;
  return base + Date.now() % 1000;
}
