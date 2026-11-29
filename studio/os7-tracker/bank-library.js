import { disasm } from "./music-core.js";

export function parseLibraryBank(text) {
  const metadata = {};
  const entries = [];
  const skipped = [];
  let channelCount = 0;
  let streams = [];
  let current;
  const save = () => {
    const groups = channelCount === 1 ? streams.map((stream) => [stream]) : [streams];
    for (const group of groups) {
      if (!group.length) continue;
      const events = group.map((stream) => disasm(stream.bytes));
      const terminal = events.map((list) => list.find((item) => item.kind === "end"));
      const channels = group.map((stream) => stream.bytes[0] >> 6);
      const unsupported = events.some((list, i) => !terminal[i] || terminal[i].off + 1 !== group[i].bytes.length ||
        list.slice(0, list.indexOf(terminal[i])).some((item) => item.kind === "bad" || item.ch !== channels[i]));
      if (group.length !== (channelCount === 1 ? 1 : channelCount) ||
          new Set(channels).size !== channels.length || unsupported) {
        skipped.push({ label: group[0].label, reason: "Missing, conflicting or unsupported OS7 channel data" });
        continue;
      }
      const frames = Math.max(...events.map((list, i) => list.slice(0,
        terminal[i] ? list.indexOf(terminal[i]) : list.length).reduce((sum, event) => sum + event.frames, 0)));
      const repeats = terminal.some((event) => event && (event.bytes[0] & 8));
      const category = channelCount === 1 ? "Sound effect" : repeats ? "Music loop" :
          frames <= 6 * 60 ? "Jingle (suggested)" : "Music (suggested)";
      entries.push({ label: group[0].label, streams: group, frames, repeats, category });
    }
    streams = [];
    current = null;
  };
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const credit = /^\s*;\s*(Author|Game|Year)\s*:\s*(.+)$/i.exec(line);
    if (credit) metadata[credit[1].toLowerCase()] = credit[2].trim();
    const value = line.split(";")[0].trim();
    if (!value) continue;
    const marker = /^@([1-4])$/.exec(value);
    const label = /^([a-z_]\w*):$/i.exec(value);
    if (marker) { save(); channelCount = Number(marker[1]); }
    else if (label && channelCount) {
      current = { label: label[1], bytes: [] };
      streams.push(current);
    } else if (current && value.startsWith(".")) {
      for (const token of value.slice(1).split(",")) {
        const byte = /^(?:0x([\da-f]{1,2})|0?([\da-f]{1,2})h)$/i.exec(token.trim());
        if (!byte) throw new Error(`Invalid OS7 bank byte on line ${index + 1}`);
        current.bytes.push(parseInt(byte[1] || byte[2], 16));
      }
    } else throw new Error(`Unexpected OS7 bank content on line ${index + 1}`);
  }
  save();
  if (!entries.length && !skipped.length) throw new Error("No OS7 bank entries found");
  return { metadata, entries, skipped };
}

export function libraryEntryScore(bank, entry, prefix, category = entry.category) {
  const music = category !== "Sound effect";
  if (!music && entry.streams.length > 1) throw new Error("Use a music category to keep all channels together");
  const title = [bank.metadata.game, entry.label].filter(Boolean).join(" - ");
  const credits = [`# Library category: ${category}`];
  for (const [key, value] of Object.entries(bank.metadata)) credits.push(`# ${key}: ${value}`);
  const lines = [...credits, `title  ${title}`, `prefix ${prefix}`];
  for (const [index, stream] of entry.streams.entries()) {
    lines.push("", `raw BankVoice${index + 1}${music ? " music" : ""}`);
    for (let i = 0; i < stream.bytes.length; i += 16) {
      lines.push("  " + stream.bytes.slice(i, i + 16).map((byte) => "$" + byte.toString(16).padStart(2, "0")).join(","));
    }
  }
  return lines.join("\n") + "\n";
}
