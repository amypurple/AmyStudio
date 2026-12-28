const poolHeader = /^; --- Amy (?:text literals|ROM data) ---\s*$/m;
const bankReads = /^[ \t]*(?:[\w.$@?]+:[ \t]*)?ld[ \t]+(?:a|bc|de|hl|sp|ix|iy)[ \t]*,[ \t]*\([ \t]*(\$0*ff[c-f][\da-f]|0x0*ff[c-f][\da-f]|0*ff[c-f][\da-f]h|\d+)[ \t]*\)/gim;

export function getBankedRomDataWarning(asmBody, symbols, romBytes) {
  if (romBytes <= 0x4000) return "";
  const header = poolHeader.exec(asmBody);
  if (!header) return "";
  const firstLabel = /^[ \t]*([A-Za-z_]\w*):/m.exec(asmBody.slice(header.index + header[0].length))?.[1];
  const poolAddress = symbols?.AMY_ROM_DATA_POOL_START ?? symbols?.[firstLabel];
  if (!Number.isInteger(poolAddress) || poolAddress < 0xc000) return "";
  const readsBankSelect = [...asmBody.matchAll(bankReads)].some(([, operand]) =>
    /[a-f$x]/i.test(operand) || (Number(operand) >= 0xffc0 && Number(operand) <= 0xffff));
  if (!readsBankSelect) return "";
  const address = poolAddress.toString(16).toUpperCase();
  return `BANKED ROM WARNING: Amy ROM data starts at $${address} in the switchable window. A MegaCart bank-select read can hide shared text and tables and crash the game. Place AMY_ROM_DATA_HERE: in the fixed window ($8000-$BFFF) and rebuild.`;
}
