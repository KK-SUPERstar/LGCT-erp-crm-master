/**
 * 支付网关端点（第三方支付对接骨架）。
 *
 * 路由：
 *   GET/POST  /api/payment/gateway/pay      { channel, sale, amount, ... }
 *   GET       /api/payment/gateway/query?tradeNo=xxx&channel=xxx
 *   POST      /api/payment/gateway/refund   { channel, tradeNo, amount }
 *
 * 当前为「未开通」占位实现：明确告知前端通道未配置，不产生任何账务。
 * 接入微信/支付宝/银联时，只需在 TO_ADAPTERS 里实现对应 provider：
 *   - createPay：调用第三方下单，返回 { tradeNo, externalTradeNo, qrCode, status }
 *   - queryPay ：查询第三方订单状态，返回 { status }
 *   - refundPay：调用第三方退款
 * 成功后由 provider 内部调用 payment.create 落本地账（或由回调端点落账）。
 */
import { NextResponse } from 'next/server';
import { query } from '@/lib/db/pool';
import { ok, fail } from '@/lib/http/response';
import { json, qs } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

type Channel = 'wechat' | 'alipay' | 'unionpay';

const SUPPORTED: Channel[] = ['wechat', 'alipay', 'unionpay'];
const CHANNEL_NAMES: Record<Channel, string> = {
  wechat: '微信支付',
  alipay: '支付宝',
  unionpay: '银联',
};

/**
 * 第三方支付适配器注册表。
 * enabled 由设置页的 payment_{channel}_enabled 决定；凭证从 settings 读取。
 * 接入时把每个 provider 的三个方法补上即可，无需改路由/前端。
 */
const ADAPTERS: Record<Channel, { createPay?: Function; queryPay?: Function; refundPay?: Function }> = {
  wechat: {},
  alipay: {},
  unionpay: {},
};

/** 从设置表读取支付配置（设置页保存后立即生效） */
async function loadSettings() {
  const rows = await query<any>(
    `SELECT "settingKey", "settingValue" FROM "settings" WHERE "removed" = false AND "settingKey" LIKE 'payment_%'`
  );
  const map: Record<string, any> = {};
  for (const r of rows) {
    let v = r.settingValue;
    // settingValue 是 JSONB，可能是对象/字符串
    if (v && typeof v === 'object' && !Array.isArray(v)) v = v.value ?? v.settingValue ?? JSON.stringify(v);
    map[r.settingKey] = v;
  }
  return map;
}

function notOpened(channel: string) {
  return fail(
    `${CHANNEL_NAMES[channel as Channel] || channel}支付通道尚未开通：` +
      `请在「设置 → 支付设置」中启用并填写凭证`,
    501
  );
}

/** 分发：payment/gateway/{pay|query|refund} */
export async function gateway(ctx: Ctx): Promise<NextResponse> {
  const op = ctx.id || 'pay';
  const body = await json(ctx.req);
  const queryParams = qs(ctx.req);
  const channel = String(body.channel || queryParams.channel || 'wechat') as Channel;

  if (!SUPPORTED.includes(channel)) {
    return fail(`不支持的支付渠道：${channel}`, 400);
  }

  const settings = await loadSettings();
  const enabled = String(settings[`payment_${channel}_enabled`] ?? 'false') === 'true';
  if (!enabled) return notOpened(channel);

  // 凭证传给适配器（适配器实现时用）
  const credentials = settings;
  if (op === 'pay') {
    const result = await ADAPTERS[channel].createPay?.({
      sale: body.sale,
      client: body.client,
      amount: Number(body.amount) || 0,
      paymentMode: body.paymentMode,
      description: body.description,
      credentials,
      admin: ctx.admin,
    });
    // 适配器未实现时明确提示，而非返回空成功
    if (!result) return fail(`${CHANNEL_NAMES[channel]}适配器尚未实现：请在后端 ADAPTERS 中补充 createPay`, 501);
    return ok(result, '支付已发起');
  }

  if (op === 'query') {
    const result = await ADAPTERS[channel].queryPay?.({
      tradeNo: queryParams.tradeNo || body.tradeNo,
      credentials,
    });
    if (!result) return fail(`${CHANNEL_NAMES[channel]}适配器尚未实现`, 501);
    return ok(result, '查询成功');
  }

  if (op === 'refund') {
    const result = await ADAPTERS[channel].refundPay?.({
      tradeNo: body.tradeNo,
      amount: body.amount ? Number(body.amount) : undefined,
      credentials,
      admin: ctx.admin,
    });
    if (!result) return fail(`${CHANNEL_NAMES[channel]}适配器尚未实现`, 501);
    return ok(result, '退款已发起');
  }

  return fail(`未知的支付操作：${op}`, 400);
}
