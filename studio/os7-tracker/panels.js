// panels.js - inspector tabs (song, instruments, drums, effects, data, text),
// the effects/raw workspace, and the New / Import / Export / Help dialogs.
import { parse, buildProject, toAmy, INST_DEFAULTS, songFrames, disasm, disasmTiny, parseBytes, isTiny, FPS , asmToScore, isTable, tinyProblems} from './music-core.js';
import { render, wavBytes, envValues, timeline } from './music-play.js';
import { libraryEntryScore, parseLibraryBank } from './bank-library.js';
import { T, $, esc, sc, song, commit, setText, status, addSong, freePrefix, load, save, resetStore, projectJSON, hasPattern } from './state.js';
import { voiceOf } from './grid.js';
import { tryInst, tryDrum, playEntry, instTimeline, songStates, applyMutes, entryStates, playSong, playStates, stop } from './audio.js';

const hex = (b) => b.toString(16).toUpperCase().padStart(2, '0');
const on = (root, sel, ev, fn) => root.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, () => fn(el)));
const field = (label, html, title = '') => `<label class="f"${title ? ` title="${esc(title)}"` : ''}><span>${label}</span>${html}</label>`;
const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const CTRL = ['periodic, high', 'periodic, mid', 'periodic, low', 'periodic, follows tone 3 (bass)', 'white, high', 'white, mid', 'white, low', 'white, follows tone 3'];
const CHN = ['noise', 'tone1', 'tone2', 'tone3'];
const TIP = {
  avals: 'number of volume levels in the envelope', astep: 'attenuation added at each level (1 = one step quieter)', per: 'frames between levels', first: 'frames before the first change',
  longper: 'slower fade used for long notes (0 = off)', longfrom: 'notes at least this many frames use longper', depth: 'pitch depth', vals: 'number of pitch steps', head: 'frames held before the vibrato starts',
  fade: 'fade out over the last N frames', cap: 'quietest level reached', div: 'pitch change per step = period / div', tatn: 'extra attenuation of the tail', bper: 'body envelope: frames between levels', bfirst: 'body envelope: frames before the first change',
};

export function figure(tl, label = '') {
  const bars = tl.map((x) => `<i style="height:${Math.max(0, (15 - x[1]) / 15 * 100)}%"></i>`).join('');
  const pts = tl.map((x, i) => [i, x[1] < 15 && x[0] ? Math.log2(x[0]) : null]).filter((x) => x[1] !== null);
  let svg = '';
  if (pts.length > 1) {
    const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
    if (hi - lo > 0.002) svg = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.map(([i, v]) => `${(i / (tl.length - 1) * 100).toFixed(1)},${(10 + (v - lo) / (hi - lo) * 80).toFixed(1)}`).join(' ')}"/></svg>`;
  }
  return `<div class="fig"><div class="bars">${bars}</div>${svg}<span class="lg">${esc(label)}</span></div>`;
}
const local = (s) => { try { return buildProject([s]); } catch (e) { return null; } };

// ---------------------------------------------------------------- inspector
const TABS = [['song', 'Song'], ['inst', 'Instr.'], ['drums', 'Drums'], ['fx', 'Effects'], ['data', 'Data'], ['text', 'Score']];
export function renderInspector() {
  const s = sc(); const pat = hasPattern(s);
  const tabs = TABS.filter(([k]) => pat || ['song', 'data', 'text'].includes(k));
  if (!tabs.some(([k]) => k === T.tab)) T.tab = 'song';
  $('tabs').innerHTML = tabs.map(([k, n]) => `<button role="tab" aria-selected="${k === T.tab}" data-tab="${k}">${n}</button>`).join('');
  on($('tabs'), '[data-tab]', 'click', (b) => { T.tab = b.dataset.tab; renderInspector(); });
  const el = $('panel');
  ({ song: tabSong, inst: tabInst, drums: tabDrums, fx: (e) => { e.innerHTML = fxEditorHTML(s); bindFx(e); }, data: tabData, text: tabText })[T.tab](el, s);
}

function setEngine(x, name, tiny) {
  const all = x.voices.filter((v) => v.kind === 'tone1' || v.kind === 'tone2').map((v) => v.name);
  let cur = x.opts.engine === 'tiny' ? (x.opts.tinyVoices || all) : [];
  cur = cur.filter((n) => n !== name); if (tiny) cur.push(name);
  if (!cur.length) { x.opts.engine = 'os7'; x.opts.tinyVoices = null; } else { x.opts.engine = 'tiny'; x.opts.tinyVoices = cur.length === all.length ? null : all.filter((n) => cur.includes(n)); }
}

