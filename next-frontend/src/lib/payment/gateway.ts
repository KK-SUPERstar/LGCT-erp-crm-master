/**
 * 支付网关抽象层（POS 收银对接第三方支付系统的统一入口）。
 *
 * 设计目标：
 * 1. 收银流程只依赖 PaymentGateway 接口，不关心具体是现金/微信/支付宝/银联。
 * 2. 默认网关「cash」走现有 payment/create（本地记账），零改动即可用。
 * 3. 在线网关预留标准骨架：pay 发起 → 返回二维码/付款码 → query 轮询状态 → 成功后本地入账。
 * 4. 第三方回调/查询由后端代理（避免前端暴露密钥），前端只调 /api/payment/gateway/*。
 *
 * 接入新支付渠道只需实现 PaymentGateway 并 registerGateway()，无需改 POS 页面。
 */

import { http } from '@/lib/api';

export type PayStatus = 'pending' | 'success' | 'failed' | 'closed';

export interface PayContext {
  saleId: string;
  clientId?: string;
  amount: number;
  paymentMode?: string; // 收款方式 _id
  description?: string;
}

export interface PayResult {
  status: PayStatus;
  tradeNo?: string;      // 我方交易号（本地 payment 记录 _id）
  externalTradeNo?: string; // 第三方交易号
  qrCode?: string;       // 付款码/二维码内容（在线支付扫码用）
  message?: string;
  raw?: any;
}

export interface PaymentGateway {
  id: string;
  name: string;
  type: 'cash' | 'online' | 'account';
  pay(ctx: PayContext): Promise<PayResult>;
  query?(externalTradeNo: string): Promise<PayResult>;
  refund?(tradeNo: string, amount?: number): Promise<PayResult>;
}

/* ---------------- 默认网关：本地记账（现金/记账/已有 payment/create）---------------- */
export const cashGateway: PaymentGateway = {
  id: 'cash',
  name: '现金/本地记账',
  type: 'cash',
  async pay(ctx) {
    const res = await http.post('payment/create', {
      sale: ctx.saleId,
      client: ctx.clientId,
      amount: ctx.amount,
      paymentMode: ctx.paymentMode,
      date: new Date().toISOString(),
      description: ctx.description,
    });
    const body = res.data;
    if (!body?.success) throw new Error(body?.message || '收款失败');
    return {
      status: 'success',
      tradeNo: body.result?._id,
      message: body.message || '收款成功',
      raw: body.result,
    };
  },
};

/* ---------------- 在线网关骨架：微信 / 支付宝 / 银联 ----------------
 * 后端需提供：
 *   POST /api/payment/gateway/pay      { channel, saleId, amount, ... } -> { tradeNo, qrCode, externalTradeNo }
 *   GET  /api/payment/gateway/query?tradeNo=xxx -> { status }
 *   POST /api/payment/gateway/refund   { tradeNo, amount } -> { ... }
 * 前端不持有任何密钥，全部经后端代理。
 */
function createOnlineGateway(id: string, name: string): PaymentGateway {
  return {
    id,
    name,
    type: 'online',
    async pay(ctx) {
      const res = await http.post('payment/gateway/pay', {
        channel: id,
        sale: ctx.saleId,
        client: ctx.clientId,
        amount: ctx.amount,
        paymentMode: ctx.paymentMode,
        description: ctx.description,
      });
      const body = res.data;
      if (body?.success === false) {
        // 后端尚未实现时给出明确提示，而不是静默失败
        throw new Error(body?.message || `${name}支付通道尚未开通`);
      }
      return {
        status: body?.result?.status || 'pending',
        tradeNo: body?.result?.tradeNo,
        externalTradeNo: body?.result?.externalTradeNo,
        qrCode: body?.result?.qrCode,
        message: body?.message,
        raw: body?.result,
      };
    },
    async query(externalTradeNo) {
      const res = await http.get('payment/gateway/query', { params: { tradeNo: externalTradeNo } });
      const body = res.data;
      return {
        status: body?.result?.status || 'pending',
        tradeNo: body?.result?.tradeNo,
        externalTradeNo,
        raw: body?.result,
      };
    },
    async refund(tradeNo, amount) {
      const res = await http.post('payment/gateway/refund', { tradeNo, amount });
      const body = res.data;
      return { status: body?.result?.status || 'success', tradeNo, raw: body?.result };
    },
  };
}

/* ---------------- 网关注册表 ---------------- */
const registry = new Map<string, PaymentGateway>();

export function registerGateway(gateway: PaymentGateway) {
  registry.set(gateway.id, gateway);
}

// 内置网关（现金默认可用；在线网关为骨架，待后端实现后自动生效）
registerGateway(cashGateway);
registerGateway(createOnlineGateway('wechat', '微信支付'));
registerGateway(createOnlineGateway('alipay', '支付宝'));
registerGateway(createOnlineGateway('unionpay', '银联'));

/** 按收款方式名称/ID 选择网关，未匹配则用现金网关 */
export function resolveGateway(paymentMode?: { name?: string; _id?: string } | string): PaymentGateway {
  const name = typeof paymentMode === 'string' ? paymentMode : paymentMode?.name || '';
  const id = typeof paymentMode === 'string' ? '' : paymentMode?._id || '';
  const lower = name.toLowerCase();

  if (lower.includes('微信') || lower.includes('wechat') || lower.includes('wxpay')) return registry.get('wechat')!;
  if (lower.includes('支付宝') || lower.includes('alipay')) return registry.get('alipay')!;
  if (lower.includes('银联') || lower.includes('unionpay')) return registry.get('unionpay')!;
  // 若收款方式本身就是网关 id
  const byId = registry.get(id);
  if (byId) return byId;
  return cashGateway;
}

/** 统一的收银入口：POS 只调这一个函数 */
export async function pay(ctx: PayContext, gateway: PaymentGateway = cashGateway): Promise<PayResult> {
  return gateway.pay(ctx);
}

/** 轮询在线支付状态 */
export async function pollPaymentStatus(
  gateway: PaymentGateway,
  externalTradeNo: string,
  options: { intervalMs?: number; timeoutMs?: number } = {}
): Promise<PayResult> {
  const { intervalMs = 1500, timeoutMs = 60000 } = options;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await gateway.query?.(externalTradeNo);
    if (result && ['success', 'failed', 'closed'].includes(result.status)) return result;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { status: 'pending', externalTradeNo, message: '支付超时，请手动查询' };
}

export function listGateways(): PaymentGateway[] {
  return Array.from(registry.values());
}
