// AMYZ Fast benchmark wrappers and GearColeco M1 waits, not bare Z80 timings.
// Input is the canonical stream including its 15-byte width table.
export function estimateAmyzFast(packed) {
    if (!(packed instanceof Uint8Array) || packed.length < 16) throw new RangeError("Missing AMYZ table or stream");
    const widths = Array.from(packed.subarray(0, 15), (w) => w - 1);
    let base = 1;
    const bases = widths.map((w) => {
        if (w < 0 || w > 15 || base + 2 ** w > 65536) throw new RangeError("Invalid AMYZ bucket");
        const start = base;
        base += 2 ** w;
        return start;
    });
    const stats = { one: 1, bit: 0, offBit: 0, litTok: 0, litByte: 0, repTok: 0, newTok: 0, matchByte: 0, out: 0 };
    let ram = 71;
    // The optimized wrapper drops PUSH DE / POP DE around the table setup.
    let direct = 99;
    let cursor = 15;
    let remaining = 0;
    let buffer = 0;
    let distance = 1;
    const both = (cost) => {
        ram += cost;
        direct += cost;
    };
    const bit = (field = "bit") => {
        stats[field]++;
        if (remaining) both(18);
        else {
            if (cursor >= packed.length) throw new RangeError("Truncated AMYZ control bits");
            buffer = packed[cursor++];
            remaining = 8;
            both(33);
        }
        return (buffer >> --remaining) & 1;
    };
    const bits = (count) => {
        let value = 0;
        for (let i = 0; i < count; i++) value = 2 * value + bit("offBit");
        return value;
    };
    const gamma = () => {
        both(29); // CALL plus LD BC,1
        let value = 1;
        while (!bit()) {
            both(39); // untaken RET, two rotates and back edge
            value = 2 * value + bit();
            if (value > 6144) throw new RangeError("AMYZ gamma exceeds output bound");
        }
        both(12);
        return value;
    };
    const emit = (count) => {
        stats.out += count;
        if (stats.out > 6144) throw new RangeError("AMYZ output bound exceeded");
        return Math.ceil(count / 256);
    };
    let literal = true;
    let newOffset = false;
    for (;;) {
        if (literal) {
            const count = gamma();
            const pages = emit(count);
            cursor += count;
            if (cursor > packed.length) throw new RangeError("Truncated AMYZ literals");
            stats.litTok++;
            stats.litByte += count;
            ram += 23 * count - 5;
            direct += 93 + 38 * count + 13 * pages;
            newOffset = Boolean(bit());
            both(newOffset ? 13 : 8);
            literal = false;
        }
        if (newOffset) {
            both(125); // setup and four index rotations/DJNZ, excluding bit reads
            const bucket = bits(4);
            if (bucket === 15) {
                both(53); // bucket check, restore DE, return
                break;
            }
            const width = widths[bucket];
            both(26 + 145 + (width ? 8 + 39 * width - 5 : 13) + 86);
            direct += 6; // LD HL,(AMY_BUFFER32) instead of LD HL,nn
            distance = bases[bucket] + bits(width);
            stats.newTok++;
        } else {
            stats.repTok++;
        }
        const count = gamma() + Number(newOffset);
        if (newOffset) both(18); // INC BC / JP copy
        if (distance > stats.out) throw new RangeError("AMYZ distance precedes output");
        const pages = emit(count);
        stats.matchByte += count;
        ram += 75 + 23 * count - 5;
        direct += 143 + 148 * count + 44 * pages;
        newOffset = Boolean(bit());
        literal = !newOffset;
        both(literal ? 13 : 8);
    }
    if (cursor !== packed.length) throw new RangeError("Trailing AMYZ bytes");
    const upload = 228 + 39 * stats.out + 29 * Math.ceil(stats.out / 256) + (stats.out % 256 ? 16 : 0);
    return { packedBytes: packed.length + 30, outputBytes: stats.out, stats, direct, ram, ramUpload: ram + upload };
}
