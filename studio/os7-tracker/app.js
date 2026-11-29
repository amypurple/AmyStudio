// app.js - the tracker page: project list, pattern editor (cursor, selection, clipboard,
// transpose), transport, meters and scope. Panels and dialogs live in panels.js.
import { T, $, esc, sc, commit, load, save, status, undoLast, redoLast, rebuildProject, hasPattern } from './state.js';
import { COLS, colTitle, voiceOf, secStart, laneCells, cellsToTokens } from './grid.js';
import { parse, midi, noteName, isTiny, songFrames, FPS } from './music-core.js';
import { playSong, stop, isPlaying, getAnalyser, previewNote, tryDrum, secStartStep } from './audio.js';
import { renderInspector, renderWorkspace, openNew, openImport, openExport, openHelp, openLibrary } from './panels.js?v=20261129-os7-library';
import { projectJSON } from './state.js';
import { TRACKER_BLOCK_ID, TRACKER_FILE, describeProject, parseTrackerProject, studioBlockText } from './studio-link.js';
import { createToolBridgeClient, toolBridgeText } from '../core/toolBridge.js?v=20261127-tool-bridge';

let lastPlay = null, lastFrame = 0;

// ---------------------------------------------------------------- project list
function entryBytes(s) { return T.project ? T.project.entries.filter((e) => e.song === s.prefix || e.owner === s.prefix).reduce((a, e) => a + e.bytes, 0) + (T.project.seqs || []).filter((q) => q.owner === s.prefix).reduce((a, q) => a + q.bytes, 0) : null; }
function typeTag(s) {
  if (hasPattern(s)) { const t = s.voices.filter((v) => isTiny(s, v)).length; return (t ? 'Tiny + OS7' : 'OS7') + (s.layout === 'threetone' ? ' · 3 tones' : ' · noise bass'); }
  if (s.seqs.length || s.raws.some((r) => r.area !== null && r.area !== undefined)) return `Sound table · ${s.seqs.length} song${s.seqs.length === 1 ? '' : 's'}`;
  if (s.raws.some((r) => r.music)) return 'Raw OS7 music';
  return `${s.effects.length + s.raws.length} effects`;
}
function renderProject() {
  $('songs').innerHTML = T.songs.map((x, i) => { const b = entryBytes(x.sc); return `<button class="srow" role="option" aria-selected="${i === T.si}" data-i="${i}"><span class="pf">${esc(x.sc.prefix)}</span><span><span class="ti">${esc(x.sc.title || x.file || 'untitled')}</span><span class="tg">${esc(typeTag(x.sc))}</span></span><span class="by">${b === null ? '' : b}</span></button>`; }).join('');
  $('songs').querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { stop(); T.si = +b.dataset.i; T.sec = null; T.cur = { row: 0, col: 0 }; T.anchor = null; T.fx = 0; T.dataSel = 0; T.refresh(); }));
  const p = T.project;
  $('rom').innerHTML = p ? `<div class="big">${p.entries.reduce((a, e) => a + e.bytes, 0) + 4 * p.entries.length + 2 + (p.seqs || []).reduce((a, q) => a + q.bytes, 0)} <small>bytes in ROM</small></div><div>${p.entries.length} sounds · ${p.areas} sound areas · ${p.areas * 10 + 1} bytes RAM</div>` : `<div class="bad">${esc(T.projectError)}</div>`;
}
function moveSong(d) { const j = T.si + d; if (j < 0 || j >= T.songs.length) return; [T.songs[T.si], T.songs[j]] = [T.songs[j], T.songs[T.si]]; [T.undo[T.si], T.undo[j]] = [T.undo[j], T.undo[T.si]]; T.redo = {}; T.si = j; save(); T.refresh(); }
$('sUp').onclick = () => moveSong(-1); $('sDown').onclick = () => moveSong(1);
$('sDup').onclick = () => {
  const s = T.songs[T.si]; const used = new Set(T.songs.map((x) => x.sc.prefix)); let p = s.sc.prefix + '2'; for (let i = 2; used.has(p); i++) p = s.sc.prefix + i;
  let t = s.text.replace(/^prefix\s+\w+/m, `prefix ${p}`);
  t = t.replace(/^(effect\s+)(\w+)(.*)$/gm, (m, a, n, r) => `${a}${p}${n}${r.replace(/\s(const|label)=\S+/g, '')}`);
  try { T.songs.splice(T.si + 1, 0, { file: s.file + '-copy', text: t, sc: parse(t, 'copy') }); T.si += 1; T.undo = {}; T.redo = {}; save(); T.refresh(); status(`Duplicated as ${p}`); } catch (e) { status(e.message, 'err'); }
};
$('sDel').onclick = () => { if (T.songs.length < 2) { status('A project keeps at least one entry', 'err'); return; } const n = sc().prefix; stop(); T.songs.splice(T.si, 1); T.si = Math.max(0, T.si - 1); T.sec = null; T.undo = {}; T.redo = {}; save(); T.refresh(); status(`${n} removed`); };

