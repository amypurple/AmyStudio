// Cycle counts for the measured GearColeco OS7 paths (display/NMI off).
// Per-command costs include Z80 opcode-fetch waits and the last iteration.
export function estimateMdkRleDecodeCycles(packed) {
  let i = 0;
  let outputBytes = 0;
  let direct = 168;
  let ram = 75;
  while (i < packed.length) {
    const control = packed[i++];
    if (control === 0xff) {
      if (i !== packed.length) throw new Error("Unexpected bytes after MDK-RLE terminator");
      const upload = outputBytes > 0 && outputBytes <= 6144 ? estimateOs7VramUploadCycles(outputBytes) : null;
      return { outputBytes, direct, ram, upload, ramUpload: upload === null ? null : ram + upload };
    }
    const count = (control & 0x7f) + 1;
    const repeat = Boolean(control & 0x80);
    i += repeat ? 1 : count;
    if (i > packed.length) throw new Error("Truncated MDK-RLE run");
    outputBytes += count;
    direct += repeat ? 88 + 33 * count : 56 + 37 * count;
    ram += repeat ? 88 + 29 * count : 78 + 23 * count;
  }
  throw new Error("Missing MDK-RLE terminator");
}

// OS7 WRITE_VRAM through Amy's wrapper, including the benchmark call setup.
export function estimateOs7VramUploadCycles(bytes) {
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > 6144) throw new RangeError("Expected 1 to 6144 upload bytes");
  return 228 + 39 * bytes + 29 * Math.ceil(bytes / 256) + (bytes % 256 ? 16 : 0);
}
