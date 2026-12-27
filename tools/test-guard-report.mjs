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
  assert.equal(helper("AMY_RELEASE_VDP_GUARD"), 16, "helper sizes come from the linked symbols");
  assert.equal(helper("AMY_VRAM_SET_WRITE_ADDR"), 15);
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

  // The additions of the repairs and machine-level series are in the report, with their measured
  // costs: the guarded interrupt-off write in front of a mode statement (3 bytes, 207 cycles),
  // the guarded vdp register (11 cycles; register 1: 16 bytes for the run-time test, raw form
  // offered), and what happens to a VBlank that arrives inside a marker.
  const stageOne = (hook) => `u8 V = 1\n${hook ? "on vblank Hook\n" : ""}text screen\nscreen on\nTop:\n  wait\n  Redraw\n  wait\n  Redraw\n  goto Top\nsub Redraw:\n  vdp register 7 = $F4\n  vdp register 1 = $E2\n  mode 2 screen\n  nmi on\n  vpoke vram.name + 5, V\n  nmi off\n  put char 65 at 3,3\n  nmi on\nend sub\n${hook ? "sub Hook:\n  V = V + 1\nend sub\n" : ""}`;
  const stageJson = join(temp.dir, "stage-one.json");
  const stageBuilt = build(temp.dir, "stage-one", stageOne(false), { extraArgs: ["--guard-report", "--guard-report-json", stageJson] });
  const stageReport = JSON.parse(readFileSync(stageJson, "utf8"));
  const stageLine = (text) => stageReport.lines.find((entry) => entry.statement === text)?.guards || [];
  const modeGuard = stageLine("mode 2 screen").find((guard) => guard.routine === "AMY_DISABLE_NMI");
  assert.deepEqual([modeGuard?.kind, modeGuard?.siteBytes, modeGuard?.cycles, modeGuard?.raw], ["register", 3, 207, null], JSON.stringify(stageLine("mode 2 screen")));
  assert.match(modeGuard.instead, /guard off/);
  const reg7 = stageLine("vdp register 7 = $F4")[0];
  assert.deepEqual([reg7?.routine, reg7?.siteBytes, reg7?.cycles, reg7?.raw], ["AMY_VDP_WRITE_REG", 0, 11, "raw vdp register 7 = $F4"]);
  const reg1 = stageLine("vdp register 1 = $E2")[0];
  assert.deepEqual([reg1?.routine, reg1?.siteBytes, reg1?.raw], ["AMY_VDP_WRITE_REG", 16, "raw vdp register 1 = $E2"]);
  assert.equal(stageReport.lines.some((entry) => entry.statement === "nmi off" && entry.guards.some((guard) => guard.routine === "AMY_DISABLE_NMI")), false, "nmi off is the statement's own work, not a guard");
  assert.equal(stageReport.lines.some((entry) => entry.statement === "put char 65 at 3,3" && entry.guards.some((guard) => guard.kind === "wrapper")), false);
  assert.equal(stageReport.deferredFrame, "served");
  assert.match(stageBuilt.output, /a VBlank that arrives inside a marker is served when the marker is released/);
  assert.equal(stageReport.helpers.find((helper) => helper.name === "AMY_RELEASE_VDP_GUARD")?.bytes, 16, "the release routine with the deferred frame service is 16 bytes");
  // The sizes the report reads from the symbols are the ones in the listing.
  assert.match(stageBuilt.asm, /AMY_RELEASE_VDP_GUARD:[\s\S]{0,260}jp Nmi/);
  const hookJson = join(temp.dir, "stage-one-hook.json");
  const hookBuilt = build(temp.dir, "stage-one-hook", stageOne(true), { extraArgs: ["--guard-report", "--guard-report-json", hookJson] });
  assert.equal(JSON.parse(readFileSync(hookJson, "utf8")).deferredFrame, "skipped");
  assert.match(hookBuilt.output, /only acknowledged: this program has an on vblank sub or 120 colours/);
  // Taking the raw forms and a guard off region removes every one of them.
  const openJson = join(temp.dir, "stage-one-open.json");
  build(temp.dir, "stage-one-open", stageOne(false).replace("sub Redraw:\n", "sub Redraw:\n  guard off\n"), { extraArgs: ["--guard-report-json", openJson] });
  assert.deepEqual(JSON.parse(readFileSync(openJson, "utf8")).lines.filter((entry) => entry.guards.some((guard) => guard.guard)).map((entry) => entry.statement), ["wait", "wait"]);

  // A program with nothing guarded says so.
  const none = build(temp.dir, "none", 'text screen\nprint at 1,1, "HI"\nL:\ngoto L\n'.replace("print", "raw print"), { extraArgs: ["--guard-report"] });
  assert.match(none.output, /none: no statement of this program is guarded/);
  console.log(`test-guard-report: OK (${report.totals.guardedStatements} guarded statements, ${report.totals.siteBytes} bytes at the sites; all raw: ROM ${plain.rom.length} -> ${rawBuilt.rom.length})`);
} finally {
  temp.cleanup();
}
