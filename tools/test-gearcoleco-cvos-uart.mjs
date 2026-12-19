import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { GearcolecoTestCore } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const output = mkdtempSync(resolve(tmpdir(), "amy-cvos-uart-"));
try {
  for (const [sample, expectations] of [
    ["uart-probe", {
      off: { Detected: 0 },
      disconnected: { Detected: 1, Carrier: 0, CanSend: 1, HasData: 0 },
      loopback: { Detected: 1, Carrier: 1, CanSend: 1, HasData: 0 },
    }],
    ["uart-loopback", {
      off: { Result: 2 },
      disconnected: { Result: 3 },
      loopback: { Result: 1, Received: 0xA5 },
    }],
  ]) {
    const rom = resolve(output, `${sample}.rom`);
    const symbols = resolve(output, `${sample}.sym`);
    execFileSync(process.execPath, ["tools/amyc.mjs", `studio/examples-src/cvos-link-${sample}.alexis`,
      "--hardware", "cvos-link-uart", "--output", rom, "--symbols", symbols], { cwd: root, stdio: "pipe" });
    const listing = readFileSync(symbols, "utf8");
    for (const [profile, expected] of Object.entries(expectations)) {
      const core = await GearcolecoTestCore.create({ seed: 0x43564F53 });
      try {
        core.setCvosUartProfile(profile);
        core.loadBios(readFileSync(resolve(root, "studio/bios/colecovision.rom")));
        core.loadRom(readFileSync(rom));
        for (let frame = 0; frame < 130; frame += 1) core.runFrame();
        for (const [symbol, value] of Object.entries(expected)) {
          const match = listing.match(new RegExp(`^AMY_UVAR_${symbol}:\\s+equ \\$([0-9A-F]+)$`, "mi"));
          assert.ok(match, `Missing ${symbol}`);
          assert.equal(core.readRam(Number.parseInt(match[1], 16), 1)[0], value, `${sample}/${profile}/${symbol}`);
        }
      } finally {
        core.destroy();
      }
    }
  }
  console.log("CVOS Link UART profiles: pass");
} finally {
  rmSync(output, { recursive: true, force: true });
}