// ---------------------------------------------------------------- toolbar and cell bar
function renderToolbar() {
  const s = sc(); const el = $('toolbar');
  if (!hasPattern(s)) { el.innerHTML = `<div class="grp"><b>${esc(s.title || s.prefix)}</b><span class="note">${s.seqs.length ? 'sound table and play-song lists' : 'no pattern: effects and raw data'}</span></div>`; return; }
  if (!T.sec || !(T.sec in s.sections)) T.sec = s.order[0] || Object.keys(s.sections)[0];
  const sec = s.sections[T.sec];
  el.innerHTML = `<div class="grp" role="group" aria-label="Sections">${Object.entries(s.sections).map(([n, x]) => `<button class="${n === T.sec ? 'on' : ''}" data-s="${esc(n)}" title="${x.steps / s.bar} bars">${esc(n)}</button>`).join('')}
      <button id="newSec" title="New section, a copy of this one">+</button><button id="delSec" class="danger" title="Delete this section">&minus;</button></div>
    <label>bars <input id="secBars" type="number" min="1" max="64" value="${sec.steps / s.bar}"></label>
    <label title="Sections in the order they play">order <input id="order" spellcheck="false" value="${esc(s.order.join(' '))}"></label>
    <div class="grp"><label>octave</label><button id="octDn" aria-label="Octave down">&minus;</button><b class="mono" id="octave">${T.octave}</b><button id="octUp" aria-label="Octave up">+</button></div>
    <label title="Rows the cursor moves after each entry">step <input id="skip" type="number" min="0" max="16" value="${T.skip}"></label>`;
  el.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { T.sec = b.dataset.s; T.cur.row = 0; T.anchor = null; T.refresh(); }));
  $('newSec').onclick = () => {
    const names = Object.keys(s.sections); let n = 'A'; for (let c = 65; c < 91; c++) { n = String.fromCharCode(c); if (!names.includes(n)) break; }
    const from = T.sec;
    if (commit((x) => { const src = x.sections[from]; x.sections[n] = { steps: src.steps, lanes: JSON.parse(JSON.stringify(src.lanes)), where: 'tracker' }; x.order.push(n); })) { T.sec = n; T.refresh(); status(`Section ${n} added to the end of the order`); }
  };
  $('delSec').onclick = () => { const name = T.sec; if (Object.keys(s.sections).length < 2) { status('A song keeps at least one section', 'err'); return; } if (commit((x) => { delete x.sections[name]; x.order = x.order.filter((o) => o !== name); if (!x.order.length) x.order = [Object.keys(x.sections)[0]]; })) { T.sec = null; T.refresh(); } };
  $('secBars').onchange = () => {
    const bars = +$('secBars').value; const name = T.sec;
    commit((x) => {
      const old = x.sections[name].steps, steps = bars * x.bar; const all = {};
      for (const v of x.voices) { const cells = laneCells(x, v, name); const c2 = cells.slice(0, steps).concat(new Array(Math.max(0, steps - old)).fill(null)); if (v.kind !== 'noise' && steps > old && cells.some(Boolean)) c2[old] = c2[old] || { t: 'off' }; all[v.name] = c2; }
      x.sections[name].steps = steps;
      for (const v of x.voices) x.sections[name].lanes[v.name] = cellsToTokens(x, v, all[v.name]).map((t) => [t, 'tracker']);
    });
  };
  $('order').onchange = () => commit((x) => { x.order = $('order').value.trim().split(/\s+/).filter(Boolean); });
  $('octDn').onclick = () => setOctave(T.octave - 1); $('octUp').onclick = () => setOctave(T.octave + 1);
  $('skip').onchange = () => { T.skip = Math.max(0, Math.min(16, +$('skip').value || 0)); };
}
function setOctave(o) { T.octave = Math.max(1, Math.min(7, o)); if ($('octave')) $('octave').textContent = T.octave; }

