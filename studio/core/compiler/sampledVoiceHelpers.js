const stageDelays = [
  [595, 565, 530, 500, 475, 445, 420, 400, 375, 355, 335, 315, 300, 280, 265],
  [445], [445], [500], [270]
];

function readBlocks(text, file) {
  const blocks = new Map();
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(";", 1)[0].trim();
    if (!line || /^[A-Za-z_]\w*\s+equ\s+.+$/i.test(line)) continue;
    const label = line.match(/^([A-Za-z_]\w*):\s*(.*)$/);
    if (label) {
      const key = label[1].toLowerCase();
      if (blocks.has(key)) throw new Error(file + ": duplicate label " + label[1]);
      current = [];
      blocks.set(key, current);
    }
    const data = label ? label[2] : line;
    if (!data) continue;
    const directive = data.match(/^(db|dw)\s+(.+)$/i);
    if (!directive || !current) throw new Error(file + ": expected a labeled DB/DW table, got " + line);
    current.push(...directive[2].split(",").map((entry) => ({
      type: directive[1].toLowerCase(), value: entry.trim()
    })));
  }
  return blocks;
}

function number(entry, max, message) {
  const token = entry?.value || "";
  const value = /^\$[0-9a-f]+$/i.test(token) ? Number.parseInt(token.slice(1), 16)
    : /^\d+$/.test(token) ? Number(token) : NaN;
  if (!Number.isInteger(value) || value > max) throw new Error(message + ": invalid number " + token);
  return value;
}

function readBank(blocks, table) {
  const entries = blocks.get(table.toLowerCase());
  if (!entries?.length || entries.length % 4 || entries.length > 255 * 4 ||
    entries.some(({ type }) => type !== "dw")) {
    throw new Error("Voice table " + table + " needs four DW fields per clip (pointer, length, onset, vowel end).");
  }
  return Array.from({ length: entries.length / 4 }, (_, index) => {
    const offset = index * 4;
    const label = entries[offset].value;
    const samples = blocks.get(label.toLowerCase());
    const length = number(entries[offset + 1], 65535, label);
    const onset = number(entries[offset + 2], length, label);
    const end = number(entries[offset + 3], length, label);
    if (!length || !samples || samples.length !== length || samples.some(({ type }) => type !== "db") || onset > end) {
      throw new Error("Voice clip " + label + " has inconsistent length or vowel bounds.");
    }
    return { label, onset, end, bytes: samples.map((entry) => number(entry, 255, label)) };
  });
}

function readEvents(block, name, clipCount) {
  if (!block?.length || block.some(({ type }) => type !== "db") || block.length % 3 !== 1) {
    throw new Error("Voice line " + name + " needs DB triples (clip, pitch, gap) and a final $FF.");
  }
  const bytes = block.map((entry) => number(entry, 255, name));
  if (bytes.at(-1) !== 255 || bytes.length === 1) throw new Error("Voice line " + name + " is empty or missing $FF.");
  return Array.from({ length: (bytes.length - 1) / 3 }, (_, index) => {
    const [clip, pitch, gap] = bytes.slice(index * 3, index * 3 + 3);
    if (clip >= clipCount || (pitch & 63) >= stageDelays[0].length || (pitch & 192) === 192) {
      throw new Error("Voice line " + name + " has an invalid clip or pitch at event " + (index + 1) + ".");
    }
    return { clip, pitch, gap };
  });
}

// Gearcoleco measured 499 T-states of fixed overhead per packed pair and
// 28 additional T-states per delay count. Round to the nearest sample rate.
const delayCount = (cycles) => Math.max(1, Math.round((cycles - 250) / 14));

function clipSegments({ onset, end, bytes }, { pitch, gap }, stage) {
  const joined = Boolean(gap & 128);
  const sticks = stage === 3 && Boolean(gap & 64) && onset > 0;
  const start = Math.min(bytes.length - 1, stage === 4 ? Math.floor((onset + end) / 2) : stage === 2 ? onset : 0);
  const limit = (stage === 4 || joined) && end > start ? end : bytes.length;
  const baseDelay = stageDelays[stage][stage === 0 ? pitch & 63 : 0];
  const glide = stage === 0 && limit - start >= 4 ? (pitch & 64 ? -1 : pitch & 128 ? 1 : 0) : 0;
  const pieces = [];
  if (sticks) {
    const burst = Math.min(limit, onset + 140);
    for (let index = 0; index < 4; index += 1) pieces.push({ start: 0, length: burst, delay: delayCount(baseDelay), gap: 1 });
  }
  const count = glide ? 4 : 1;
  for (let index = 0; index < count; index += 1) {
    const from = start + Math.floor((limit - start) * index / count);
    const to = start + Math.floor((limit - start) * (index + 1) / count);
    const quiet = index === count - 1 ? gap & 63 : 0;
    pieces.push({ start: from, length: to - from, delay: delayCount(baseDelay + glide * index * 14),
      gap: stage === 3 ? Math.round(quiet * 1.3) : quiet });
  }
  return pieces;
}

