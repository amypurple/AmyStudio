import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { decodeTinySoundSource, describeTinySoundCommand, insertTinySoundByteAfter, readTinySoundLabel, removeTinySoundByte, replaceTinySoundByte, resizeTinySoundNoteSteps, tinyDecoratedNoteCode, tinyInstrumentEnvelope, tinyNoteChoices, tinyNoteHasArpeggio, tinyNoteHasVibrato, tinyNoteIndex, tinyNotePeriodAtFrame, tinyPlainNoteCode, tinySpecialNoteEvent } from "../studio/core/colecoTinySound.js";
import { inspectSoundTableSource } from "../studio/core/soundTableInspector.js";

const fixture = `
TinyTable:
    dw brinquitos_music_gladiators_ch1,$702B
    dw brinquitos_music_gladiators_ch2,$7035
    dw brinquitos_jump_sfx,$703F
brinquitos_music_gladiators_ch1:
    db $44
    dw sndtiny_1
    db $08,$02,$60,$19,$22,$1F,$00,$1E,$01,$FF
brinquitos_music_gladiators_ch2:
    db $84
    dw sndtiny_2
    db $08,$02,$80,$19,$22,$13,$00,$12,$01,$FF
brinquitos_jump_sfx:
    db $40,$6B,$00,$02,$50
`;
let source = fixture;
try {
  source = await readFile(new URL("../examples/generated/brinquitos-tiny-music.asm", import.meta.url), "utf8");
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
const raw = readTinySoundLabel(source, "brinquitos_music_gladiators_ch1");
assert.equal(raw.channel, 1);
assert.equal(raw.handler, "sndtiny_1");

const decoded = decodeTinySoundSource(source, "brinquitos_music_gladiators_ch1");
assert.equal(decoded.tempo, 8);
assert.equal(decoded.commands[0].type, "instrument");
assert.equal(decoded.commands[1].type, "note");
assert.equal(decoded.commands.at(-1).type, "loop");
assert.equal(decoded.loop, true);
assert.ok(decoded.previewEvents.length >= 2);
assert.ok(decoded.previewEvents.every((event, index, events) => index === 0 || event.startFrame >= events[index - 1].startFrame));
assert.ok(decoded.commands.every((command) => Number.isInteger(command.startFrame)));
assert.equal(decoded.commands.at(-1).startFrame, decoded.totalFrames);
assert.match(describeTinySoundCommand(decoded.commands[1]), /Hz/);
assert.equal(tinyNoteIndex(0x1f), 55, "ordinary note follows the runtime's code-minus-four indexing");
assert.equal(tinyNoteIndex(0x3c), 113, "the highest supported plain note uses the extended table");
assert.equal(tinyNoteIndex(0x84), 1, "vibrato leaves the base pitch index intact");
assert.equal(tinyNoteHasArpeggio(0x40), false);
assert.equal(tinyNoteHasArpeggio(0x44), true);
assert.equal(tinyNoteHasArpeggio(0x80), true);
assert.equal(tinyNoteHasVibrato(0x84), true);
assert.equal(tinyNoteHasVibrato(0x44), false);
assert.equal(tinyPlainNoteCode(0xdf), 0x1f);
assert.equal(tinyDecoratedNoteCode(0x1f, { arpeggio: true, vibrato: true }), 0xdf);
assert.deepEqual(tinyInstrumentEnvelope([0x00, 0x33, 0x22]), {
  step: 3, count: 3, firstLength: 2, stepLength: 2
});
const envelope = decodeTinySoundSource(`Envelope:\n db $44\n dw sndtiny_1\n db $08,$02,$00,$33,$22,$1F,$00,$01,$FF`, "Envelope");
assert.equal(envelope.previewEvents[0].length, 16, "sustain extends the note and its envelope");
assert.deepEqual(envelope.previewEvents[0].volumeSweep, { step: 3, count: 3, firstLength: 2, stepLength: 2 });
const drum = decodeTinySoundSource(`Drum:\n db $44\n dw sndtiny_1\n db $08,$FE,$01,$FF`, "Drum");
assert.deepEqual(drum.previewEvents[0], {
  type: "frequency-volume-sweep", channel: 1, period: 0x015f, attenuation: 1, length: 8, durationFrames: 8, startFrame: 0,
  frequencySweep: { step: 0x30, firstLength: 1, stepLength: 1 },
  volumeSweep: { step: 1, count: 13, firstLength: 2, stepLength: 2 }
}, "$FE is a descending tone with decay on the Tiny voice channel, not noise");

const special = decodeTinySoundSource(`Special:\n db $44\n dw sndtiny_1\n db $08,$03,$10,$20,$31,$40,$50,$60,$70,$01,$FF`, "Special");
assert.equal(special.commands[0].type, "special-note");
assert.equal(special.commands[0].frames, 8, "$03 lasts for the stream tempo, not its third register byte");
assert.equal(special.commands[1].startFrame, 8);
assert.deepEqual(tinySpecialNoteEvent([0x10,0x20,0x04,0x21,0x02,0x13,0x22], 8, 1), {
  type: "volume-sweep", channel: 1, period: 0x10, attenuation: 2, length: 8, durationFrames: 8,
  frequencyFrames: [{ frame: 1, period: 0x12 }, { frame: 3, period: 0x14 }, { frame: 5, period: 0x16 }],
  volumeSweep: { step: 1, count: 3, firstLength: 2, stepLength: 2 }
}, "$03 models the BIOS twang counters, signed period offset, and attenuation sweep");
assert.deepEqual(tinySpecialNoteEvent([0x20,0x10,0x02,0x11,0xFE,0x00,0x00], 6, 2).frequencyFrames, [
  { frame: 1, period: 0x1e }
], "$03 sign-extends a negative twang and stops after the IX+5 counter expires");

const noBoundaryArpeggio = decodeTinySoundSource(`NoArp:\n db $44\n dw sndtiny_1\n db $08,$40,$01,$FF`, "NoArp");
assert.deepEqual(noBoundaryArpeggio.commands.map((command) => command.type), ["note", "silence", "loop"]);
const boundaryArpeggio = decodeTinySoundSource(`Arp:\n db $44\n dw sndtiny_1\n db $08,$80,$10,$01,$FF`, "Arp");
assert.deepEqual(boundaryArpeggio.commands.map((command) => command.type), ["note", "silence", "loop"]);
assert.equal(boundaryArpeggio.commands[0].arpeggioCode, 0x10);
assert.deepEqual(boundaryArpeggio.previewEvents[0].frequencyFrames.slice(0, 4).map((point) => point.period), [
  boundaryArpeggio.previewEvents[0].period,
  tinyNoteChoices().find((choice) => choice.code === 0x10).period,
  boundaryArpeggio.previewEvents[0].period,
  tinyNoteChoices().find((choice) => choice.code === 0x10).period
]);
const vibrato = decodeTinySoundSource(`Vibrato:\n db $44\n dw sndtiny_1\n db $08,$9F,$01,$FF`, "Vibrato");
assert.equal(vibrato.commands[0].vibrato, true);
assert.deepEqual(vibrato.previewEvents[0].frequencyFrames.map((point) => point.period),
  Array.from({ length: 8 }, (_, frame) => tinyNotePeriodAtFrame(0x9f, null, frame)),
  "vibrato follows the legacy runtime's global eight-phase pitch table");
const sustainedVibrato = decodeTinySoundSource(`SustainVibrato:\n db $44\n dw sndtiny_1\n db $04,$9F,$00,$FF`, "SustainVibrato");
assert.equal(sustainedVibrato.previewEvents[0].durationFrames, 8, "sustain extends the rendered event duration");
assert.equal(sustainedVibrato.previewEvents[0].frequencyFrames.length, 8, "vibrato continues through sustain");

const choices = tinyNoteChoices();
assert.equal(choices.length, 60);
assert.equal(choices[0].code, 4);
assert.equal(choices[0].period, 0x03f8);
const editedSource = replaceTinySoundByte(fixture, "brinquitos_music_gladiators_ch1", 5, 0x20);
assert.match(editedSource, /db \$08,\$02,\$60,\$19,\$22,\$20,\$00,\$1E,\$01,\$FF/);
const editedDecoded = decodeTinySoundSource(editedSource, "brinquitos_music_gladiators_ch1");
assert.equal(editedDecoded.commands[1].code, 0x20);
assert.equal(editedDecoded.previewEvents[0].period, tinyNoteChoices().find((choice) => choice.code === 0x20).period,
  "full-sequence playback data must use the edited pitch");
assert.notEqual(editedDecoded.previewEvents[0].period, decodeTinySoundSource(fixture, "brinquitos_music_gladiators_ch1").previewEvents[0].period,
  "edited playback must not retain the cached original pitch");
assert.equal(editedSource.replace("$20", "$1F"), fixture, "surgical edit preserves every unrelated source character");
assert.throws(() => replaceTinySoundByte(fixture, "brinquitos_music_gladiators_ch1", 999, 4), /was not found/);
let arpeggioSource = replaceTinySoundByte(fixture, "brinquitos_music_gladiators_ch1", 5, 0x5f);
arpeggioSource = insertTinySoundByteAfter(arpeggioSource, "brinquitos_music_gladiators_ch1", 5, 0x13);
assert.equal(decodeTinySoundSource(arpeggioSource, "brinquitos_music_gladiators_ch1").commands[1].arpeggioCode, 0x13,
  "the editor can structurally add an arpeggio byte");
arpeggioSource = replaceTinySoundByte(arpeggioSource, "brinquitos_music_gladiators_ch1", 5, 0x1f);
arpeggioSource = removeTinySoundByte(arpeggioSource, "brinquitos_music_gladiators_ch1", 6);
assert.equal(arpeggioSource, fixture, "removing an arpeggio restores the byte-exact original stream");

let duplicatedNoteSource = insertTinySoundByteAfter(fixture, "brinquitos_music_gladiators_ch1", 5, 0x1f);
assert.deepEqual(
  decodeTinySoundSource(duplicatedNoteSource, "brinquitos_music_gladiators_ch1").commands.slice(1, 3).map((command) => command.code),
  [0x1f, 0x1f],
  "a plain note can be duplicated as one source byte"
);
duplicatedNoteSource = removeTinySoundByte(duplicatedNoteSource, "brinquitos_music_gladiators_ch1", 6);
assert.equal(duplicatedNoteSource, fixture, "deleting the duplicated plain note restores the source byte-exactly");

let duplicatedArpeggioSource = replaceTinySoundByte(fixture, "brinquitos_music_gladiators_ch1", 5, 0x5f);
duplicatedArpeggioSource = insertTinySoundByteAfter(duplicatedArpeggioSource, "brinquitos_music_gladiators_ch1", 5, 0x13);
duplicatedArpeggioSource = insertTinySoundByteAfter(duplicatedArpeggioSource, "brinquitos_music_gladiators_ch1", 6, 0x5f);
duplicatedArpeggioSource = insertTinySoundByteAfter(duplicatedArpeggioSource, "brinquitos_music_gladiators_ch1", 7, 0x13);
const duplicatedArpeggioCommands = decodeTinySoundSource(duplicatedArpeggioSource, "brinquitos_music_gladiators_ch1").commands.slice(1, 3);
assert.deepEqual(duplicatedArpeggioCommands.map((command) => [command.code, command.arpeggioCode]), [[0x5f, 0x13], [0x5f, 0x13]],
  "duplicating an arpeggio preserves its two-byte command boundary");

const resizedPlainSource = resizeTinySoundNoteSteps(fixture, "brinquitos_music_gladiators_ch1", 4, 3);
const resizedPlain = decodeTinySoundSource(resizedPlainSource, "brinquitos_music_gladiators_ch1");
assert.deepEqual(resizedPlain.commands.slice(1, 5).map((command) => command.type), ["note", "sustain", "sustain", "note"],
  "resizing a note adds only contiguous Tiny Sound sustain commands");
assert.equal(resizedPlain.previewEvents[0].durationFrames, 24, "three steps render for three channel-tempo intervals");
assert.equal(resizeTinySoundNoteSteps(resizedPlainSource, "brinquitos_music_gladiators_ch1", 4, 2), fixture,
  "shrinking the note preserves its original sustain and restores the source byte-exactly");
const arpeggioRhythmSource = `ArpRhythm:\n db $44\n dw sndtiny_1\n db $08,$02,$60,$19,$22,$5F,$13,$00,$1E,$FF`;
const resizedArpeggioSource = resizeTinySoundNoteSteps(arpeggioRhythmSource, "ArpRhythm", 4, 3);
const resizedArpeggio = decodeTinySoundSource(resizedArpeggioSource, "ArpRhythm");
assert.equal(resizedArpeggio.commands[0 + 1].arpeggioCode, 0x13, "rhythm editing preserves the arpeggio operand");
assert.equal(resizedArpeggio.previewEvents[0].durationFrames, 24, "arpeggio playback extends across added sustains");
assert.throws(() => resizeTinySoundNoteSteps(fixture, "brinquitos_music_gladiators_ch1", 4, 0), /1\.\.64/);

let envelopeSource = replaceTinySoundByte(fixture, "brinquitos_music_gladiators_ch1", 2, 0x30);
envelopeSource = replaceTinySoundByte(envelopeSource, "brinquitos_music_gladiators_ch1", 3, 0x2f);
envelopeSource = replaceTinySoundByte(envelopeSource, "brinquitos_music_gladiators_ch1", 4, 0x04);
const envelopeDecoded = decodeTinySoundSource(envelopeSource, "brinquitos_music_gladiators_ch1");
assert.deepEqual(envelopeDecoded.commands[0].values, [0x30, 0x2f, 0x04], "the editor can replace all three instrument bytes");
assert.deepEqual(tinyInstrumentEnvelope(envelopeDecoded.commands[0].values), {
  step: 2,
  count: 15,
  firstLength: 4,
  stepLength: 16
});
assert.deepEqual(envelopeDecoded.previewEvents[0].volumeSweep, {
  step: 2,
  count: 15,
  firstLength: 4,
  stepLength: 16
}, "sequence playback must immediately use the edited envelope");

const inspected = inspectSoundTableSource(source);
const tinyEntry = inspected.tables[0].entries.find((entry) => entry.label === "brinquitos_music_gladiators_ch1");
const normalEntry = inspected.tables[0].entries.find((entry) => entry.label === "brinquitos_jump_sfx");
assert.equal(tinyEntry.stream.format, "tiny");
assert.equal(tinyEntry.stream.eventCount, decoded.commands.length);
assert.equal(normalEntry.stream.format, undefined);
assert.equal(inspected.diagnostics.length, 0);

assert.throws(() => decodeTinySoundSource("Bad:\n db $44\n dw sndtiny_1", "Bad"), /no tempo/);
assert.throws(() => readTinySoundLabel("Normal:\n db $40,$10", "Normal"), /not a SPECIAL-04/);

console.log("Coleco Tiny Sound inspector tests passed.");
