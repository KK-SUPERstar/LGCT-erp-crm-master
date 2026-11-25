/**
 * 金额与数量处理工具：统一两位小数，避免浮点尾巴写进账面。
 */
export const round2 = (n: any): number => Math.round((Number(n) || 0) * 100) / 100;

/** 数量精度：保留 4 位小数（按重量/长度商品），与 purchasereturn 口径对齐；小于 0.0001 视为 0 */
export const round4 = (n: any): number => Math.round((Number(n) || 0) * 10000) / 10000;

export const add = (a: any, b: any): number => round2(Number(a || 0) + Number(b || 0));
export const sub = (a: any, b: any): number => round2(Number(a || 0) - Number(b || 0));
export const mul = (a: any, b: any): number => round2(Number(a || 0) * Number(b || 0));

/** 判断 a 是否 >= b（带 0.005 容差，适配两位小数四舍五入边界） */
export const gte = (a: any, b: any): boolean => round2(a) >= round2(b) - 0.005;

/** 生成 24 位 hex ObjectId 风格 ID（与旧数据 CHAR(24) 主键兼容） */
import { randomBytes } from 'crypto';
export const genId = (): string => randomBytes(12).toString('hex');

export const isValidId = (v: any): boolean =>
  typeof v === 'string' && /^[0-9a-fA-F]{24}$/.test(v);
