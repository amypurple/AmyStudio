// Direct-to-VRAM benchmark scope: ColecoVision SGM, display and NMI off.
// Costs include the LD HL / LD DE / CALL wrapper and one wait per M1
// fetch (including opcode prefixes), as in GearColeco Processor_inline.h.
export function estimateLightDecodeCycles(codec, packed, { maxOutput = 6144 } = {}) {
    if (!(packed instanceof Uint8Array) || !Number.isSafeInteger(maxOutput)
        || maxOutput < 0 || maxOutput > 6144) {
        throw new TypeError("Expected packed bytes and an output bound of 0..6144");
    }
    let pos = 0;
    let limit = packed.length;
    let outputBytes = 0;
    let cycles;
    const read = () => {
        if (pos >= limit) throw new RangeError("Truncated control stream");
        return packed[pos++];
    };
    const emit = (length, cost) => {
        outputBytes += length;
        if (outputBytes > maxOutput) throw new RangeError("Output bound exceeded");
        cycles += cost;
    };
    const skip = (length) => {
        pos += length;
        if (pos > limit) throw new RangeError("Truncated literal run");
    };

    if (codec === "msc1") {
        cycles = 126;
        // Mark literal payload, not command bytes, as eligible repeat sources.
        const literal = new Uint8Array(1024);
        for (;;) {
            const token = read();
            literal[(pos - 1) & 1023] = 0;
            if (!token) break;
            if (token < 128) {
                const start = pos;
                skip(token);
                for (let i = start; i < pos; i++) literal[i & 1023] = 1;
                emit(token, 57 + 36 * token);
            } else {
                const distance = ((token & 3) << 8) | read();
                literal[(pos - 1) & 1023] = 0;
                const source = pos - distance;
                if (distance < 6 || source < 0
                    || [0, 1, 2, 3].some((i) => !literal[(source + i) & 1023])) {
                    throw new RangeError("Invalid MSC1 literal source");
                }
                const count = (token & 124) >> 2;
                emit(4 * (count || 32), 176 + (count ? 0 : 3) + 159 * (count || 32));
            }
        }
    } else if (codec === "lzf") {
        cycles = 160;
        for (;;) {
            const token = read();
            if (token === 255) break;
            if (token < 32) {
                const length = token + 1;
                skip(length);
                emit(length, 99 + 48 * length);
            } else {
                const long = token >= 224;
                const length = long ? read() + 9 : (token >> 5) + 2;
                const distance = ((token & 31) << 8) + read() + 1;
                if (distance > outputBytes) throw new RangeError("Invalid LZF distance");
                emit(length, (long ? 310 : 307) + 200 * length);
            }
        }
    } else if (codec === "nibble") {
        cycles = 272;
        const low = read();
        const dataStart = low | (read() << 8);
        if (dataStart < 3 || dataStart > packed.length) throw new RangeError("Invalid Nibble split");
        limit = dataStart;
        let data = dataStart;
        let bits = 0;
        let remaining = 0;
        const bit = () => {
            if (!remaining) {
                bits = read();
                remaining = 8;
                cycles += 25;
            }
            return (bits >> --remaining) & 1;
        };
        const value = () => {
            if (!bit()) {
                if (data >= packed.length) throw new RangeError("Truncated Nibble data");
                data++;
                cycles += 115;
            } else {
                let index = 0;
                for (let i = 0; i < 4; i++) index = 2 * index + bit();
                if (data - index - 1 < dataStart) throw new RangeError("Invalid Nibble backref");
                cycles += 495;
            }
        };
        for (;;) {
            const token = read();
            if (token === 129) break;
            const repeat = token >= 128;
            const length = (token & 127) || 256;
            emit(length, (repeat ? 90 : 74) + 54 * length);
            for (let i = 0; i < (repeat ? 1 : length); i++) value();
        }
        if (data !== packed.length) throw new RangeError("Trailing Nibble data");
    } else if (codec === "bitbuster12") {
        cycles = 139;
        if (packed.length < 4) throw new RangeError("Truncated BitBuster header");
        const declared = new DataView(packed.buffer, packed.byteOffset, 4).getUint32(0, true);
        if (declared > maxOutput) throw new RangeError("Output bound exceeded");
        pos = 4;
        let bits = 0;
        let remaining = 0;
        const bit = () => {
            // The benchmark's relaxed JR NZ costs +2 on a buffered bit,
            // or -3 on a refill, relative to JP NZ.
            if (!remaining) {
                bits = read();
                remaining = 8;
                cycles += 17;
            } else {
                cycles += 2;
            }
            return (bits >> --remaining) & 1;
        };
        for (;;) {
            cycles += 27;
            if (!bit()) {
                read();
                emit(1, 41); // JR C not taken
                continue;
            }
            const offset = read();
            cycles += 48; // JR C taken
            let distance = offset + 1;
            if (offset & 128) {
                let high = 0;
                for (let i = 0; i < 4; i++) high = 2 * high + bit();
                distance = (offset & 127) + 128 * high + 1;
                cycles += 100 + (high & 1 ? 2 : 7);
            }
            cycles += 27;
            let prefix = 0;
            while (bit()) {
                cycles += 50; // JR NC not taken
                if (++prefix > 16) throw new RangeError("Invalid BitBuster gamma prefix");
            }
            cycles += 39 + 57 * prefix + 9; // JR NC taken
            if (prefix === 16) {
                if (offset || outputBytes !== declared) throw new RangeError("Invalid BitBuster end marker");
                // The Z80 shifts 16 suffix bits before RET C. After the
                // final packed byte, refill timing is independent of data.
                const refills = Math.ceil((16 - remaining) / 8);
                cycles += 24 + 2 * 16 + 15 * refills;
                break;
            }
            let length = 1;
            for (let i = 0; i < prefix; i++) length = 2 * length + bit();
            if (distance > outputBytes || outputBytes + length + 1 > declared) {
                throw new RangeError("Invalid BitBuster match");
            }
            emit(length + 1, 18 + 117 + 166 * (length + 1));
        }
    } else {
        throw new RangeError("Unsupported light codec: " + codec);
    }
    if (pos !== limit) throw new RangeError("Trailing control data");
    return {
        packedBytes: packed.length,
        outputBytes,
        cycles,
        validation: "exact-on-samples",
    };
}
