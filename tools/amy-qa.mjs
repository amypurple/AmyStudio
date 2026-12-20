#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const profiles = ["off", "safe", "balanced", "aggressive", "experimental"];
const representativeExamples = [
  "toolchain-benchmark-hello",
  "toolchain-benchmark-warrior-bitmap",
  "toolchain-benchmark-controller",
  "toolchain-benchmark-sprite-metasprite",
  "toolchain-benchmark-state-update",
  "toolchain-benchmark-tile-animation",
  "amy-2d-array-selftest",
  "amy-wide-array-selftest",
  "amy-record-array-safety-selftest",
  "amy-bcd-selftest",
  "amy-fixed32-selftest",
  "amy-float-muldiv-lab",
  "amy-overlay-layout-selftest",
  "megacart-bank-demo",
  "mickey-120-color-picture",
  "picture-show-120c",
  "commando-tiny-music-box",
  "brinquitos-tiny-music-demo",
  "msx-forest-zx0-benchmark",
  "title-screens-zx0-slideshow",
  "amy-chess",
  "pitdemons",
  "caverns",
  "laser-chess",
  "the-stacks",
  "skydiver",
  "oil-tycoon",
  "martian-prisoner",
  "omicron",
  "treasure-diver",
  "adam-eos-filesystem-demo",
  "adam-os7-eos-hybrid-storage",
  "where-on-earth-adam",
  "adam-multifile-adventure-demo",
  "timelost-adam-anthology-lab"
];
const quickTests = [
  "test-computed-word-compare-rom.mjs",
  "test-shift16-constant-rom.mjs",
  "test-nmi-enable-preserves-pending-vblank.mjs",
  "test-assembler-backward-org.mjs",
  "test-assembler-suffix-h-symbols.mjs",
  "test-assembler-parenthesized-ld-expression.mjs",
  "test-vdp-guard-release-race.mjs",
  "test-sprite-update-nmi-guard.mjs",
  "test-expression-fail-closed.mjs",
  "test-function-goto-return-boundary.mjs",
  "test-120-color-runtime.mjs",
  "test-data-table-runtime.mjs",
  "test-array-store-layout-rom.mjs",
  "test-semantic-optimization-equivalence.mjs",
  "test-branch-tail-factoring.mjs",
  "test-unsigned-compare-elseif-optimization.mjs",
  "test-put-frame-coordinate-index-reuse.mjs",
  "test-optimizer-effect-barriers.mjs",
  "test-fujinet-optimizer-profiles.mjs",
  "test-fujinet-cartridge-image.mjs",
  "test-user-routine-clobber-inference.mjs",
  "test-call-asm-abi-rom.mjs",
  "test-leading-inline-asm-runtime.mjs",
  "test-user-asm-optimizer-opacity.mjs",
  "test-user-asm-relax.mjs",
  "test-user-asm-jr-final-legalization.mjs",
  "test-asm-comment-capability-inference.mjs",
  "test-asm-semicolon-literal.mjs",
  "test-inline-asm-cli-diagnostic.mjs",
  "test-inline-asm-duplicate-label-diagnostic.mjs",
  "test-zombie-r12-regressions.mjs",
  "test-display-off-quiet-codegen.mjs",
  "test-megacart-cli-runtime.mjs",
  "test-megacart-cli-project-runtime.mjs",
  "test-megacart-cli-diagnostic.mjs",
  "test-fujinet-target.mjs",
  "test-fujinet-appbank.mjs",
  "test-fujinet-appbank-cli-runtime.mjs",
  "test-gearcoleco-fujinet.mjs",
  "test-fujinet-test-server.mjs",
  "test-fujinet-scripted-runtime.mjs",
  "test-overlay-layout-rom.mjs",
  "test-sprite-count-init-runtime.mjs",
  "test-optimizer-indexed-immediate-a-liveness.mjs",
  "test-optimizer-indexed-inc-dec-liveness.mjs",
  "test-unsigned-byte-zero-bound-codegen.mjs",
  "test-optimizer-djnz-reachability.mjs",
  "test-megalz-codec.mjs",
  "test-megalz-vram-rom.mjs",
  "test-exomizer2-codec.mjs",
  "test-exomizer2-vram-rom.mjs",
  "test-upkr-vram-rom.mjs",
  "test-state-update-benchmark.mjs",
  "test-state-update-record-ix-benchmark.mjs",
  "test-internal-compiler-single-pass.mjs"
];

function fail(message) {
  console.error(message);
  process.exit(2);
}

