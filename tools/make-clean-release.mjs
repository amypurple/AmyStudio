#!/usr/bin/env node
// Lists (default) or copies (--out <dir>) the files that belong in a public
// Amy Studio release, and reports what is left out and why. It never deletes
// anything from the working tree.
//
//   node tools/make-clean-release.mjs              report only
//   node tools/make-clean-release.mjs --out ../AmyStudio-release
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const outIndex = process.argv.indexOf("--out");
const outDir = outIndex > 0 ? path.resolve(process.argv[outIndex + 1] || "") : "";
if (outIndex > 0 && (!process.argv[outIndex + 1] || outDir === root || outDir.startsWith(root + path.sep))) {
  console.error("--out needs a directory outside the Studio folder.");
  process.exit(2);
}

// First matching rule wins. `keepLatest` keeps only the newest matching file.
const RULES = [
  { reason: "firmware (copyrighted; users supply their own)", test: (file) => /^studio\/bios\/.+\.(rom|bin|col)$/i.test(file) },
  { reason: "build output and audit evidence", test: (file) => /^(build|artifacts|\.tmp|tmp|\.server)\//.test(file) },
  { reason: "installed npm packages (restore with npm ci)", test: (file) => file.includes("/node_modules/") },
  { reason: "VS Code extension build output", test: (file) => /^tools\/vscode-amy-studio\/(dist|build)\//.test(file) },
  { reason: "superseded VS Code extension packages", keepLatest: true, test: (file) => /^downloads\/amy-studio-vscode-[\d.]+\.vsix$/.test(file) },
  { reason: "version control data", test: (file) => /^\.git\//.test(file) },
  { reason: "editor and OS leftovers", test: (file) => /(^|\/)(Thumbs\.db|\.DS_Store)$|~$|\.(bak|orig|tmp|log)$/i.test(file) }
];

function walk(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(path.relative(root, full).split(path.sep).join("/"));
  }
  return files;
}

const versionKey = (file) => file.match(/[\d.]+(?=\.vsix$)/)[0].split(".").map(Number);
const compareVersions = (a, b) => {
  const left = versionKey(a); const right = versionKey(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) - (right[index] || 0);
  }
  return 0;
};

const files = walk(root);
const kept = [];
const dropped = new Map();
for (const rule of RULES) {
  if (!rule.keepLatest) continue;
  const matches = files.filter(rule.test).sort(compareVersions);
  rule.latest = matches[matches.length - 1];
}
for (const file of files) {
  const rule = RULES.find((candidate) => candidate.test(file) && !(candidate.keepLatest && candidate.latest === file));
  const size = fs.statSync(path.join(root, file)).size;
  if (!rule) { kept.push({ file, size }); continue; }
  const bucket = dropped.get(rule.reason) || { count: 0, size: 0 };
  bucket.count += 1; bucket.size += size;
  dropped.set(rule.reason, bucket);
}

const megabytes = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const keptSize = kept.reduce((sum, entry) => sum + entry.size, 0);
console.log(`Release keeps ${kept.length} files, ${megabytes(keptSize)}.`);
for (const [reason, bucket] of dropped) console.log(`Leaves out ${String(bucket.count).padStart(6)} files, ${megabytes(bucket.size).padStart(9)}: ${reason}`);

if (outDir) {
  for (const { file } of kept) {
    const target = path.join(outDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  console.log(`Copied the release to ${outDir}`);
}
