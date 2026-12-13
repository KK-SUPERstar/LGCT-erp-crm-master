/**
 * 金额运算：以「分」为唯一运算单位（整数，安全整数范围内）。
 *
 * 历史实现是 JS 双精度浮点 + `Math.round(x * 100) / 100`：
 *   - 0.1 + 0.2 类误差会一路带进合计
 *   - 大额累计尾差
 *   - 1.005 这类边界被压成 1.00（少 1 分）
 * 财务对账必然对不上。这里只在落库/展示时转回两位小数，运算全程用整数分。
 *
 * 约定：本模块输出的 number 一定是「两位小数」的值（如 12.34），可直接给
 * numeric 列或前端展示；需要再运算时必须先 toCents() 转回整数分。
 */

const SCALE = 100;

/** 元 → 分（四舍五入）。非有限值视为 0 */
export function toCents(value: any): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  // 先 toFixed 消除二进制表征误差（1.005 → "1.005000"），再取整
  return Math.round(Number(n.toFixed(6)) * SCALE);
}

/** 分 → 两位小数字符串（"12.34" / "-0.50"），用于日志与精确落库 */
export function fromCents(cents: any): string {
  const c = Math.round(Number(cents) || 0);
  const sign = c < 0 ? '-' : '';
  const abs = Math.abs(c);
  return `${sign}${Math.floor(abs / SCALE)}.${String(abs % SCALE).padStart(2, '0')}`;
}

/** 分 → 两位小数的 number（仅供展示/落库，勿用于再运算） */
export function centsToNumber(cents: any): number {
  return Math.round(Number(cents) || 0) / SCALE;
}

export const addCents = (a: any, b: any): number => Math.round(Number(a) || 0) + Math.round(Number(b) || 0);

export const subCents = (a: any, b: any): number => Math.round(Number(a) || 0) - Math.round(Number(b) || 0);

/** 数量 × 单价（分）；数量允许 4 位小数（按重量/长度商品） */
export function mulCents(quantity: any, unitCents: any): number {
  const q = Number(quantity);
  if (!Number.isFinite(q)) return 0;
  return Math.round(q * Math.round(Number(unitCents) || 0));
}

/** 整数分列表求和 */
export function sumCents(list: any[]): number {
  let total = 0;
  for (const c of list) total += Math.round(Number(c) || 0);
  return total;
}

/** 由「元」列表直接求精确合计（内部转分累加） */
export function sumAmounts(list: any[]): number {
  return centsToNumber(sumCents(list.map(toCents)));
}