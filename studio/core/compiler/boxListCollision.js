// IX is anchored after saving the caller's IX. All persistent state belongs
// to this invocation, so a VBlank handler can run its own box-list test.
const SLOT = { count: 4, listY: 6, listX: 8, boxH: 10, boxW: 12, h: 14, w: 16, y: 18, x: 20 };

const loadPair = (register, offset) => [
  `    ld ${register[1]},(ix+${offset})`,
  `    ld ${register[0]},(ix+${offset + 1})`
];

function emitAxis({ loadCandidate, origin, extent, otherExtent, prefix, miss }) {
  const before = prefix + "_BEFORE";
  const overlap = prefix + "_OVERLAP";
  return [
    ...loadCandidate,
    ...loadPair("hl", origin),
    "    or a",
    "    sbc hl,de",
    `    jr c,${before}`,
    ...loadPair("de", otherExtent),
    "    sbc hl,de",
    `    jr nc,${miss}`,
    `    jr ${overlap}`,
    `${before}:`,
    // HL is 65536 - distance. Carry iff (extent - 1) >= distance.
    ...loadPair("de", extent),
    "    dec de",
    "    add hl,de",
    `    jr nc,${miss}`,
    `${overlap}:`
  ];
}

function emitKernel(label, strideX, strideY) {
  const miss = label + "_NEXT";
  const none = label + "_NONE";
  const loop = label + "_LOOP";
  const loadX = ["    ld a,(bc)", "    ld e,a", "    inc bc",
    ...(strideX === 2 ? ["    ld a,(bc)", "    ld d,a", "    inc bc"] : ["    ld d,0"])];
  const loadY = ["    ld e,(iy+0)", strideY === 2 ? "    ld d,(iy+1)" : "    ld d,0"];
  return [
    label + ":", "    push ix", "    ld ix,0", "    add ix,sp", "    push iy",
    `    ld a,(ix+${SLOT.count})`, "    or a", `    jp z,${none}`,
    ...[SLOT.w, SLOT.h, SLOT.boxW, SLOT.boxH].flatMap((offset) => [
      `    ld a,(ix+${offset})`, `    or (ix+${offset + 1})`, `    jp z,${none}`
    ]),
    ...loadPair("bc", SLOT.listX),
    ...loadPair("hl", SLOT.listY), "    push hl", "    pop iy",
    loop + ":",
    ...emitAxis({ loadCandidate: loadX, origin: SLOT.x, extent: SLOT.w,
      otherExtent: SLOT.boxW, prefix: label + "_X", miss }),
    ...emitAxis({ loadCandidate: loadY, origin: SLOT.y, extent: SLOT.h,
      otherExtent: SLOT.boxH, prefix: label + "_Y", miss }),
    "    ld a,1", "    pop iy", "    pop ix", "    ret",
    miss + ":",
    `    dec (ix+${SLOT.count})`, `    jr z,${none}`,
    "    inc iy", ...(strideY === 2 ? ["    inc iy"] : []),
    `    jp ${loop}`,
    none + ":", "    xor a", "    pop iy", "    pop ix", "    ret"
  ];
}

export function createBoxListCollision({ splitArgs, getRuntimeInfo, loadArray, loadWord, declaredType,
  constantValue, makeLabel, fixedData }) {
  const kernels = new Map();
  const fail = (log) => ({ ok: false, lines: [], log });
  const isCoordinateType = (type) => !type || ["u8", "u16"].includes(type);

  function compile(condition, target, branchWhenFalse) {
    if (!/^box\b.*\boverlaps\s+boxes\b/i.test(condition)) return null;
    const match = /^box\s+(.+?)\s+size\s+(.+?)\s+overlaps\s+boxes\s+(.+?)\s+size\s+(.+?)\s+count\s+(.+)$/i.exec(condition);
    if (!match) return fail("Use box X,Y size W,H overlaps boxes ListX,ListY size BoxW,BoxH count N.");
    const [origin, extent, sources, obstacle] = match.slice(1, 5).map(splitArgs);
    if ([origin, extent, sources, obstacle].some((pair) => pair.length !== 2)) {
      return fail("Box-list collision needs pairs of coordinates, sizes and coordinate arrays.");
    }
    const lists = sources.map((name) => /^[a-z_]\w*$/i.test(name) ? getRuntimeInfo(name) : null);
    if (lists.some((list) => list?.kind !== "array" || !["u8", "u16"].includes(list.declaredType) ||
      !Number.isInteger(list.length) || list.length < 1)) {
      return fail("Box-list collision needs named u8 or u16 coordinate arrays.");
    }
    const limit = Math.min(255, ...lists.map((list) => list.length));
    const count = match[5].trim();
    const fields = [...origin, ...extent, ...obstacle];
    for (const token of [...fields, count]) {
      const value = constantValue(token);
      if (!isCoordinateType(declaredType(token)) ||
        (Number.isFinite(value) && (!Number.isInteger(value) || value < 0 || value > 65535))) {
        return fail("Box-list coordinates, sizes and count must be unsigned integers in 0..65535: " + token);
      }
    }
    const countValue = constantValue(count);
    if (Number.isInteger(countValue) && countValue > limit) {
      return fail(`Box-list count ${countValue} exceeds the available ${limit} coordinate pairs.`);
    }
    const loaders = fields.map((token) => loadWord(token));
    const addressLoaders = sources.map((name) => loadArray(name, "0"));
    const loadCount = loadWord(count);
    if (!loadCount || [...loaders, ...addressLoaders].some((loader) => !loader)) {
      return fail("Box-list collision needs valid unsigned integer expressions and coordinate arrays.");
    }
    const clamp = makeLabel("BoxListClamp");
    const bounded = makeLabel("BoxListBounded");
    const checkedCount = Number.isInteger(countValue) ? loadCount : [
      ...loadCount, "    ld a,h", "    or a", `    jr nz,${clamp}`,
      "    ld a,l", `    cp ${limit}`, `    jr c,${bounded}`,
      `${clamp}:`, `    ld l,${limit}`, `${bounded}:`
    ];
    const strides = lists.map((list) => list.declaredType === "u16" ? 2 : 1);
    const label = "AMY_BOX_LIST_" + strides.join("");
    kernels.set(label, strides);
    return {
      ok: true, log: "",
      lines: [
        ...[...loaders, ...addressLoaders, checkedCount].flatMap((loader) => [...loader, "    push hl"]),
        `    call ${label}`,
        `    ld hl,${2 * (fields.length + addressLoaders.length + 1)}`,
        "    add hl,sp", "    ld sp,hl", "    or a",
        `    jp ${branchWhenFalse ? "z" : "nz"},${target}`
      ]
    };
  }

  function finish() {
    for (const [label, strides] of kernels) fixedData.push(...emitKernel(label, ...strides));
  }
  return { compile, finish };
}
