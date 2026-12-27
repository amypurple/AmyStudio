export const AMY_FIXED_PHRASES = Object.freeze([
  ["overlaps boxes","keyword"],
  ["timed asm quantum","keyword"],
  ["text screen","vdp"],["tile screen shared","vdp"],["tile screen","vdp"],["bitmap screen","vdp"],["multicolor screen","vdp"],["picture screen","vdp"],["display off quiet","vdp"],
  ["scroll strip","vdp"],["shifted tiles","vdp"],["shift tiles","vdp"],["put shifted","vdp"],["flush vram","vdp"],
  ["raycast view","vdp"],["draw columns","vdp"],
  ["guard off","vdp"],["guard on","vdp"],["paced after","vdp"],["pump pcm","keyword"],["pcm manual","keyword"],
  ["screen on","vdp"],["screen off","vdp"],["display on","vdp"],["display off","vdp"],["nmi on","vdp"],["nmi off","vdp"],
  ["vdp register","vdp"],["poll vdp status","vdp"],
  ["poll controllers","keyword"],["service vblank","keyword"],["service sound","keyword"],
  ["controllers manual","keyword"],["controllers automatic","keyword"],["startup minimal","keyword"],["startup skip","keyword"],["on nmi","keyword"],
  ["swap screens","vdp"],["sprites simple","vdp"],["sprites double","vdp"],["sprites magnified","vdp"],
  ["sprites flicker on","vdp"],["sprites flicker off","vdp"],["sprites stable","vdp"],
  ["set metasprite","vdp"],["update animation","vdp"],["draw object","vdp"],["erase object","vdp"],
  ["wait fire","keyword"],["wait no fire","keyword"],["pause until press","keyword"],["pause until press and release","keyword"],["sleep after","keyword"],["show coleco options","keyword"],["choose menu","keyword"],["choose keypad","keyword"],["at list","keyword"],["gap","keyword"],
  ["sound runtime on","keyword"],["sound runtime off","keyword"],["stop all","keyword"],["mute all","keyword"],["loop forever","keyword"],
  ["voice detect into","keyword"],["voice speak","keyword"],["voice start","keyword"],["voice stop","keyword"],["voice speaking into","keyword"],["voice allophone","keyword"],["voice ready","keyword"],["voice reset","keyword"],
  ["voice bank","keyword"],["voice playing","keyword"],["say","keyword"],
  ["beep","keyword"],["hints off","keyword"],["hints on","keyword"],["notes off","keyword"],["notes on","keyword"],["quiet","keyword"],["psg tone","keyword"],["psg volume","keyword"],["psg noise","keyword"],
  ["ay write","keyword"],["ay read","keyword"],["ay mute","keyword"],["ay tone","keyword"],["ay volume","keyword"],["ay noise","keyword"],["ay mix tone","keyword"],["ay envelope","keyword"],
  ["network open","keyword"],["network close","keyword"],["network status","keyword"],["network read","keyword"],["network write","keyword"],
  ["network json","keyword"],["network query","keyword"],["network http mode","keyword"],["post data","keyword"],
  ["fujinet present","keyword"],["fujinet time into","keyword"],["fujinet hostname into","keyword"],["fujinet ip into","keyword"],
  ["fujinet ssid into","keyword"],["fujinet version into","keyword"],["fujinet mac into","keyword"],
  ["appkey creator","keyword"],["appkey read","keyword"],["appkey write","keyword"],
  ["state machine","keyword"],["end state machine","keyword"],["on enter","keyword"],["on frame","keyword"],
  ["end sub","keyword"],["end if","keyword"],["end select","keyword"],["end with","keyword"],["end record","keyword"],["end overlay","keyword"],["end scene","keyword"],["end data","keyword"],["end picture","keyword"]
].map(([phrase,type]) => ({ phrase, words: phrase.split(" "), type })));
export const AMY_MODE_PHRASES = Object.freeze(["8x8","16x16"]);
const MODE_MATCHER = /^(\s*)(sprites)(\s+)(8x8|16x16)\b/i;
const FIXED_BY_LEAD = new Map();
for (const entry of AMY_FIXED_PHRASES) {
  const entries = FIXED_BY_LEAD.get(entry.words[0]) || [];
  entries.push(entry);
  entries.sort((a, b) => b.words.length - a.words.length);
  FIXED_BY_LEAD.set(entry.words[0], entries);
}
export function matchAmyPhraseRanges(line) {
  const source = String(line ?? "");
  const mode = MODE_MATCHER.exec(source);
  if (mode) {
    const leadStart = mode[1].length;
    const literalStart = leadStart + mode[2].length + mode[3].length;
    return [
      { start: leadStart, end: leadStart + mode[2].length, type: "vdp" },
      { start: literalStart, end: literalStart + mode[4].length, type: "number" }
    ];
  }
  const offset = source.search(/\S/);
  if (offset < 0) return [];
  const lower = source.toLowerCase();
  const trimmed = lower.slice(offset);
  const lead = /^[a-z_][a-z0-9_]*/.exec(trimmed)?.[0];
  const entry = (FIXED_BY_LEAD.get(lead) || []).find(({ phrase }) =>
    trimmed === phrase || (trimmed.startsWith(phrase) && /\s|'/.test(trimmed[phrase.length] || ""))
  );
  if (!entry) return [];
  let cursor = offset;
  return entry.words.map((word) => {
    const start = lower.indexOf(word, cursor);
    cursor = start + word.length;
    return { start, end: cursor, type: entry.type };
  });
}
