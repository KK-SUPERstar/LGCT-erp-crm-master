/**
 * 多币种地基（B-023）。
 *
 * - 币种设置存于 settings 表：default_currency（本位币，默认 CNY）、
 *   exchange_rates（JSON：{"USD": 7.1}，相对本位币的汇率）。
 * - 业务单据（sales/purchases/payments/paymentouts）落库时保存 currency +
 *   exchangeRate（建单时刻的汇率快照），报表按 exchangeRate 折算为本位币，
 *   禁止跨币种直接相加。
 */
import { query } from '@/lib/db/pool';

export const DEFAULT_CURRENCY = 'CNY';
const CURRENCY_RE = /^[A-Z]{3}$/;

export interface CurrencySettings {
  defaultCurrency: string;
  exchangeRates: Record<string, number>;
}

/** 读取币种设置（default_currency / exchange_rates）。settings 为全局配置表（无 tenant_id）。 */
export async function readCurrencySettings(_tenant?: string): Promise<CurrencySettings> {
  try {
    const rows = await query(
      `SELECT "settingKey", "settingValue" FROM "settings"
       WHERE "settingKey" IN ('default_currency','exchange_rates') AND "removed" = false`,
    );
    const map: Record<string, unknown> = {};
    for (const r of rows as any[]) map[r.settingKey] = r.settingValue ?? '';
    const defaultCurrency = String(map['default_currency'] ?? '') || DEFAULT_CURRENCY;
    let exchangeRates: Record<string, number> = {};
    let parsed: unknown = map['exchange_rates'] ?? '{}';
    if (typeof parsed === 'string') {
      try { parsed = JSON.parse(parsed); } catch { parsed = {}; }
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const rate = Number(v);
        if (CURRENCY_RE.test(k) && Number.isFinite(rate) && rate > 0) {
          exchangeRates[k] = rate;
        }
      }
    }
    return { defaultCurrency, exchangeRates };
  } catch {
    return { defaultCurrency: DEFAULT_CURRENCY, exchangeRates: {} };
  }
}

export interface DocumentCurrency {
  currency: string;
  exchangeRate: number;
}

function normalizeCurrencyOrNull(value: unknown): string | null {
  const raw = String(value ?? '').trim().toUpperCase();
  return CURRENCY_RE.test(raw) ? raw : null;
}

function normalizeRate(value: unknown): number {
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 ? rate : NaN;
}

/**
 * 解析单据币种与汇率：请求体优先（currency/exchangeRate 或 exchange_rate），
 * 缺省回落到租户设置（default_currency + exchange_rates 查价），仍缺省本位币/1。
 */
export async function resolveDocumentCurrency(body: any, tenant?: string): Promise<DocumentCurrency> {
  const settings = await readCurrencySettings(tenant);
  const currency = normalizeCurrencyOrNull(body?.currency) || settings.defaultCurrency;
  let exchangeRate = normalizeRate(body?.exchangeRate ?? body?.exchange_rate);
  if (currency === settings.defaultCurrency) {
    // 本位币单据汇率固定 1
    exchangeRate = 1;
  } else if (!Number.isFinite(Number(body?.exchangeRate ?? body?.exchange_rate)) || exchangeRate === 1) {
    exchangeRate = settings.exchangeRates[currency] || 1;
  }
  return { currency, exchangeRate };
}

/** 单据原币金额 → 本位币金额（禁止跨币种直接相加，一律先折算）。 */
export function toBaseAmount(amount: number, exchangeRate: unknown): number {
  const rate = Number(exchangeRate);
  return (Number(amount) || 0) * (Number.isFinite(rate) && rate > 0 ? rate : 1);
}

/**
 * 币种设置校验（settings 表 default_currency / exchange_rates）。
 * 返回 null 表示该 key 无需校验；返回字符串表示归一化后的存储值；返回错误文案表示非法（调用方应 400）。
 */
export function validateCurrencySetting(key: string, value: any): string | null | Error {
  if (key === 'default_currency') {
    const raw = String(value ?? '').trim().toUpperCase();
    if (!CURRENCY_RE.test(raw)) return new Error('default_currency 必须是 3 位字母币种代码（如 CNY/USD）');
    return raw;
  }
  if (key === 'exchange_rates') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(value ?? ''));
    } catch {
      return new Error('exchange_rates 必须是 JSON 对象（如 {"USD": 7.1}）');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return new Error('exchange_rates 必须是 JSON 对象（如 {"USD": 7.1}）');
    }
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!CURRENCY_RE.test(k)) return new Error(`exchange_rates 的币种代码非法：${k}`);
      const rate = Number(v);
      if (!Number.isFinite(rate) || rate <= 0) return new Error(`exchange_rates 的 ${k} 汇率必须是正数`);
    }
    return JSON.stringify(parsed);
  }
  return null;
}