export function createSampledVoiceHelpers({ resolveInclude, fixedData, constantValue, loadByte, makeLabel }) {
  let bank = null;
  const lines = new Map();
  const failure = (log) => ({ handled: true, ok: false, log });
  const success = (lines = []) => ({ handled: true, ok: true, lines });

  function declare(line) {
    const declaration = line.match(/^voice\s+bank\s+([A-Za-z_]\w*)\s+from\s+"([^"]+)"(?:\s+lines\s+"([^"]+)")?(?:\s+table\s+([A-Za-z_]\w*))?$/i);
    if (!declaration) return failure('Use voice bank Name from "@project/bank.inc" [lines "@project/lines.inc"] [table VoiceTable].');
    if (bank) return failure("Declare one sampled voice bank per cartridge.");
    const [, name, bankFile, lineFile, table = "VoiceTable"] = declaration;
    try {
      const read = (path) => {
        if (!/^@project\/[^\r\n:]+$/i.test(path) || path.includes("\\") || path.slice(9).split("/").some((part) => !part || part === "..")) {
          throw new Error("Voice files must be inside the project: " + path);
        }
        const text = resolveInclude?.(path);
        if (!text) throw new Error("Missing voice file " + path + ". Attach the project file or use --project-dir.");
        return readBlocks(text, path);
      };
      const blocks = read(bankFile);
      bank = { name, clips: readBank(blocks, table), lines: lineFile ? read(lineFile) : blocks };
      return success();
    } catch (error) {
      return failure(error.message);
    }
  }

  function say(line) {
    if (!/^say\s+[A-Za-z_]\w*(?:\s+stage\b|\s*$)/i.test(line)) return { handled: false };
    const match = line.match(/^say\s+([A-Za-z_]\w*)(?:\s+stage\s+(.+))?$/i);
    if (!match || !bank) return failure("Say needs a line name and a preceding voice bank declaration.");
    const [, name, stageExpression = "0"] = match;
    try {
      const key = name.toLowerCase();
      if (!lines.has(key)) lines.set(key, {
        data: readEvents(bank.lines.get(key), name, bank.clips.length),
        symbol: "AMY_SAMPLE_VOICE_SCORE_" + lines.size,
        stages: new Set()
      });
      const voiceLine = lines.get(key);
      const stage = constantValue(stageExpression);
      if (stage !== null) {
        if (!Number.isInteger(stage) || stage < 0 || stage > 4) return failure("Voice stage must be 0..4: " + line);
        voiceLine.stages.add(stage);
        return success(["    ld hl," + voiceLine.symbol + "_" + stage, "    call AMY_SAMPLE_VOICE_START"]);
      }
      const load = loadByte("a", stageExpression);
      if (!load) return failure("Voice stage needs a byte expression: " + line);
      voiceLine.dynamic = true;
      for (let index = 0; index < 5; index += 1) voiceLine.stages.add(index);
      const withinRange = makeLabel("VoiceStageInRange");
      return success([...load, "    cp 5", "    jr c," + withinRange, "    xor a", withinRange + ":",
        "    add a,a", "    ld e,a", "    ld d,0", "    ld hl," + voiceLine.symbol,
        "    add hl,de", "    ld a,(hl)", "    inc hl", "    ld h,(hl)", "    ld l,a", "    call AMY_SAMPLE_VOICE_START"]);
    } catch (error) {
      return failure(error.message);
    }
  }

  function finish() {
    const used = new Set();
    for (const { data, symbol, stages, dynamic } of lines.values()) {
      if (dynamic) fixedData.push(symbol + ":", "    dw " + [...stages].sort().map((stage) => symbol + "_" + stage).join(","));
      for (const stage of stages) {
        fixedData.push(symbol + "_" + stage + ":", "    db " + (stage === 4 ? 2 : 0));
        for (const event of data) {
          used.add(event.clip);
          for (const { start, length, delay, gap } of clipSegments(bank.clips[event.clip], event, stage)) {
            fixedData.push("    dw AMY_SAMPLE_VOICE_CLIP_" + event.clip + "+" + start + "," + length,
              "    db " + delay + "," + gap);
          }
        }
        fixedData.push("    dw 0");
      }
    }
    for (const index of used) {
      fixedData.push("AMY_SAMPLE_VOICE_CLIP_" + index + ":");
      const { bytes } = bank.clips[index];
      for (let offset = 0; offset < bytes.length; offset += 16) {
        fixedData.push("    db " + bytes.slice(offset, offset + 16).join(","));
      }
    }
  }
  return { declare, say, finish };
}