function tabSong(el, s) {
  const o = s.opts; const pat = hasPattern(s);
  let h = `<h3>Song</h3>${field('Title', `<input id="sTitle" value="${esc(s.title)}">`)}${field('Prefix', `<input id="sPrefix" value="${esc(s.prefix)}" maxlength="8">`, 'Names in the Amy source start with this: SndTiLead, TiLead...')}`;
  if (pat) {
    const lead = voiceOf(s, 'tone1'), two = voiceOf(s, 'tone2');
    const tl = (lead && o.tiny[lead.name]) || {}, tt = (two && o.tiny[two.name]) || {};
    const hm = tt.chords ? 'chords' : tt.arp ? 'arp' : 'written';
    const fr = songFrames(s);
    h += field('Frames / step', `<input id="sStep" type="number" min="1" max="30" value="${s.step}">`, '60 frames a second; 6 frames a step with 4 steps a beat is 150 BPM')
      + field('Steps / bar', `<input id="sBar" type="number" min="1" max="64" value="${s.bar}">`)
      + field('Loops', `<select id="sLoop"><option value="1"${s.loop ? ' selected' : ''}>yes, repeats</option><option value="0"${s.loop ? '' : ' selected'}>no, plays once</option></select>`)
      + field('Loudest start', `<input id="sFloor" type="number" min="0" max="15" value="${s.floor}">`, 'Music notes may not start louder than this attenuation (0 = loudest). Keeps effects on top.')
      + `<p class="note">${fr} frames · ${(fr / FPS).toFixed(2)} s · layout ${esc(s.layout)}</p>`
      + `<h3>Voices</h3>`
      + s.voices.map((v) => {
        const tone = v.kind === 'tone1' || v.kind === 'tone2';
        return `<div class="card"><div class="hd"><span>${esc(v.name)} <span class="k">${v.kind === 'pitch' ? 'tone 3, muted (bass pitch)' : v.kind}</span></span>${tone ? `<select data-eng="${esc(v.name)}" aria-label="${esc(v.name)} engine"><option value="tiny"${isTiny(s, v) ? ' selected' : ''}>Tiny Sound</option><option value="os7"${isTiny(s, v) ? '' : ' selected'}>OS7</option></select>` : `<span class="k">OS7</span>`}</div>
          ${v.kind !== 'pitch' && v.kind !== 'noise' ? `<div class="params"><label title="attenuation at the start of each note: 0 loudest, 15 silent">start atn<input type="number" min="0" max="15" value="${v.atn}" data-vatn="${esc(v.name)}"></label><label>instrument<select data-vinst="${esc(v.name)}">${Object.keys(s.inst).map((k) => `<option${k === v.inst ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select></label></div>` : ''}</div>`;
      }).join('')
      + `<h3>Harmony helpers</h3>` + field('Key', `<select id="sKey"><option value="">none</option>${KEYS.map((k) => ['major', 'minor'].map((m) => `<option value="${k} ${m}"${o.key && o.key.tonic === k && o.key.mode === m ? ' selected' : ''}>${k} ${m}</option>`).join('')).join('')}</select>`, 'Needed for arpeggios and chords');
    if (lead && isTiny(s, lead)) h += `<h3>Tiny Sound · ${esc(lead.name)}</h3>`
      + field('Vibrato from', `<input id="tVib" type="number" min="0" max="64" value="${tl.vib || 0}">`, 'Notes at least this many steps long get vibrato. 0 = only notes with a vibrato instrument.')
      + field('Steel drum', `<select id="tDrum"><option value="0"${!tl.drum ? ' selected' : ''}>only where placed (*)</option><option value="1"${tl.drum === 1 ? ' selected' : ''}>every last-beat rest</option><option value="3"${tl.drum === 3 ? ' selected' : ''}>every last-beat rest, quieter</option></select>`);
    if (two && isTiny(s, two)) h += `<h3>Tiny Sound · ${esc(two.name)}</h3>`
      + field('Plays', `<select id="tHm"><option value="written"${hm === 'written' ? ' selected' : ''}>the notes as written</option><option value="arp"${hm === 'arp' ? ' selected' : ''}>arpeggio on long notes</option><option value="chords"${hm === 'chords' ? ' selected' : ''}>chords built on the bass</option></select>`)
      + field(hm === 'chords' ? 'Chord every' : 'Arpeggio from', `<input id="tN" type="number" min="1" max="32" value="${tt.chords || tt.arp || 4}" ${hm === 'written' ? 'disabled' : ''}>`, 'in steps');
    {
      const size = (mode) => { try { const c = parse(song().text, 'x'); c.opts.chain = mode; const q = buildProject([c]); return q.entries.filter((e) => e.role === 'music').reduce((a, e) => a + e.bytes, 0) + (q.seqs[0] ? q.seqs[0].steps.reduce((a, st) => a + 2 + st.entries.length, 2) : 0); } catch (e) { return null; } };
      const modes = [[false, 'one stream per voice'], [true, 'chained: cut at sections'], [4, 'chained: cut every 4 bars'], [2, 'chained: cut every 2 bars'], [1, 'chained: cut every bar']];
      h += `<h3>Storage in ROM</h3>` + field('Stored as', `<select id="sChain">${modes.map(([v, n]) => { const b = size(v); return `<option value="${v}"${(o.chain || false) === v ? ' selected' : ''}>${n}${b === null ? '' : ` · ${b} bytes`}</option>`; }).join('')}</select>`, 'Chained: the song is cut in pieces, pieces that are identical are stored once, and a play-song list starts them in order (as in Commando). The game starts it with "play song".')
        + (o.chain ? `<p class="note">Start it with <code>play song ${esc(s.prefix)}Song</code>. Each piece after the first loses its very first frame (1/60 s): the list starts sounds from the interrupt.</p>` : '');
    }
    if (o.engine === 'tiny') h += `<label class="note"><input type="checkbox" id="tFix"${T.tinyFix ? ' checked' : ''}> preview with the corrected Tiny Sound driver (Help explains)</label>`;
    h += `<h3>Drum stream</h3>` + field('Repeat sections', `<input id="tLoop" value="${esc((o.noiseloop || []).join(' '))}" placeholder="all (no repeat)">`, 'Build the drums from these sections only and repeat them (OS7 repeat byte). Saves ROM when the drum part repeats exactly.');
    if (o.engine === 'tiny' && !s.loop) h += `<p class="note" style="color:var(--err)">Tiny Sound voices loop for ever: stop this song from the game, or use OS7 voices for a tune that plays once.</p>`;
  } else {
    if (isTable(s)) h += `<p class="note">Sound table: ${s.raws.length} sounds, ${s.seqs.length} play-song list${s.seqs.length === 1 ? '' : 's'}. Edit the lists in the middle panel; the bytes of a sound are in the Score tab.</p><label class="note"><input type="checkbox" id="tFix"${T.tinyFix ? ' checked' : ''}> preview with the corrected Tiny Sound driver (Help explains)</label>`;
    else h += `<p class="note">${s.effects.length} effect${s.effects.length === 1 ? '' : 's'}, ${s.raws.length} raw stream${s.raws.length === 1 ? '' : 's'}. Edit them in the middle panel.</p>`;
  }
  el.innerHTML = h;
  const num = (id) => +$(id).value;
  const bind = (id, fn) => { if ($(id)) $(id).onchange = () => commit(fn); };
  bind('sTitle', (x) => { x.title = $('sTitle').value; });
  bind('sPrefix', (x) => { x.prefix = $('sPrefix').value.replace(/\W/g, '') || 'Mus'; });
  bind('sStep', (x) => { x.step = num('sStep'); }); bind('sBar', (x) => { x.bar = num('sBar'); });
  bind('sLoop', (x) => { x.loop = $('sLoop').value === '1'; }); bind('sFloor', (x) => { x.floor = num('sFloor'); });
  bind('sKey', (x) => { const v = $('sKey').value; x.opts.key = v ? { tonic: v.split(' ')[0], mode: v.split(' ')[1] } : null; });
  on(el, '[data-eng]', 'change', (i) => commit((x) => setEngine(x, i.dataset.eng, i.value === 'tiny')));
  on(el, '[data-vatn]', 'change', (i) => commit((x) => { x.voices.find((v) => v.name === i.dataset.vatn).atn = +i.value; }));
  on(el, '[data-vinst]', 'change', (i) => commit((x) => { x.voices.find((v) => v.name === i.dataset.vinst).inst = i.value; }));
  const L = voiceOf(s, 'tone1'), W = voiceOf(s, 'tone2');
  const opt = (x, v) => (x.opts.tiny[v.name] = x.opts.tiny[v.name] || {});
  bind('tVib', (x) => { opt(x, L).vib = num('tVib') || 0; }); bind('tDrum', (x) => { opt(x, L).drum = num('tDrum') || 0; });
  bind('tHm', (x) => { const d = opt(x, W); const n = num('tN') || 4; delete d.chords; delete d.arp; if ($('tHm').value !== 'written') d[$('tHm').value] = n; });
  bind('tN', (x) => { const d = opt(x, W); if (d.chords) d.chords = num('tN'); else if (d.arp) d.arp = num('tN'); });
  bind('sChain', (x) => { const v = $('sChain').value; x.opts.chain = v === 'false' ? false : v === 'true' ? true : +v; });
  if ($('tFix')) $('tFix').onchange = () => { T.tinyFix = $('tFix').checked; };
  bind('tLoop', (x) => { const v = $('tLoop').value.trim(); x.opts.noiseloop = v ? v.split(/\s+/) : null; });
}

function usedInst(s) {
  const used = new Set(s.voices.filter((v) => v.kind !== 'pitch' && v.kind !== 'noise').map((v) => v.inst));
  for (const x of Object.values(s.sections)) for (const toks of Object.values(x.lanes)) for (const [t] of toks) { const m = /^[A-G][#b]?-?\d(?::\d+)?([A-Za-z_]\w*)/.exec(t); if (m) used.add(m[1]); }
  for (const fx of s.effects) for (const [tok] of fx.cmds) if (tok[0] === 'note') for (const t of tok.slice(1)) { const m = /^[A-G][#b]?-?\d(?::\d+)?([A-Za-z_]\w*)/.exec(t); if (m) used.add(m[1]); }
  return used;
}
function tabInst(el, s) {
  const used = usedInst(s);
  const list = Object.entries(s.inst).filter(([k, [kind, p]]) => used.has(k) || k !== kind || JSON.stringify(p) !== JSON.stringify(INST_DEFAULTS[kind]));
  el.innerHTML = `<p class="note">An instrument shapes one note: volume envelope (bars) and pitch movement (line). OS7 voices use every kind; Tiny Sound voices use the pluck envelope and the vibrato flag.</p>`
    + list.map(([name, [kind, p]]) => {
      let fig = ''; try { fig = figure(instTimeline(s, name, 'A4', 60), '60 frames'); } catch (e) { fig = `<p class="note">${esc(e.message)}</p>`; }
      return `<div class="card"><div class="hd"><span>${esc(name)} <span class="k">${kind}${used.has(name) ? '' : ' · unused'}</span></span><span class="b"><button class="sm" data-try="${esc(name)}">Hear</button>${used.has(name) ? '' : `<button class="sm danger" data-del="${esc(name)}">Delete</button>`}</span></div>
        <div class="params">${Object.entries(p).map(([k, v]) => `<label title="${esc(TIP[k] || k)}">${k}<input type="number" value="${v}" data-ip="${esc(name)}" data-k="${k}"></label>`).join('') || '<span>steady volume, no envelope</span>'}</div>${fig}</div>`;
    }).join('')
    + `<div class="row"><select id="newKind" aria-label="Kind of instrument">${Object.keys(INST_DEFAULTS).map((k) => `<option>${k}</option>`).join('')}</select><input id="newName" placeholder="name" maxlength="6" style="width:80px" aria-label="Instrument name"><button id="addInst">Add instrument</button></div>
    <p class="note">plain: steady. pluck: fading. slide: glides up into the note. fall: holds, then drops in pitch. vibrato: wobble after a held head (OS7 sweeps). ping: one falling blip.</p>`;
  on(el, '[data-ip]', 'change', (i) => commit((x) => { x.inst[i.dataset.ip][1][i.dataset.k] = +i.value; }));
  on(el, '[data-try]', 'click', (b) => tryInst(b.dataset.try));
  on(el, '[data-del]', 'click', (b) => commit((x) => { delete x.inst[b.dataset.del]; }));
  $('addInst').onclick = () => {
    const kind = $('newKind').value; let n = $('newName').value.replace(/\W/g, '');
    if (!n || /^\d/.test(n)) { status('Give the instrument a name that starts with a letter', 'err'); return; }
    if (n in s.inst) { status(`Instrument ${n} exists already`, 'err'); return; }
    commit((x) => { x.inst[n] = [kind, { ...INST_DEFAULTS[kind], ...(kind === 'pluck' ? { avals: 8 } : {}) }]; });
  };
}

function tabDrums(el, s) {
  const used = new Set(); for (const x of Object.values(s.sections)) for (const toks of Object.values(x.lanes)) for (const [t] of toks) if (!/[:=|]/.test(t)) for (const c of t) used.add(c);
  el.innerHTML = `<p class="note">A drum is one hit on the noise channel. Control 3 is the plucked bass: periodic noise at the pitch of the Bass column.</p>`
    + Object.entries(s.drums).map(([c, d]) => `<div class="card"><div class="hd"><span>${esc(c)} <span class="k">${esc(CTRL[d.ctrl & 7])}</span></span><span class="b"><button class="sm" data-dtry="${esc(c)}">Hear</button>${used.has(c) ? '' : `<button class="sm danger" data-ddel="${esc(c)}">Delete</button>`}</span></div>
      <div class="params"><label>noise<select data-d="${esc(c)}" data-k="ctrl">${CTRL.map((n, i) => `<option value="${i}"${i === d.ctrl ? ' selected' : ''}>${i} ${n}</option>`).join('')}</select></label>
      <label title="attenuation at the hit: 0 loudest">atn<input type="number" min="0" max="15" value="${d.atn}" data-d="${esc(c)}" data-k="atn"></label>
      <label title="envelope: levels, step, frames between, frames before first (empty = steady)">env<input class="w" value="${(d.env || []).join(',')}" data-d="${esc(c)}" data-k="env"></label>
      <label title="longest hit in frames (0 = until the next hit)">max<input type="number" min="0" max="255" value="${d.max}" data-d="${esc(c)}" data-k="max"></label></div>
      ${d.env && d.env.length === 4 ? figure(envValues(d.atn, ((d.env[1] & 15) << 4) | d.env[0], (d.env[2] << 4) | d.env[3], 40).map((a) => [null, a]), '40 frames') : ''}</div>`).join('')
    + `<div class="row"><input id="newDrum" maxlength="1" placeholder="letter" style="width:70px" aria-label="Drum letter"><button id="addDrum">Add drum</button></div>`;
  on(el, '[data-d]', 'change', (i) => commit((x) => { const d = x.drums[i.dataset.d]; if (i.dataset.k === 'env') d.env = i.value.trim() ? i.value.split(',').map(Number) : null; else d[i.dataset.k] = +i.value; }));
  on(el, '[data-dtry]', 'click', (b) => tryDrum(b.dataset.dtry));
  on(el, '[data-ddel]', 'click', (b) => commit((x) => { delete x.drums[b.dataset.ddel]; }));
  $('addDrum').onclick = () => { const c = $('newDrum').value; if (!c || '.|r'.includes(c) || /\s/.test(c) || c in s.drums) { status('Use one unused character (not . | r)', 'err'); return; } commit((x) => { x.drums[c] = { ctrl: 5, atn: 2, env: [5, 2, 1, 1], max: 4 }; }); };
}

// ---------------------------------------------------------------- effects editor
const FXS = {
  tone: { pos: 'pitch', kv: ['atn', 'f', 'env'], def: ['tone', 'A4', 'atn=1', 'f=8'], tip: 'a steady or enveloped tone; pitch = note name or period 1..1023' },
  sweep: { pos: 'pitch', kv: ['atn', 'vals', 'step', 'per', 'first', 'env'], def: ['sweep', '200', 'atn=1', 'vals=8', 'step=12', 'per=1', 'first=1'], tip: 'pitch glide: vals values, period changes by step each time' },
  noise: { pos: 'ctrl', kv: ['atn', 'f', 'env'], def: ['noise', '5', 'atn=1', 'f=8', 'env=6,2,1,1'], tip: 'noise burst; ctrl 0-2 periodic, 4-6 white, 3/7 follow tone 3' },
  note: { free: true, def: ['note', 'C5:2', 'E5:2', 'G5:4'], tip: 'notes with lengths in steps, like a pattern: C5:2p!1 (instrument p, atn 1)' },
  step: { pos: 'frames', kv: [], def: ['step', '3'], tip: 'frames per step for the note commands that follow' },
  rest: { pos: 'frames', kv: [], def: ['rest', '4'], tip: 'silence, in frames' },
};
const KVTIP = { atn: 'attenuation 0 (loud) to 15', f: 'frames', env: 'envelope: levels,step,frames between,frames before first', vals: 'number of values', step: 'period change per value (negative = rising pitch)', per: 'frames between values', first: 'frames before the first change' };
function cmdHTML(tok, fi, ci, ch) {
  const c = tok[0], S = FXS[c] || FXS.note; const a = tok.slice(1);
  const pos = a.filter((x) => !x.includes('=')); const o = Object.fromEntries(a.filter((x) => x.includes('=')).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]));
  const types = Object.keys(FXS).filter((k) => (ch === 0 ? !['tone', 'sweep', 'note', 'step'].includes(k) : k !== 'noise'));
  const args = S.free ? `<input class="w" data-free value="${esc(a.join(' '))}" aria-label="notes">`
    : `<label>${S.pos}<input data-pos value="${esc(pos[0] ?? '')}"></label>` + S.kv.map((k) => `<label title="${esc(KVTIP[k])}">${k}<input data-kv="${k}" value="${esc(o[k] ?? '')}" ${k === 'env' ? 'style="width:84px"' : ''}></label>`).join('');
  return `<div class="cmd" data-ci="${ci}" title="${esc(S.tip)}"><select data-type aria-label="Command">${types.map((k) => `<option${k === c ? ' selected' : ''}>${k}</option>`).join('')}</select><div class="args">${args}</div><span class="b"><button class="sm" data-up title="Move up" aria-label="Move up">&#9650;</button> <button class="sm danger" data-rm title="Remove" aria-label="Remove command">&times;</button></span></div>`;
}
export function fxEditorHTML(s) {
  if (!s.effects.length) return `<p class="note">No sound effects in this entry.</p><div class="row"><button id="fxAdd">Add effect</button></div>`;
  T.fx = Math.min(T.fx, s.effects.length - 1);
  const fx = s.effects[T.fx]; const p = local(s); const e = p && p.entries.find((x) => x.fx === fx.name);
  return `<div class="fxlist">${s.effects.map((f, i) => `<button class="sm${i === T.fx ? ' on' : ''}" data-fx="${i}">${esc(f.name)}</button>`).join('')}<button class="sm" id="fxAdd">+ Add</button></div>
    <div class="card"><div class="hd"><span>${esc(fx.name)} <span class="k">${CHN[fx.ch]} · ${e ? e.bytes + ' bytes · ' + e.stream.t + ' frames' : ''}</span></span><span class="b"><button class="sm primary" id="fxPlay">Hear</button><button class="sm danger" id="fxDel">Delete</button></span></div>
    <div class="params"><label>name<input class="w" id="fxName" value="${esc(fx.name)}"></label><label>channel<select id="fxCh">${CHN.map((n, i) => `<option value="${i}"${i === fx.ch ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
    ${e ? figure(timeline(e.data, e.ch, e.stream.t + 2, false), `${e.stream.t} frames`) : ''}
    <div id="fxCmds">${fx.cmds.map(([tok], ci) => cmdHTML(tok, T.fx, ci, fx.ch)).join('')}</div>
    <div class="row"><button class="sm" id="fxAddCmd">+ Command</button><span class="note">Commands play one after another on the effect's channel.</span></div></div>
    <p class="note">Effects take the areas after the music, so they borrow a channel for a moment and hand it back. Keep them at attenuation 0 to 2 so they stand above the music.</p>`;
}
export function bindFx(root) {
  const s = sc(); const fi = T.fx;
  on(root, '[data-fx]', 'click', (b) => { T.fx = +b.dataset.fx; T.refresh(); });
  const add = root.querySelector('#fxAdd');
  if (add) add.onclick = () => { let n = 'Fx1'; for (let i = 1; i < 99; i++) { n = 'Fx' + i; if (!s.effects.some((f) => f.name === n)) break; } if (commit((x) => { x.effects.push({ name: n, ch: 1, kind: 'tone1', const: null, label: null, cmds: [[FXS.sweep.def, 'ui']], where: 'ui' }); })) { T.fx = sc().effects.length - 1; T.refresh(); } };
  if (!s.effects.length) return;
  const play = () => { const p = local(sc()); const e = p && p.entries.find((x) => x.fx === sc().effects[T.fx].name); if (e) playEntry(e); };
  root.querySelector('#fxPlay').onclick = play;
  root.querySelector('#fxDel').onclick = () => { commit((x) => { x.effects.splice(fi, 1); }); T.fx = 0; T.refresh(); };
  root.querySelector('#fxName').onchange = (ev) => commit((x) => { x.effects[fi].name = ev.target.value.replace(/\W/g, '') || x.effects[fi].name; x.effects[fi].const = null; x.effects[fi].label = null; });
  root.querySelector('#fxCh').onchange = (ev) => commit((x) => { const f = x.effects[fi]; const ch = +ev.target.value; const was = f.ch === 0; f.ch = ch; f.kind = CHN[ch]; if ((ch === 0) !== was) f.cmds = [[(ch === 0 ? FXS.noise : FXS.sweep).def, 'ui']]; });
  root.querySelector('#fxAddCmd').onclick = () => commit((x) => { const f = x.effects[fi]; f.cmds.push([(f.ch === 0 ? FXS.noise : FXS.tone).def, 'ui']); });
  root.querySelectorAll('.cmd').forEach((row) => {
    const ci = +row.dataset.ci;
    const rebuild = () => {
      const c = row.querySelector('[data-type]').value; const S = FXS[c];
      if (S.free) return [c, ...row.querySelector('[data-free]').value.trim().split(/\s+/).filter(Boolean)];
      const tok = [c, row.querySelector('[data-pos]').value.trim()];
      row.querySelectorAll('[data-kv]').forEach((i) => { if (i.value.trim()) tok.push(`${i.dataset.kv}=${i.value.trim()}`); });
      return tok;
    };
    row.querySelector('[data-type]').onchange = (ev) => commit((x) => { x.effects[fi].cmds[ci] = [FXS[ev.target.value].def, 'ui']; });
    row.querySelectorAll('[data-pos],[data-kv],[data-free]').forEach((i) => (i.onchange = () => { if (commit((x) => { x.effects[fi].cmds[ci] = [rebuild(), 'ui']; })) play(); }));
    row.querySelector('[data-rm]').onclick = () => commit((x) => { x.effects[fi].cmds.splice(ci, 1); });
    row.querySelector('[data-up]').onclick = () => { if (ci > 0) commit((x) => { const c = x.effects[fi].cmds; [c[ci - 1], c[ci]] = [c[ci], c[ci - 1]]; }); };
  });
}

// ---------------------------------------------------------------- data (bytes) and score text
function listing(e) {
  const rows = e.kind === 'tiny'
    ? [{ off: 0, bytes: [e.ch === 1 ? 0x44 : 0x84], text: `header: Tiny Sound on tone ${e.ch} (special effect, routine sndtiny_${e.ch})` }, { off: 3, bytes: [e.step], text: `speed: ${e.step} frames per step` }, ...disasmTiny(e.data).map((x) => ({ ...x, off: x.off + 4, text: `${String(x.step).padStart(3, '0')}  ${x.text}` }))]
    : disasm(e.data);
  const max = 600;
  return `<table class="list">${rows.slice(0, max).map((r) => `<tr class="${r.kind || ''}"><td class="o">${r.off}</td><td class="h">${r.bytes.slice(0, 8).map(hex).join(' ')}${r.bytes.length > 8 ? ' …' : ''}</td><td>${esc(r.text)}</td></tr>`).join('')}</table>${rows.length > max ? `<p class="note">${rows.length - max} more lines not shown.</p>` : ''}`;
}
function tabData(el, s) {
  const p = local(s); const es = p ? p.entries : [];
  if (!es.length) { el.innerHTML = '<p class="note">Nothing to show.</p>'; return; }
  T.dataSel = Math.min(T.dataSel || 0, es.length - 1); const e = es[T.dataSel];
  el.innerHTML = `<p class="note">The bytes this entry puts in ROM, decoded. This is what the console's sound routines read.</p>
    <div class="row"><select id="dSel" aria-label="Stream">${es.map((x, i) => `<option value="${i}"${i === T.dataSel ? ' selected' : ''}>${esc(x.label)} · ${x.kind === 'tiny' ? 'Tiny' : 'OS7'} · ${x.bytes} bytes</option>`).join('')}</select><button class="sm" id="dCopy">Copy bytes</button></div>
    <p class="note mono">area $${e.area.toString(16).toUpperCase()} · ${e.role} · ${['noise', 'tone 1', 'tone 2', 'tone 3'][e.ch]}</p>${listing(e)}`;
  $('dSel').onchange = () => { T.dataSel = +$('dSel').value; renderInspector(); };
  $('dCopy').onclick = () => copyText((e.kind === 'tiny' ? [e.step, ...e.data] : e.data).map((b) => '$' + hex(b)).join(','), 'Bytes copied');
}
function tabText(el) {
  el.innerHTML = `<p class="note">This entry as a score: the os7music format plus <code>#!</code> lines for Tiny Sound. Edit and apply; errors name the line.</p>
    <textarea id="score" spellcheck="false" style="min-height:52vh" aria-label="Score text"></textarea><div class="row"><button id="apply" class="primary">Apply</button><button id="copyScore">Copy</button></div>`;
  $('score').value = song().text;
  $('apply').onclick = () => { try { setText($('score').value); T.sec = null; T.refresh(); status('Score applied'); } catch (e) { status(e.message, 'err'); } };
  $('copyScore').onclick = () => copyText($('score').value, 'Score copied');
}
async function copyText(t, msg) { try { await navigator.clipboard.writeText(t); status(msg); } catch (e) { status('Copy was blocked: select the text and copy it', 'err'); } }

// ---------------------------------------------------------------- workspace for entries without a pattern
export function renderWorkspace(el) {
  const s = sc(); const p = local(s);
  if (isTable(s)) { renderTable(el, s, p); return; }
  let h = '<div class="wsgrid">';
  if (s.effects.length || !s.raws.length) h += `<section><h3>Sound effects</h3><div id="wsFx">${fxEditorHTML(s)}</div></section>`;
  if (s.raws.length) {
    h += `<section><h3>Raw OS7 data</h3><p class="note">Imported bytes, played exactly as given. ${s.raws.some((r) => r.music) ? 'The music streams play together with the transport buttons.' : ''}</p>`
      + s.raws.map((r, i) => { const e = p && p.entries.find((x) => x.raw && x.label === s.prefix + r.name); return `<div class="card"><div class="hd"><span>${esc(r.name)} <span class="k">${CHN[r.ch]} · ${r.music ? 'music' : 'effect'} · ${r.data.length} bytes</span></span><span class="b"><button class="sm" data-rawplay="${i}">Hear</button><button class="sm" data-rawmode="${i}">${r.music ? 'Make effect' : 'Make music'}</button><button class="sm danger" data-rawdel="${i}">Delete</button></span></div>${e ? figure(entryStates(e, 0).map((st) => (e.ch === 0 ? [null, st[6]] : [st[e.ch - 1], st[2 + e.ch]])).slice(0, 400), '') + `<details><summary class="note">Decoded (${disasm(r.data).length} items)</summary>${listing(e)}</details>` : ''}</div>`; }).join('') + '</section>';
  }
  el.innerHTML = h + '</div>';
  const fxEl = el.querySelector('#wsFx'); if (fxEl) bindFx(fxEl);
  on(el, '[data-rawplay]', 'click', (b) => { const r = s.raws[+b.dataset.rawplay]; const e = p && p.entries.find((x) => x.raw && x.label === s.prefix + r.name); if (e) playEntry(e); });
  on(el, '[data-rawmode]', 'click', (b) => commit((x) => { const r = x.raws[+b.dataset.rawmode]; r.music = !r.music; }));
  on(el, '[data-rawdel]', 'click', (b) => commit((x) => { x.raws.splice(+b.dataset.rawdel, 1); }));
}

// ---------------------------------------------------------------- dialogs
function dialog(title, body, mount) {
  const d = $('dlg');
  d.innerHTML = `<div class="dhead"><span>${esc(title)}</span><button class="sm" id="dClose" aria-label="Close">Close</button></div><div class="dbody">${body}</div>`;
  $('dClose').onclick = () => d.close();
  if (mount) mount(d);
  if (!d.open) d.showModal();
  return d;
}
const TPL = {
  tiny: ['Tiny Sound + noise bass', 'Melody and harmony as Tiny Sound (1 byte a step, vibrato, arpeggio), plucked noise bass and drums through OS7. The Foamy & Fizz setup.',
    (p) => `title  New song\nprefix ${p}\nstep   6\nbar    16\nloop   on\nlayout noisebass\nfloor  0\n#! engine tiny\n#! key C major\nvoice Lead  tone1 atn=3 inst=p\nvoice Two   tone2 atn=5 inst=q\nvoice Noise noise\nvoice Pitch pitch\ninst p pluck avals=12 astep=1 per=2 first=2\ninst q pluck avals=10 astep=1 per=2 first=2\ninst v vibrato\ndrum B ctrl=3 atn=0 env=9,1,2,1\ndrum S ctrl=5 atn=1 env=5,2,1,1 max=3\ndrum h ctrl=4 atn=6 env=3,3,1,1 max=1\n\nsection A bars=4\nplay A\n`],
  os7bass: ['OS7 + noise bass', 'Every voice through the OS7 BIOS: all six instrument kinds (slides, falls, pings, sweep vibrato), noise bass and drums. Plays once or loops.',
    (p) => `title  New song\nprefix ${p}\nstep   6\nbar    16\nloop   on\nlayout noisebass\nfloor  3\nvoice Lead  tone1 atn=3 inst=p\nvoice Two   tone2 atn=5 inst=q\nvoice Noise noise\nvoice Pitch pitch\ninst p pluck avals=4 astep=1 per=3 first=3\ninst q pluck avals=4 astep=1 per=2 first=2\ninst v vibrato\ninst s slide\ndrum B ctrl=3 atn=3 env=4,1,3,1\ndrum S ctrl=5 atn=3 env=5,2,1,1 max=3\ndrum h ctrl=4 atn=8 env=3,3,1,1 max=1\n\nsection A bars=4\nplay A\n`],
  three: ['OS7 three tones + drums', 'Classic layout: three audible tone channels (melody, harmony, tone-3 bass) and white-noise drums.',
    (p) => `title  New song\nprefix ${p}\nstep   6\nbar    16\nloop   on\nlayout threetone\nfloor  3\nvoice Lead  tone1 atn=3 inst=p\nvoice Two   tone2 atn=5 inst=q\nvoice Bass  tone3 atn=4 inst=b\nvoice Noise noise\ninst p pluck avals=4 astep=1 per=3 first=3\ninst q pluck avals=4 astep=1 per=2 first=2\ninst b pluck avals=5 astep=1 per=4 first=2\ninst v vibrato\ndrum K ctrl=6 atn=3 env=5,2,1,1 max=5\ndrum S ctrl=5 atn=3 env=5,2,1,1 max=3\ndrum h ctrl=4 atn=8 env=3,3,1,1 max=1\n\nsection A bars=4\nplay A\n`],
  fx: ['Sound effect bank', 'OS7 sound effects only: tones, sweeps, noise bursts and short note runs, each on its own channel.',
    (p) => `title  Effects\nprefix ${p}\nstep   1\n\neffect ${p}Blip tone1\n  sweep 180 atn=1 vals=6 step=-14 per=1 first=1\n\neffect ${p}Thud noise\n  noise 6 atn=0 f=10 env=8,2,1,1\n`],
};
export function openNew() {
  const d = dialog('New entry', `<div class="tpl">${Object.entries(TPL).map(([k, [n, t]]) => `<button data-tpl="${k}"><b>${n}</b><span>${t}</span></button>`).join('')}<button data-tpl="raw"><b>Existing OS7 data</b><span>Paste sound data you already have (db lines, Amy data blocks or hex) to hear, inspect and export it.</span></button></div>`);
  on(d, '[data-tpl]', 'click', (b) => {
    if (b.dataset.tpl === 'raw') { openImport('bytes'); return; }
    try { addSong(TPL[b.dataset.tpl][2](freePrefix(b.dataset.tpl === 'fx' ? 'Fx' : 'Sng')), 'new'); d.close(); T.refresh(); status('Entry added'); } catch (e) { status(e.message, 'err'); }
  });
}

// sound table + play-song lists (imported games, Commando style)
function renderTable(el, s, p) {
  const CH = ['noise', 'tone 1', 'tone 2', 'tone 3']; const names = s.raws.map((r) => r.name);
  const entryOf = (i) => (p ? p.entries.find((x) => x.label === s.prefix + s.raws[i].name) : null);
  T.seqSel = Math.min(T.seqSel || 0, Math.max(0, s.seqs.length - 1));
  let h = `<div class="tbl"><section><h3>Play-song lists</h3><p class="note">A list starts up to four sounds, waits the given frames, then starts the next line. The four music areas are cleared at every line. The game plays one with <code>play song ${esc(s.prefix)}Name</code>.</p>`;
  s.seqs.forEach((q, qi) => {
    const total = q.steps.reduce((a, st) => a + st.frames, 0); let t = 0;
    h += `<div class="card${qi === T.seqSel ? ' sel' : ''}"><div class="hd"><span><input data-qname="${qi}" value="${esc(q.name)}" style="width:150px" aria-label="List name"> <span class="k">${q.steps.length} lines · ${total} frames · ${(total / FPS).toFixed(1)} s</span></span>
      <span class="b"><select data-qloop="${qi}" aria-label="Loop"><option value="1"${q.loop ? ' selected' : ''}>loops</option><option value="0"${q.loop ? '' : ' selected'}>plays once</option></select><button class="sm primary" data-qplay="${qi}">Play</button><button class="sm" data-qdel="${qi}" title="Delete this list">×</button></span></div>
      <table class="list seq"><tr><th></th><th>at</th><th>frames</th><th colspan="4">sounds started</th><th></th></tr>`
      + q.steps.map((st, si) => {
        const row = `<tr data-seqrow="${qi},${si}"><td><button class="sm" data-sp="${qi},${si}" title="Play from this line">▶</button></td><td class="o">${(t / FPS).toFixed(1)}s</td><td><input type="number" min="1" max="32767" value="${st.frames}" data-sf="${qi},${si}" style="width:68px" aria-label="Frames"></td>`
          + [0, 1, 2, 3].map((k) => `<td><select data-ss="${qi},${si},${k}" aria-label="Sound ${k + 1}"><option value="">-</option>${names.map((n, ni) => `<option${st.names[k] === n ? ' selected' : ''} value="${esc(n)}">${esc(n)} · ${s.raws[ni].ch ? 't' + s.raws[ni].ch : 'n'}</option>`).join('')}</select></td>`).join('')
          + `<td><button class="sm" data-sdup="${qi},${si}" title="Duplicate this line">+</button><button class="sm" data-sd="${qi},${si}" title="Remove this line">×</button></td></tr>`;
        t += st.frames; return row;
      }).join('') + `</table></div>`;
  });
  h += `<div class="row"><button class="sm" id="qNew">New list</button></div></section>
    <section><h3>Sounds</h3><p class="note">The sound table, in order. A sound in area 1 to 4 belongs to the music; later areas are effects and win the channel while they play.</p>
    <table class="list snd"><tr><th>#</th><th>name</th><th>channel</th><th>format</th><th>area</th><th>bytes</th><th></th></tr>`
    + s.raws.map((r, i) => { const e = entryOf(i); const bad = e && e.kind === 'tiny' ? tinyProblems(e.data) : [];
      return `<tr><td class="o">${i + 1}</td><td>${esc(r.name)}${r.same ? ` <span class="k">= ${esc(r.same)}</span>` : ''}</td><td>${CH[r.ch]}</td><td>${r.tiny ? 'Tiny' : 'OS7'}</td><td>${(r.area ?? 0) + 1}</td><td class="o">${e ? e.bytes : ''}</td><td><button class="sm" data-th="${i}">Hear</button><button class="sm" data-tl="${i}">Bytes</button>${bad.length ? ` <span class="warn" title="steps ${bad.map((b) => b.step).join(', ')}: note code outside the driver's note table; it plays a wrong pitch on the console">${bad.length} note${bad.length > 1 ? 's' : ''} out of table</span>` : ''}</td></tr>`; }).join('')
    + '</table></section></div>';
  el.innerHTML = h;
  const ix = (b, k) => b.dataset[k].split(',').map(Number);
  on(el, '[data-qname]', 'change', (i) => commit((x) => { x.seqs[+i.dataset.qname].name = i.value.replace(/\W/g, '') || 'Song'; }));
  on(el, '[data-qloop]', 'change', (i) => commit((x) => { x.seqs[+i.dataset.qloop].loop = i.value === '1'; }));
  on(el, '[data-qdel]', 'click', (b) => commit((x) => { x.seqs.splice(+b.dataset.qdel, 1); }));
  on(el, '[data-qplay]', 'click', (b) => { T.seqSel = +b.dataset.qplay; playSong({ fromStep: 0 }); el.querySelectorAll('.card').forEach((c, k) => c.classList.toggle('sel', k === T.seqSel)); });
  on(el, '[data-sp]', 'click', (b) => { const [qi, si] = ix(b, 'sp'); T.seqSel = qi; playSong({ fromStep: si }); });
  on(el, '[data-sf]', 'change', (i) => { const [qi, si] = ix(i, 'sf'); commit((x) => { x.seqs[qi].steps[si].frames = +i.value; }); });
  on(el, '[data-ss]', 'change', (i) => { const [qi, si, k] = ix(i, 'ss'); commit((x) => { const n = x.seqs[qi].steps[si].names; if (i.value) n[Math.min(k, n.length)] = i.value; else n.splice(k, 1); }); });
  on(el, '[data-sdup]', 'click', (b) => { const [qi, si] = ix(b, 'sdup'); commit((x) => { const st = x.seqs[qi].steps[si]; x.seqs[qi].steps.splice(si + 1, 0, { frames: st.frames, names: [...st.names] }); }); });
  on(el, '[data-sd]', 'click', (b) => { const [qi, si] = ix(b, 'sd'); commit((x) => { if (x.seqs[qi].steps.length > 1) x.seqs[qi].steps.splice(si, 1); }); });
  $('qNew').onclick = () => commit((x) => { let n = 'Song'; for (let k = 2; x.seqs.some((q) => q.name === n); k++) n = 'Song' + k; x.seqs.push({ name: n, steps: [{ frames: 60, names: [x.raws[0].name] }], loop: false, where: 'new' }); });
  on(el, '[data-th]', 'click', (b) => { const e = entryOf(+b.dataset.th); if (e) playEntry(e); });
  on(el, '[data-tl]', 'click', (b) => { const e = entryOf(+b.dataset.tl); if (e && p) { T.dataSel = p.entries.indexOf(e); T.tab = 'data'; renderInspector(); } });
  T.onSeq = (qi, si) => el.querySelectorAll('[data-seqrow]').forEach((r) => r.classList.toggle('playing', r.dataset.seqrow === `${qi},${si}`));
}

export function rawScore(text, prefix, music) {
  const streams = []; let cur = null;
  for (const l of text.split(/\r?\n/)) {
    const c = l.replace(/;.*/, '');
    const m = /^\s*([A-Za-z_]\w*):/.exec(c) || /^\s*data\s+(\w+)\s+bytes/.exec(c);
    if (m) { cur = { name: m[1], lines: [] }; streams.push(cur); }
    if (!cur) { cur = { name: 'S1', lines: [] }; streams.push(cur); }
    cur.lines.push(c.replace(/^\s*data\s+\w+\s+bytes/, '').replace(/^\s*end data/, ''));
  }
  const L = ['title  Imported OS7 data', `prefix ${prefix}`]; let n = 0;
  for (const st of streams) {
    const b = parseBytes(st.lines.join('\n')); if (!b.length) continue;
    L.push('', `raw ${st.name.replace(/\W/g, '')}${music ? ' music' : ''}`);
    for (let i = 0; i < b.length; i += 16) L.push('  ' + b.slice(i, i + 16).map((x) => '$' + hex(x)).join(','));
    n++;
  }
  if (!n) throw new Error('No bytes found in that text');
  return L.join('\n') + '\n';
}
export function openImport(mode = 'score') {
  const d = dialog('Import', `<div class="seg"><button class="sm" data-m="score">Score text</button><button class="sm" data-m="bytes">OS7 sound data (bytes)</button><button class="sm" data-m="project">Project file</button></div>
    <p class="note" id="iNote"></p><textarea id="iText" spellcheck="false" aria-label="Text to import"></textarea>
    <div class="row" id="iOpts"></div><div class="row"><input type="file" id="iFile" aria-label="Load a file" style="height:auto;border:0;padding:0"><button class="primary" id="iGo">Import</button></div><p class="note" id="iErr" style="color:var(--err)"></p>`);
  const set = (m) => {
    mode = m; d.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    $('iNote').textContent = { score: 'A score in the os7music format (with or without #! lines). It is added as a new entry.', bytes: 'A whole assembler music file (sound table, streams, Tiny Sound streams and play-song lists are all read), or just OS7 BIOS sound data: assembler db lines, Amy "data X bytes" blocks or plain hex. Each label starts a stream; the channel is read from the data.', project: 'A project saved from this tracker (Export, Project). It replaces everything in the project.' }[m];
    $('iOpts').innerHTML = m === 'bytes' ? `<label class="note">prefix <input id="iPrefix" value="${esc(freePrefix('Raw'))}" style="width:80px"></label><label class="note"><input type="checkbox" id="iMusic" checked> streams play together as one song (up to 4)</label>` : '';
  };
  on(d, '[data-m]', 'click', (b) => set(b.dataset.m)); set(mode);
  $('iFile').onchange = async (ev) => { const f = ev.target.files[0]; if (!f) return; const t = await f.text(); $('iText').value = t; if (/^\s*\{/.test(t)) set('project'); };
  $('iGo').onclick = () => {
    const t = $('iText').value;
    try {
      if (mode === 'project') { const j = JSON.parse(t); if (!j.songs || !j.songs.length) throw new Error('That is not a tracker project'); for (const s of j.songs) parse(s.text, s.file); load(j.songs); save(); }
      else if (mode === 'bytes') addSong(asmToScore(t, ($('iPrefix').value || 'Raw').replace(/\W/g, ''), 'Imported sound table') || rawScore(t, ($('iPrefix').value || 'Raw').replace(/\W/g, ''), $('iMusic').checked), 'raw');
      else addSong(t, 'imported');
      d.close(); T.refresh(); status('Imported');
    } catch (e) { $('iErr').textContent = e.message; }
  };
}

export function openLibrary() {
  let bank = null;
  let loadId = 0;
  const d = dialog('OS7 Sound & Music Library', `<p class="note">Open an AmysCVSoundStudio bank (.txt or .txt.gz). Listen before accepting suggested categories. Incompatible cues are skipped.</p>
    <input type="file" id="bankFile" accept=".txt,.gz" aria-label="Open OS7 library bank">
    <p id="bankInfo" class="note" aria-live="polite"></p>
    <label>Entry <select id="bankEntry"></select></label>
    <label>Category <select id="bankCategory"></select></label>
    <div class="row"><button id="bankPreview" disabled>Preview</button><button id="bankStop">Stop</button><button id="bankAdd" class="primary" disabled>Add selected</button></div>`);
  const selected = () => bank?.entries[Number($('bankEntry').value)];
  const option = (label, value = label) => new Option(label, value);
  const update = () => {
    const entry = selected();
    $('bankPreview').disabled = $('bankAdd').disabled = !entry;
    const categories = entry ? [...new Set([entry.category, 'Jingle', 'Music loop', 'Full music',
      ...(entry.streams.length === 1 ? ['Sound effect'] : [])])] : [];
    $('bankCategory').replaceChildren(...categories.map((label) => option(label)));
  };
  $('bankFile').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const request = ++loadId;
    bank = null;
    $('bankEntry').replaceChildren();
    update();
    try {
      if (file.size > 1024 * 1024) throw new Error('Bank file is too large.');
      const stream = file.name.toLowerCase().endsWith('.gz')
        ? file.stream().pipeThrough(new DecompressionStream('gzip')) : file.stream();
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      let size = 0, text = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 1024 * 1024) throw new Error('Unpacked bank exceeds 1 MB.');
          text += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel();
      }
      if (request !== loadId || !d.open) return;
      bank = parseLibraryBank(text + decoder.decode());
      $('bankInfo').textContent = `${Object.values(bank.metadata).join(' / ') || file.name}: ${bank.entries.length} available, ${bank.skipped.length} skipped.`;
      $('bankEntry').replaceChildren(...bank.entries.map((entry, i) =>
        option(`${entry.label} - ${entry.category} (${entry.streams.length} ch, ${(entry.frames / 60).toFixed(1)} s)`, i)));
      update();
    } catch (error) {
      if (request === loadId && d.open) $('bankInfo').textContent = error.message;
    }
  };
  $('bankEntry').onchange = update;
  const selectedScore = () => libraryEntryScore(bank, selected(), freePrefix('Bank'), $('bankCategory').value);
  $('bankPreview').onclick = () => {
    try {
      const score = parse(selectedScore());
      if ($('bankCategory').value === 'Sound effect') playEntry(buildProject([score]).entries[0]);
      else playStates(songStates(score).states);
    } catch (error) { $('bankInfo').textContent = error.message; }
  };
  $('bankStop').onclick = stop;
  d.addEventListener('close', () => { loadId++; stop(); }, { once: true });
  $('bankAdd').onclick = () => {
    try { addSong(selectedScore(), 'os7-bank'); stop(); d.close(); T.refresh(); status('Library entry added'); }
    catch (error) { $('bankInfo').textContent = error.message; }
  };
}

export function openExport() {
  let mode = 'amy';
  const d = dialog('Export', `<div class="seg"><button class="sm" data-m="amy">Amy source (whole project)</button><button class="sm" data-m="score">Score of this entry</button><button class="sm" data-m="project">Project file</button><button class="sm" data-m="wav">WAV of this song</button></div>
    <p class="note" id="eNote"></p><textarea id="eText" readonly spellcheck="false" aria-label="Exported text"></textarea><div class="row"><button class="primary" id="eCopy">Copy</button><a id="eDl" class="note" style="color:var(--acc)"></a></div>`);
  const set = (m) => {
    mode = m; d.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    const dl = $('eDl'); dl.removeAttribute('href'); dl.textContent = ''; let t = '', note = '', name = '';
    try {
      if (m === 'amy') { const scs = T.songs.map((x) => x.sc); const p = buildProject(scs); t = toAmy(p, scs, scs.find((x) => x.table)?.table || 'SoundTable'); note = `${p.entries.length} sounds, ${p.areas} sound areas. Save as sound.alexis and start with: set sound table ${scs.find((x) => x.table)?.table || 'SoundTable'} areas ${p.areas}`; name = 'sound.alexis'; }
      else if (m === 'score') { t = song().text; note = 'The current entry as score text.'; name = `${sc().prefix}.txt`; }
      else if (m === 'project') { t = projectJSON(); note = 'Every entry in one file. Import it again with Import, Project file.'; name = 'project.os7.json'; }
      else { const { states } = songStates(sc()); const smp = render(applyMutes(states, sc()), 44100); const blob = new Blob([wavBytes(smp)], { type: 'audio/wav' }); dl.href = URL.createObjectURL(blob); dl.download = `${sc().prefix}.wav`; dl.textContent = `Download ${sc().prefix}.wav (${(smp.length / 44100).toFixed(1)} s)`; note = 'One pass of the song at 44.1 kHz, as the sound chip model plays it. If the download is blocked here, run the tracker from its folder.'; }
    } catch (e) { note = e.message; }
    $('eText').value = t; $('eText').hidden = m === 'wav'; $('eCopy').hidden = m === 'wav'; $('eNote').textContent = note;
    if (t && m !== 'wav') { dl.href = URL.createObjectURL(new Blob([t], { type: 'text/plain' })); dl.download = name; dl.textContent = `Download ${name}`; }
  };
  on(d, '[data-m]', 'click', (b) => set(b.dataset.m)); set(mode);
  $('eCopy').onclick = () => copyText($('eText').value, 'Copied');
}

export function openHelp() {
  const K = [['Z S X D C V G B H N J M', 'notes, lower row'], ['Q 2 W 3 E R 5 T 6 Y 7 U', 'notes, one octave up'], ['- / =', 'octave down / up'], ['Space', 'note off (the note ends here)'], ['Delete', 'clear the cell or the selection'], ['Backspace / Insert', 'pull the column up / push it down'],
    ['Arrows, PgUp, PgDn, Home, End, Tab', 'move'], ['Shift + arrows', 'select a block'], ['Ctrl+A', 'select the column'], ['Ctrl+C / X / V', 'copy / cut / paste the block'], ['Ctrl+Up / Down', 'transpose a semitone (with Shift: an octave)'],
    ['[ ]', 'previous / next instrument on the note'], ['\\', 'toggle the vibrato instrument'], ['*', 'steel-drum hit (Tiny Sound melody, on a rest)'], ['drum letters', 'place a drum in the Drums column'],
    ['Enter', 'play from the cursor'], ['F5 / F6 / F8 or Esc', 'play song / play section / stop'], ['Ctrl+Z / Ctrl+Y', 'undo / redo']];
  const F = [['Tone note', 'CH<<6 | 0, period low, ATN<<4 | period high, frames'], ['Tone sweep', 'CH<<6 | 1, period low, ATN<<4 | high, values, per<<4 | first, step'], ['Tone envelope', 'CH<<6 | 2, period low, ATN<<4 | high, frames, step<<4 | levels, per<<4 | first'], ['Tone sweep + envelope', 'CH<<6 | 3, as sweep, then step<<4 | levels, per<<4 | first'],
    ['Noise note', '$00, $00, ATN<<4 | control, frames'], ['Noise envelope', '$02, ATN<<4 | control, frames, step<<4 | levels, per<<4 | first'], ['Rest', 'CH<<6 | $20 | frames (1..31)'], ['End / repeat', 'CH<<6 | $10 / CH<<6 | $18'],
    ['Tiny Sound', '$44 or $84, address of sndtiny_1 / sndtiny_2, speed, then one byte a step: 0 hold, 1 off, 2 + 3 bytes instrument, note code (+128 vibrato, +64 arpeggio + partner), $FE steel drum, $FF loop']];
  dialog('Help', `<h3>Keys in the pattern</h3><table class="keys">${K.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>
    <h3>What is stored in ROM</h3><p class="note">CH is 0 noise, 1 to 3 the tone channels. ATN is attenuation, 0 loudest, 15 silent. The Data tab shows these bytes decoded for any stream.</p><table class="keys">${F.map(([a, b]) => `<tr><td style="color:var(--ink);font-family:var(--sans)">${esc(a)}</td><td class="mono">${esc(b)}</td></tr>`).join('')}</table>
    <h3>Chained songs (play song)</h3><p class="note">A play-song list is: frames (2 bytes), then (count - 1) &lt;&lt; 6 | first sound, then the other sounds (up to 4); it ends with 0, or with the address of the line to loop to. Import reads a whole assembler music file with its sound table and lists. A composed song can be stored the same way: Song tab, Stored as. A list can only name sounds 1 to 63.</p>
    <h3>Tiny Sound driver</h3><p class="note">The current Amy Studio driver advances the volume envelope and arpeggio or vibrato during hold steps (code 0). It also supports note code $3C, including vibrato. The corrected preview is on by default. Turn it off only when comparing with an older ROM, whose driver skipped those updates on hold steps.</p>
    <div class="row"><button id="hReset" class="danger">Restore the Foamy &amp; Fizz project</button></div>`, (d) => { d.querySelector('#hReset').onclick = () => { resetStore(); load(); d.close(); T.refresh(); status('Foamy & Fizz project restored'); }; });
}
