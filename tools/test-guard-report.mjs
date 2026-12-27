// --guard-report: per source line, the protection the compiler inserted, its cost and the raw form.
//
// Checks the JSON form (kinds per line, totals, helper sizes from the symbols), the listing
// comments, that the report changes no ROM byte in any profile, and that every raw form the
// report suggests compiles and removes the protection it was suggested for.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requireBios, makeTemp, build, PROFILES } from "./raw-form-test-support.mjs";

if (!requireBios("test-guard-report")) process.exit(0);
const temp = makeTemp("amy-guard-report");
const lines = [
  "data Row32 bytes 64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95",
  "u8 V = 65",
  "u16 N = 8",
  "text screen",
  "screen on",
  "nmi off",
  'print at 1,1, "LOADING"',                       // 7: NMI off, display on: OS7 route, no guard
  "nmi on",
  "L:",
  "wait",                                          // 10
  "copy Row32 count 32 to vram.name + 64",         // 11: wrapper
  "copy Row32 count N to vram.name + 96",          // 12: wrapper + zero-count test
  "vpoke vram.name + 5, V",                        // 13: marker
  "put char 65 at 3,7",                            // 14: marker
  "print at 1,9, V",                               // 15: marker
  "update sprites",                                // 16: marker
  "backdrop 4",                                    // 17: guarded register write
  "raw copy Row32 count 32 to vram.name + 128",    // 18: nothing
  "goto L"
];
const source = `${lines.join("\n")}\n`;

try {
  const jsonPath = join(temp.dir, "report.json");
  const reported = build(temp.dir, "reported", source, { extraArgs: ["--guard-report", "--guard-report-json", jsonPath] });
  const report = JSON.parse(readFileSync(jsonPath, "utf8"));
  assert.equal(report.format, "amy-guard-report-v1");
  const byLine = new Map(report.lines.map((entry) => [entry.line, entry]));
  const kinds = (line) => (byLine.get(line)?.guards || []).map((guard) => guard.kind).join(",");
  assert.equal(kinds(7), "os7-route", "print inside nmi off with the display on: no guard, OS7 route listed");
  assert.equal(byLine.get(7).guards[0].guard, false);
  assert.equal(kinds(10), "wait");
  assert.equal(kinds(11), "wrapper");
  assert.equal(kinds(12), "wrapper,zero-count");
  assert.equal(kinds(13), "marker");
  assert.equal(kinds(14), "marker");
  assert.equal(kinds(15), "marker");
  assert.equal(kinds(16), "marker");
  assert.equal(kinds(17), "register");
  assert.equal(byLine.has(18), false, "a raw statement has nothing to report");
  assert.equal(byLine.get(11).guards[0].siteBytes, 6);
  assert.equal(byLine.get(11).guards[0].cycles, 503);
  assert.equal(byLine.get(11).guards[0].raw, "raw copy Row32 count 32 to vram.name + 64");
  assert.equal(byLine.get(17).guards[0].raw, null, "a register write has no raw form");
  assert.equal(report.totals.guardedStatements, 8);
  assert.equal(report.totals.siteBytes, 6 + 4 + 5, "one shared wrapper, the zero-count test, the wait");
  const helper = (name) => report.helpers.find((entry) => entry.name === name)?.bytes;
  assert.equal(helper("AMY_RELEASE_VDP_GUARD"), 22, "helper sizes come from the linked symbols");
  assert.equal(helper("AMY_VRAM_SET_WRITE_ADDR"), 16);
  assert.deepEqual(report.nmiMarkerTest, { bytes: 14, cyclesPerFrame: 35, ramBytes: 1 });
  assert.match(reported.output, /line 11: copy Row32 count 32 to vram\.name \+ 64\n\s+wrapper: managed VRAM wrapper/, "console form");
  assert.match(reported.output, /-> raw copy Row32 count 32 to vram\.name \+ 64/);

  // Listing comments, right above the protected statement.
  assert.match(reported.asm, /; amy guard: line 11: managed VRAM wrapper[^\n]*Without it: raw copy Row32 count 32 to vram\.name \+ 64\n\s*call AMY_VRAM_BEGIN/, "comment above the wrapper");
  assert.match(reported.asm, /; amy guard: line 12: managed VRAM wrapper/, "the second copy keeps its comment although its wrapper calls were merged away");
  assert.match(reported.asm, /; amy guard: line 13: \$701F marker inside the routine[^\n]*\n[\s\S]{0,120}call AMY_VPOKE/, "comment above the vpoke");
  const plain = build(temp.dir, "reported", source);   // same file name: the listing header quotes it
  assert.equal(/; amy guard:/.test(plain.asm), false, "no comment without --guard-report");

  // The report never changes a ROM byte, and the commented listing is the plain listing plus
  // comment lines (a comment between two instructions would keep a peephole from pairing them:
  // here the END/BEGIN pair between the two copies is dropped in both builds).
  assert.equal(reported.asm.split("\n").filter((line) => !line.startsWith("; amy guard:")).join("\n"), plain.asm, "the listing only gains comment lines");
  assert.equal((plain.asm.match(/call AMY_VRAM_BEGIN/g) || []).length, 1, "the two adjacent copies share one wrapper");
  assert.equal(report.totals.mergedWrappers, 1, "the report counts the shared wrapper once");
  for (const profile of PROFILES) {
    const withReport = build(temp.dir, "with", source, { profile, extraArgs: ["--guard-report"] });
    const without = build(temp.dir, "without", source, { profile });
    assert.equal(Buffer.compare(Buffer.from(withReport.rom), Buffer.from(without.rom)), 0, `${profile}: same ROM with and without --guard-report`);
  }

  // Every suggested raw form compiles and leaves nothing to report on its line.
  const suggested = report.lines.filter((entry) => entry.guards.some((guard) => guard.raw));
  assert.equal(suggested.length, 7);
  const rewritten = [...lines];
  for (const entry of suggested) rewritten[entry.line - 1] = entry.guards.find((guard) => guard.raw).raw;
  const rawJson = join(temp.dir, "raw.json");
  const rawBuilt = build(temp.dir, "all-raw", `${rewritten.join("\n")}\n`, { extraArgs: ["--guard-report-json", rawJson] });
  const rawReport = JSON.parse(readFileSync(rawJson, "utf8"));
  assert.deepEqual(rawReport.lines.map((entry) => entry.line), [10, 17], "after taking every suggestion only the wait and the register write remain");
  assert.equal(/AMY_VRAM_BEGIN|AMY_VPOKE\b|AMY_PUT_AT_NMI/.test(rawBuilt.asm), false);
  assert.ok(rawBuilt.rom.length < plain.rom.length, `ROM ${plain.rom.length} -> ${rawBuilt.rom.length} bytes`);

  // A program with nothing guarded says so.
  const none = build(temp.dir, "none", 'text screen\nprint at 1,1, "HI"\nL:\ngoto L\n'.replace("print", "raw print"), { extraArgs: ["--guard-report"] });
  assert.match(none.output, /none: no statement of this program is guarded/);
  console.log(`test-guard-report: OK (${report.totals.guardedStatements} guarded statements, ${report.totals.siteBytes} bytes at the sites; all raw: ROM ${plain.rom.length} -> ${rawBuilt.rom.length})`);
} finally {
  temp.cleanup();
}