function renderCellbar() {
  const s = sc(); const el = $('cellbar'); const kind = COLS[T.cur.col]; const v = voiceOf(s, kind); const c = T.cells[T.cur.col][T.cur.row];
  const where = `<span>row <b>${String(T.cur.row).padStart(3, '0')}</b></span><span><b>${esc(colTitle(kind, v))}</b></span>`;
  if (!v) { el.innerHTML = where + '<span>this song has no voice here</span>'; return; }
  if (c && c.t === 'note') {
    const tone = v.kind !== 'pitch';
    el.innerHTML = where + `<span>note <b>${esc(c.n)}</b></span><span>length <b>${c.ln}</b> step${c.ln > 1 ? 's' : ''} = ${c.ln * s.step} frames</span>`
      + (tone ? `<label>instrument <select id="cInst">${Object.keys(s.inst).map((k) => `<option${k === c.inst ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select></label><label title="attenuation at the start of this note; the voice default is ${v.atn}">atn <input id="cAtn" type="number" min="0" max="15" value="${c.atn}"></label>` : '');
    if (tone) {
      $('cInst').onchange = () => editCols([T.cur.col], (cells) => { cells[T.cur.row].inst = $('cInst').value; });
      $('cAtn').onchange = () => editCols([T.cur.col], (cells) => { cells[T.cur.row].atn = +$('cAtn').value; });
    }
  } else if (c && c.t === 'drum') { const d = s.drums[c.c]; el.innerHTML = where + `<span>drum <b>${esc(c.c)}</b></span><span>noise control ${d.ctrl}, atn ${d.atn}</span>`; }
  else if (c && c.t === 'off') el.innerHTML = where + `<span>${c.hit ? '<b>steel-drum hit</b>' : '<b>note off</b>: silence from here'}</span>`;
  else el.innerHTML = where + `<span>${kind === 'noise' ? 'type a drum letter: ' + Object.keys(s.drums).map((k) => `<b>${esc(k)}</b>`).join(' ') : 'empty: the note above keeps sounding'}</span>`;
}

// ---------------------------------------------------------------- pattern grid
const fmtNote = (n) => { const m = /^([A-G])([#b]?)(-?\d)$/.exec(n); return m ? m[1] + (m[2] || '-') + m[3] : n; };
function cellHTML(c, v) {
  if (v.kind === 'noise') return c ? esc(c.c) : '·';
  const tone = v.kind !== 'pitch';
  if (!c) return tone ? '···  ·  ·' : '···';
  if (c.t === 'off') return (c.hit ? '*DR' : '===') + (tone ? '  ·  ·' : '');
  if (!tone) return fmtNote(c.n);
  return `${fmtNote(c.n)}  <span class="x">${esc((c.inst || v.inst).slice(0, 2).padEnd(2))}${c.atn !== v.atn ? c.atn.toString(16).toUpperCase() : '·'}</span>`;
}
const selRect = () => (T.anchor ? { r0: Math.min(T.anchor.row, T.cur.row), r1: Math.max(T.anchor.row, T.cur.row), c0: Math.min(T.anchor.col, T.cur.col), c1: Math.max(T.anchor.col, T.cur.col) } : null);
function renderGrid() {
  const s = sc(); const g = $('grid'); const steps = s.sections[T.sec].steps;
  T.cur.row = Math.min(T.cur.row, steps - 1);
  const cols = COLS.map((k) => { const v = voiceOf(s, k); return { k, v, cells: laneCells(s, v, T.sec) }; });
  T.cells = cols.map((c) => c.cells);
  const two = voiceOf(s, 'tone2'); const chords = two && isTiny(s, two) && s.opts.tiny[two.name] && s.opts.tiny[two.name].chords;
  const solo = T.mute.filter(Boolean).length === 3 ? T.mute.indexOf(false) : -1;
  let h = '<thead><tr><th class="rn">step</th>' + cols.map((c, i) => {
    const eng = !c.v ? 'not used' : c.v.kind === 'noise' ? 'OS7 noise' : c.v.kind === 'pitch' ? 'OS7 · noise-bass pitch' : `${isTiny(s, c.v) ? 'Tiny Sound' : 'OS7'}${i === 1 && chords ? ' · chords' : ''}`;
    return `<th class="k${i}"><div class="ch"><span class="meter"><i id="m${i}"></i></span><span><span class="nm">${colTitle(c.k, c.v)}</span><span class="eng">${esc(eng)}</span></span><span class="ms"><button data-mute="${i}" aria-pressed="${T.mute[i] && solo < 0}" title="Mute" aria-label="Mute ${colTitle(c.k, c.v)}">M</button><button class="solo" data-solo="${i}" aria-pressed="${solo === i}" title="Solo" aria-label="Solo ${colTitle(c.k, c.v)}">S</button></span></div></th>`;
  }).join('') + '</tr></thead><tbody>';
  const beat = Math.max(1, Math.round(s.bar / 4)); const sel = selRect();
  for (let r = 0; r < steps; r++) {
    h += `<tr class="${r % s.bar === 0 ? 'rbar' : r % beat === 0 ? 'rbeat' : ''}" data-r="${r}"><td class="rn">${r % s.bar === 0 ? `${r / s.bar + 1}.` : ''}${String(r).padStart(3, '0')}</td>`;
    cols.forEach((c, i) => {
      const cell = c.cells[r]; let k = '';
      if (cell && (cell.t === 'note' || cell.t === 'drum')) k = 'n' + i; else if (cell && cell.t === 'off') k = cell.hit ? 'hit' : 'off';
      if (sel && r >= sel.r0 && r <= sel.r1 && i >= sel.c0 && i <= sel.c1) k += ' sel';
      if (T.cur.row === r && T.cur.col === i) k += ' cur';
      h += `<td class="${k}" data-c="${i}">${c.v ? cellHTML(cell, c.v) : ''}</td>`;
    });
    h += '</tr>';
  }
  g.innerHTML = h + '</tbody>';
  g.querySelectorAll('[data-mute]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const i = +b.dataset.mute; if (solo >= 0) T.mute = [false, false, false, false]; T.mute[i] = !T.mute[i]; muteChanged(); }));
  g.querySelectorAll('[data-solo]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const i = +b.dataset.solo; T.mute = solo === i ? [false, false, false, false] : [0, 1, 2, 3].map((k) => k !== i); muteChanged(); }));
  renderCellbar(); keepVisible();
}
function muteChanged() { renderGrid(); if (isPlaying() && lastPlay) playSong({ ...lastPlay, fromStep: lastPlay.pattern ? 0 : Math.floor(lastFrame / sc().step) }); }
function keepVisible() {
  const td = $('grid').querySelector('td.cur'); if (!td) return; const w = $('gridwrap');
  const top = td.offsetTop, h = td.offsetHeight;
  if (top < w.scrollTop + 52) w.scrollTop = Math.max(0, top - 52 - h * 2); else if (top + h > w.scrollTop + w.clientHeight - 4) w.scrollTop = top + h * 3 - w.clientHeight;
}
$('grid').addEventListener('mousedown', (e) => {
  const td = e.target.closest('td[data-c]'); if (!td) return;
  const pos = { row: +td.parentNode.dataset.r, col: +td.dataset.c };
  T.anchor = e.shiftKey ? (T.anchor || { ...T.cur }) : null; T.cur = pos; renderGrid(); $('gridwrap').focus(); e.preventDefault();
});

// ---------------------------------------------------------------- editing
function writeLane(s, v, name, cells) {
  s.sections[name].lanes[v.name] = cellsToTokens(s, v, cells).map((t) => [t, 'tracker']);
  if (v.kind === 'tone1') {
    const base = secStart(s, name);
    const others = (s.opts.hits[v.name] || []).filter((h) => h < base || h >= base + cells.length);
    const mine = []; cells.forEach((c, i) => { if (c && c.hit) mine.push(base + i); });
    if (others.length + mine.length || s.opts.hits[v.name]) s.opts.hits[v.name] = [...others, ...mine];
  }
}
function editCols(colIdx, fn) {
  const name = T.sec;
  return commit((s) => { for (const ci of colIdx) { const v = voiceOf(s, COLS[ci]); if (!v) continue; const cells = laneCells(s, v, name); fn(cells, v, s, ci); writeLane(s, v, name, cells); } });
}
const range = () => { const r = selRect() || { r0: T.cur.row, r1: T.cur.row, c0: T.cur.col, c1: T.cur.col }; const cols = []; for (let c = r.c0; c <= r.c1; c++) cols.push(c); return { ...r, cols }; };
function advance() { T.cur.row = Math.min(sc().sections[T.sec].steps - 1, T.cur.row + T.skip); }
function copySel() {
  const s = sc(); const r = range();
  T.clip = { rows: r.r1 - r.r0 + 1, cols: r.cols.map((ci) => { const v = voiceOf(s, COLS[ci]); return { drum: COLS[ci] === 'noise', cells: T.cells[ci].slice(r.r0, r.r1 + 1).map((c) => (c ? { ...c, instOv: v && c.inst !== v.inst, atnOv: v && c.atn !== v.atn } : null)) }; }) };
  status(`Copied ${T.clip.rows} row${T.clip.rows > 1 ? 's' : ''} × ${T.clip.cols.length} column${T.clip.cols.length > 1 ? 's' : ''}`);
}
function clearSel() { const r = range(); editCols(r.cols, (cells) => { for (let i = r.r0; i <= r.r1; i++) cells[i] = null; }); }
function pasteClip() {
  if (!T.clip) return; const c0 = T.cur.col, r0 = T.cur.row;
  const cols = T.clip.cols.map((_, k) => c0 + k).filter((c) => c < 4);
  editCols(cols, (cells, v, s, ci) => {
    const src = T.clip.cols[ci - c0]; if (src.drum !== (v.kind === 'noise')) return;
    src.cells.forEach((c, i) => {
      const r = r0 + i; if (r >= cells.length) return;
      if (!c) { cells[r] = null; return; }
      if (c.t === 'drum') { cells[r] = c.c in s.drums ? { t: 'drum', c: c.c } : null; return; }
      if (c.t === 'off') { cells[r] = { t: 'off' }; return; }
      cells[r] = { t: 'note', n: c.n, inst: c.instOv && c.inst in s.inst ? c.inst : v.inst, atn: c.atnOv ? c.atn : v.atn };
    });
  });
}
function transpose(d) {
  const r = range();
  editCols(r.cols.filter((c) => COLS[c] !== 'noise'), (cells) => { for (let i = r.r0; i <= r.r1; i++) { const c = cells[i]; if (c && c.t === 'note') c.n = noteName(midi(c.n) + d); } });
}
const PIANO = { z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, ',': 12, q: 12, 2: 13, w: 14, 3: 15, e: 16, r: 17, 5: 18, t: 19, 6: 20, y: 21, 7: 22, u: 23, i: 24 };
$('gridwrap').addEventListener('keydown', (e) => {
  const s = sc(); if (!hasPattern(s)) return;
  const steps = s.sections[T.sec].steps; const kind = COLS[T.cur.col]; const v = voiceOf(s, kind);
  const mod = e.ctrlKey || e.metaKey; const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod) {
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) redoLast(); else undoLast(); }
    else if (key === 'y') { e.preventDefault(); redoLast(); }
    else if (key === 'c') { e.preventDefault(); copySel(); }
    else if (key === 'x') { e.preventDefault(); copySel(); clearSel(); }
    else if (key === 'v') { e.preventDefault(); pasteClip(); }
    else if (key === 'a') { e.preventDefault(); T.anchor = { row: 0, col: T.cur.col }; T.cur.row = steps - 1; renderGrid(); }
    else if (key === 'ArrowUp' || key === 'ArrowDown') { e.preventDefault(); transpose((key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1)); }
    return;
  }
  if (e.altKey) return;
  const nav = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-s.bar, 0], PageDown: [s.bar, 0], Home: [-9999, 0], End: [9999, 0] }[key];
  if (nav) {
    e.preventDefault();
    if (e.shiftKey) T.anchor = T.anchor || { ...T.cur }; else T.anchor = null;
    T.cur = { row: Math.max(0, Math.min(steps - 1, T.cur.row + nav[0])), col: Math.max(0, Math.min(3, T.cur.col + nav[1])) }; renderGrid(); return;
  }
  if (key === 'Tab') { e.preventDefault(); T.anchor = null; T.cur.col = (T.cur.col + (e.shiftKey ? 3 : 1)) % 4; renderGrid(); return; }
  if (key === 'Enter') { e.preventDefault(); play({ fromStep: secStartStep(s, T.sec) + T.cur.row }); return; }
  if (key === 'Delete') { e.preventDefault(); clearSel(); if (!T.anchor) { advance(); renderGrid(); } return; }
  if (key === 'Backspace' || key === 'Insert') {
    e.preventDefault(); const r = T.cur.row;
    editCols([T.cur.col], (cells) => { if (key === 'Insert') { cells.splice(r, 0, null); cells.pop(); } else { cells.splice(r, 1); cells.push(null); } });
    return;
  }
  if (!v) return;
  if (kind === 'noise') {
    if (e.key.length === 1 && e.key in s.drums) { e.preventDefault(); const c = e.key; if (editCols([3], (cells) => { cells[T.cur.row] = { t: 'drum', c }; })) tryDrum(c); advance(); renderGrid(); }
    else if (key === ' ' || key === '.') { e.preventDefault(); clearSel(); advance(); renderGrid(); }
    return;
  }
  if (key === ' ') { e.preventDefault(); editCols([T.cur.col], (cells) => { cells[T.cur.row] = { t: 'off' }; }); advance(); renderGrid(); return; }
  if (key === '*' && kind === 'tone1') {
    e.preventDefault();
    if (!isTiny(s, v)) { status('The steel-drum hit belongs to Tiny Sound voices', 'err'); return; }
    editCols([0], (cells) => { const c = cells[T.cur.row]; if (c && c.hit) delete c.hit; else if (!c || c.t !== 'note') cells[T.cur.row] = { t: 'off', hit: true }; });
    return;
  }
  if (key === '[' || key === ']' || key === '\\') {
    e.preventDefault(); if (v.kind === 'pitch') return;
    editCols([T.cur.col], (cells, vv, x) => {
      const c = cells[T.cur.row]; if (!c || c.t !== 'note') return; const names = Object.keys(x.inst);
      if (key === '\\') { const vib = names.find((n) => x.inst[n][0] === 'vibrato'); c.inst = c.inst === vib ? vv.inst : (vib || c.inst); return; }
      c.inst = names[(names.indexOf(c.inst || vv.inst) + (key === ']' ? 1 : names.length - 1)) % names.length];
    });
    return;
  }
  if (key === '-' || key === '=' || key === '+') { e.preventDefault(); setOctave(T.octave + (key === '-' ? -1 : 1)); return; }
  const k = PIANO[key];
  if (k !== undefined) {
    e.preventDefault();
    const m = 12 * (T.octave + 1) + k - (v.kind === 'pitch' ? 36 : v.kind === 'tone3' ? 24 : v.kind === 'tone2' ? 12 : 0);
    const name = noteName(m); const old = T.cells[T.cur.col][T.cur.row];
    const inst = old && old.t === 'note' ? old.inst : v.inst;
    if (editCols([T.cur.col], (cells, vv) => { cells[T.cur.row] = { t: 'note', n: name, inst, atn: old && old.t === 'note' ? old.atn : vv.atn }; })) previewNote(v, name, inst);
    advance(); renderGrid();
  }
});

// ---------------------------------------------------------------- transport, meters, scope
function play(o = {}) { lastPlay = { pattern: !!o.pattern }; playSong(o); }
$('play').onclick = () => play(); $('playPat').onclick = () => play({ pattern: true });
$('playHere').onclick = () => { const s = sc(); play({ fromStep: hasPattern(s) ? secStartStep(s, T.sec) + T.cur.row : 0 }); };
$('stop').onclick = stop;
const toggle = (id, key) => { $(id).onclick = () => { T[key] = !T[key]; $(id).setAttribute('aria-pressed', T[key]); }; };
toggle('tLoop', 'loop'); toggle('tFollow', 'follow');
document.addEventListener('keydown', (e) => {
  if ($('dlg').open) return;
  if (e.key === 'F5') { e.preventDefault(); play(); } else if (e.key === 'F6') { e.preventDefault(); play({ pattern: true }); }
  else if (e.key === 'F8' || (e.key === 'Escape' && isPlaying())) { e.preventDefault(); stop(); }
});
function drawScope() {
  const cv = $('scope'), c = cv.getContext('2d'), a = getAnalyser(); const W = cv.width, H = cv.height;
  c.clearRect(0, 0, W, H); c.strokeStyle = '#67e39b'; c.lineWidth = 1.2; c.beginPath();
  if (a && isPlaying()) { const d = new Uint8Array(a.fftSize); a.getByteTimeDomainData(d); let st = 0; for (let i = 1; i < d.length / 2; i++) if (d[i - 1] < 128 && d[i] >= 128) { st = i; break; } for (let x = 0; x < W; x++) { const y = H / 2 - (d[st + x * 2] - 128) / 128 * (H / 2 - 2) * 1.6; if (x) c.lineTo(x, y); else c.moveTo(x, y); } }
  else { c.moveTo(0, H / 2); c.lineTo(W, H / 2); }
  c.stroke();
}
function meters(st) {
  const s = sc(); const three = s.voices.some((v) => v.kind === 'tone3'); let a = [15, 15, 15, 15];
  if (st) { a[0] = st[3]; a[1] = st[4]; if (three) { a[2] = st[5]; a[3] = st[6]; } else if ((st[7] & 3) === 3 && !(st[7] & 4)) a[2] = st[6]; else a[3] = st[6]; }
  a.forEach((v, i) => { const el = $('m' + i); if (el) el.style.height = `${(15 - (T.mute[i] ? 15 : v)) / 15 * 100}%`; });
}
const fmtTime = (f) => { const t = f / FPS; return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`; };
T.onFrame = (f, st, isSong) => { lastFrame = f; meters(st); drawScope(); if (isSong) $('rTime').textContent = fmtTime(f); };
T.onRow = (name, row) => {
  const s = sc();
  if (name === null) { $('rPos').textContent = 'raw'; return; }
  $('rPos').textContent = `${name} ${Math.floor(row / s.bar) + 1}.${String(row % s.bar).padStart(2, '0')}`;
  if (name !== T.sec) { if (!T.follow) { mark(-1); return; } T.sec = name; T.anchor = null; renderToolbar(); renderGrid(); }
  mark(row);
};
T.onStop = () => { mark(-1); meters(null); drawScope(); };
let marked = null;
function mark(row) {
  if (marked) marked.classList.remove('playing'); marked = null; if (row < 0) return;
  const tr = $('grid').querySelector(`tr[data-r="${row}"]`); if (!tr) return; tr.classList.add('playing'); marked = tr;
  if (T.follow) { const w = $('gridwrap'); if (tr.offsetTop < w.scrollTop + 60 || tr.offsetTop > w.scrollTop + w.clientHeight - 40) w.scrollTop = Math.max(0, tr.offsetTop - w.clientHeight / 3); }
}
function renderReadout() {
  const s = sc();
  if (hasPattern(s)) { const beat = Math.max(1, Math.round(s.bar / 4)); $('rBpm').textContent = (3600 / (s.step * beat)).toFixed(0); if (!isPlaying()) { $('rPos').textContent = `${T.sec} 1.00`; $('rTime').textContent = fmtTime(songFrames(s)); } }
  else { $('rBpm').textContent = '-'; if (!isPlaying()) { $('rPos').textContent = '--'; $('rTime').textContent = '0:00.0'; } }
}

// ---------------------------------------------------------------- menu and start
$('mNew').onclick = openNew; $('mImport').onclick = () => openImport(); $('mExport').onclick = openExport; $('mHelp').onclick = openHelp;

// ---------------------------------------------------------------- Amy Studio link
// Send to Studio replaces one managed block in the project's Amy source and
// saves the tracker project beside it, so the music can be opened again later.
const studio = createToolBridgeClient({ tool: 'OS7 Music Tracker' });
$('mLibrary').onclick = openLibrary;
const studioTarget = new URLSearchParams(location.search);
$('backToStudio').addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  // Use the link as a fallback when the browser won't close this view.
  if (studioTarget.has('studioHost') && studioTarget.has('studioProject')) window.close();
});
$('mToStudio').onclick = async () => {
  try {
    const description = describeProject(T.songs);
    const result = await studio.apply({
      blocks: [{ id: TRACKER_BLOCK_ID, text: studioBlockText(description) }],
      files: [{ path: TRACKER_FILE, base64: toolBridgeText.toBase64(projectJSON()), kind: 'asset' }]
    });
    status(`Sent ${description.songs.length} songs and ${description.effects.length} effects to ${result.projectName || 'Studio'}. Start with: set sound table ${description.table} areas ${description.areas}`);
  } catch (e) { status(e.message, 'err'); }
};
async function loadFromStudio(quiet = false) {
  try {
    const file = await studio.readFile(TRACKER_FILE);
    const songs = parseTrackerProject(toolBridgeText.fromBase64(file.base64));
    load(songs.map((s) => ({ file: s.file, text: s.text }))); save(); T.refresh();
    status('Loaded the music of the project open in Studio');
  } catch (e) { if (!quiet) status(/No project file/.test(e.message) ? 'The project open in Studio has no tracker music yet. Use Send to Studio first.' : e.message, 'err'); }
}
$('mFromStudio').onclick = () => loadFromStudio();
T.skip = 1;
T.refresh = () => {
  rebuildProject(); renderProject();
  const pat = hasPattern(sc());
  $('gridwrap').hidden = !pat; $('cellbar').hidden = !pat; $('workspace').hidden = pat;
  renderToolbar();
  if (pat) renderGrid(); else renderWorkspace($('workspace'));
  renderInspector(); renderReadout();
};
$('hint').textContent = 'Enter: play from cursor · Shift+arrows: select · Ctrl+C / V · Ctrl+Up / Down: transpose · Help lists every key';
load(); T.refresh(); drawScope();
// Opened from Studio's Assets panel: start with the project's own music.
if (new URLSearchParams(location.search).get('from') === 'studio') loadFromStudio(true);
