// Links the tracker to the project open in Amy Studio. The pure functions here
// (no DOM) are also used by Studio's Assets panel to list and play the sounds.
import { buildProject, parse, toAmy } from './music-core.js';
import { render, simulate, simulateSong, wavBytes } from './music-play.js';

export const TRACKER_BLOCK_ID = 'os7-tracker:Sound';
export const TRACKER_FILE = 'music/tracker.os7.json';

export function parseTrackerProject(json) {
  const raw = typeof json === 'string' ? JSON.parse(json) : json;
  if (!raw || raw.format !== 'amy-os7-tracker' || !Array.isArray(raw.songs)) {
    throw new Error('This is not an OS7 Music Tracker project file.');
  }
  return raw.songs.map((s) => ({ file: s.file || 'song', text: s.text, sc: parse(s.text, s.file || 'song') }));
}

// Everything Studio needs to know about a tracker project: the sound table,
// each song with the sounds that start it, and each single sound effect.
export function describeProject(songs) {
  const scores = songs.map((s) => s.sc);
  const project = buildProject(scores);
  const table = scores.find((s) => s.table)?.table || 'SoundTable';
  const songList = project.songs.map((sng) => {
    const sounds = project.entries.filter((e) => e.song === sng.sc.prefix).map((e) => e.const);
    return { prefix: sng.sc.prefix, title: sng.name || sng.sc.title || sng.sc.prefix,
      frames: sng.frames, loops: !!(sng.seq?.loop ?? sng.sc.loop), sounds, source: sng };
  });
  const effects = project.entries.filter((e) => !e.song).map((e) => ({ name: e.const, entry: e }));
  return { project, table, areas: project.areas, songs: songList, effects, amy: toAmy(project, scores, table) };
}

export function playLineForSong(song) {
  if (song.source.seq) return `play song ${song.source.seq.label}`;
  return song.sounds.length === 1 ? `play sound ${song.sounds[0]}` : `play sounds ${song.sounds.join(', ')}`;
}

// The Amy block sent to Studio: how to use it, then the data.
export function studioBlockText(description) {
  const lines = [
    `' Music and sound effects from the OS7 Music Tracker (${TRACKER_FILE}).`,
    "' Change them in the tracker and send again; this block is replaced as a whole.",
    `' Start once:  set sound table ${description.table} areas ${description.areas}`
  ];
  for (const song of description.songs) lines.push(`' ${song.title}:  ${playLineForSong(song)}`);
  if (description.effects.length) lines.push(`' Effects:  play sound ${description.effects[0].name}   (${description.effects.length} in all)`);
  return `${lines.join('\n')}\n${description.amy.replace(/\n+$/, '')}`;
}

// One pass of a song, or one effect, as 16-bit WAV bytes.
export function songWav(song, sampleRate = 22050) {
  const frames = Math.min(song.frames + (song.loops ? 0 : 45), 60 * 60);
  return wavBytes(render(simulateSong(song.source, frames, song.loops), sampleRate), sampleRate);
}

export function effectWav(effect, sampleRate = 22050) {
  const entry = effect.entry;
  const frames = 240;
  const states = simulate([entry], frames, false).map((state) => {
    // Only this effect's channel sounds; the others stay silent.
    const quiet = [1, 1, 1, 15, 15, 15, 15, 4];
    if (entry.ch === 0) { quiet[6] = state[6]; quiet[7] = state[7]; }
    else { quiet[entry.ch - 1] = state[entry.ch - 1] || 1; quiet[2 + entry.ch] = state[2 + entry.ch]; }
    return quiet;
  });
  let last = states.length - 1;
  while (last > 0 && states[last][entry.ch === 0 ? 6 : 2 + entry.ch] >= 15) last -= 1;
  return wavBytes(render(states.slice(0, Math.min(states.length, last + 8)), sampleRate), sampleRate);
}