function run(args) {
  console.log(`\n> node ${args.join(" ")}`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function valueAfter(name, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || "") : fallback;
}

function readReport(path) {
  const report = JSON.parse(readFileSync(resolve(root, path), "utf8"));
  if (report.kind !== "amy-qa-measurement" || !report.profiles) fail(`Invalid Amy QA report: ${path}`);
  return report;
}

function ramBytes(row) {
  return Number(row?.ramUsage?.usedBytes || 0) + Number(row?.ramUsage?.staticAbi?.totalBytes || 0);
}

function measure() {
  const output = resolve(root, valueAfter("--output", "build/amy-qa-measurement.json"));
  const selected = valueAfter("--profiles", profiles.join(",")).split(",").map((item) => item.trim()).filter(Boolean);
  for (const profile of selected) if (!profiles.includes(profile)) fail(`Unknown optimization profile: ${profile}`);
  mkdirSync(dirname(output), { recursive: true });
  const measured = {};
  for (const profile of selected) {
    const audit = resolve(dirname(output), `.amy-qa-${profile}.json`);
    run(["tools/check-examples.mjs", "--assemble", "--optimization", profile, "--audit-json", audit]);
    const raw = JSON.parse(readFileSync(audit, "utf8"));
    measured[profile] = raw.examples.map(({ id, ok, romBytes, ramUsage, optimizedAsmSha256 }) => ({
      id, ok, romBytes, ramUsage, optimizedAsmSha256
    }));
  }
  writeFileSync(output, `${JSON.stringify({ kind: "amy-qa-measurement", version: 1, profiles: measured }, null, 2)}\n`);
  console.log(`\nDeterministic measurement: ${output}`);
}

function compare() {
  const beforePath = valueAfter("--before");
  const afterPath = valueAfter("--after");
  if (!beforePath || !afterPath) fail("compare requires --before and --after.");
  const before = readReport(beforePath);
  const after = readReport(afterPath);
  let grew = false;
  for (const profile of profiles) {
    if (!before.profiles[profile] || !after.profiles[profile]) continue;
    const oldRows = new Map(before.profiles[profile].map((row) => [row.id, row]));
    const newRows = new Map(after.profiles[profile].map((row) => [row.id, row]));
    const oldTotal = [...oldRows.values()].reduce((sum, row) => sum + row.romBytes, 0);
    const newTotal = [...newRows.values()].reduce((sum, row) => sum + row.romBytes, 0);
    const changed = [...newRows.values()].filter((row) => oldRows.get(row.id)?.optimizedAsmSha256 !== row.optimizedAsmSha256).length;
    const growth = [...newRows.values()].filter((row) => oldRows.has(row.id) && row.romBytes > oldRows.get(row.id).romBytes);
    const ramChanged = [...newRows.values()].filter((row) => oldRows.has(row.id) && ramBytes(row) !== ramBytes(oldRows.get(row.id)));
    const added = [...newRows.keys()].filter((id) => !oldRows.has(id));
    const removed = [...oldRows.keys()].filter((id) => !newRows.has(id));
    grew ||= growth.length > 0;
    console.log(`${profile.padEnd(12)} ${String(newTotal - oldTotal).padStart(7)} bytes; ${changed} ASM; ${ramChanged.length} RAM; ${growth.length} ROMs grew; +${added.length}/-${removed.length} examples`);
    for (const row of growth.slice(0, 10)) console.log(`  +${row.romBytes - oldRows.get(row.id).romBytes} ${row.id}`);
    for (const row of ramChanged.slice(0, 10)) console.log(`  RAM ${ramBytes(oldRows.get(row.id))} -> ${ramBytes(row)} ${row.id}`);
  }
  if (process.argv.includes("--require-no-growth") && grew) process.exit(1);
}

const command = process.argv[2] || "help";
if (command === "quick") {
  run([
    "tools/check-examples.mjs",
    "--assemble",
    "--optimization", "balanced",
    "--only", representativeExamples.join(",")
  ]);
  run(["tools/amy-feature-matrix.mjs", "--only", quickTests.join(",")]);
} else if (command === "full") {
  run(["tools/amy-feature-matrix.mjs", "--full"]);
} else if (command === "runtime") {
  run(["tools/run-rom-tests.mjs", "--optimization", valueAfter("--profile", "balanced")]);
} else if (command === "measure") {
  measure();
} else if (command === "compare") {
  compare();
} else if (command === "help") {
  console.log(`Amy deterministic QA\n\n  node tools/amy-qa.mjs quick\n  node tools/amy-qa.mjs full\n  node tools/amy-qa.mjs runtime [--profile balanced]\n  node tools/amy-qa.mjs measure [--profiles balanced,aggressive] [--output build/before.json]\n  node tools/amy-qa.mjs compare --before build/before.json --after build/after.json [--require-no-growth]`);
} else {
  fail(`Unknown Amy QA command: ${command}`);
}
