#!/usr/bin/env node
// `upload picture` (and `show picture`, banked uploads, `play dsound`, `play tripcm`) used an
// inline copy of the VRAM wrapper that kept NO_NMI set and read the VDP status after re-enabling
// the interrupt. A VBlank that became pending during the upload was therefore acknowledged with
// no frame service, although the manual says Amy leaves the latch intact so that one NMI is
// delivered. The statements now use AMY_VRAM_BEGIN / AMY_VRAM_END.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileAmy, loadSymbols, bootRom, runTo } from "./nmi-race-support.mjs";

const temp = mkdtempSync(join(tmpdir(), "amy-upload-picture-"));
try {
  const pattern = new Uint8Array(6144).map((_, index) => (index * 7 + 3) & 255);
  const color = new Uint8Array(6144).map((_, index) => (index * 5 + 1) & 255);
  writeFileSync(join(temp, "pic.pattern.bin"), pattern);
  writeFileSync(join(temp, "pic.color.bin"), color);
  writeFileSync(join(temp, "pic.alexis"), `picture Pic:
  pattern from "@project/pic.pattern.bin"
  color from "@project/pic.color.bin"
end picture
u8 Ticks = 0
on vblank Tick
picture screen
screen on
Again:
wait
Ticks = 0
upload picture Pic
asm {
PicDone:
}
goto Again

sub Tick:
  Ticks += 1
end sub
`);
  compileAmy(join(temp, "pic.alexis"), join(temp, "pic.rom"), join(temp, "pic.sym"), { extraArgs: ["--project-dir", temp, "--asm", join(temp, "pic.asm")] });
  const listing = readFileSync(join(temp, "pic.asm"), "utf8");
  const site = listing.slice(listing.indexOf("AMY_ULBL_Again:"), listing.indexOf("PicDone:"));
  assert.match(site, /call AMY_VRAM_BEGIN[\s\S]*call AMY_VRAM_END/, "upload picture must use the managed wrapper");
  assert.doesNotMatch(site, /READ_REGISTER|\(NO_NMI\)/, "upload picture must not read the VDP status or hold NO_NMI");
  const symbols = loadSymbols(join(temp, "pic.sym"));
  const core = await bootRom(new Uint8Array(readFileSync(join(temp, "pic.rom"))));
  try {
    for (let pass = 0; pass < 3; pass += 1) {
      assert.ok(runTo(core, symbols.PicDone, 120), "upload did not finish");
      assert.equal(core.readRam(symbols.AMY_UVAR_Ticks, 1)[0], 1, `pass ${pass}: the VBlank pending at the end of the upload was not served`);
    }
    assert.deepEqual([...core.readVram(0x0000, 6144)], [...pattern], "pattern table differs from the picture");
    assert.deepEqual([...core.readVram(0x2000, 6144)], [...color], "colour table differs from the picture");
  } finally {
    core.destroy();
  }
  console.log("upload picture pending VBlank: PASS (managed wrapper, pending VBlank served, picture intact)");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
