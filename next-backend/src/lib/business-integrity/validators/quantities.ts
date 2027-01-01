/**
 * 采购/销售数量守卫（PUR-01 / SAL-01）。
 */
import { BusinessIntegrityError } from '../types';

export interface QtyLine {
  product?: any;
  quantity?: number | string;
  name?: string;
}

export function productIdOfLine(line: any): string {
  if (!line) return '';
  if (typeof line.product === 'string') return line.product;
  if (line.product && typeof line.product === 'object') return String(line.product._id || '');
  return String(line.productId || line._id || '');
}

export function assertPurchaseReceivable(items: QtyLine[] | null | undefined): void {
  if (!Array.isArray(items) || items.length === 0) {
    throw new BusinessIntegrityError('采购单没有可收货明细', { status: 400, invariantCode: 'PUR-01' });
  }
  const totals = new Map<string, number>();
  for (const it of items) {
    const pid = productIdOfLine(it);
    const qty = Number(it.quantity);
    if (!pid) continue;
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new BusinessIntegrityError(`采购明细数量非法：${it.name || pid}`, { status: 400, invariantCode: 'PUR-01' });
    }
    totals.set(pid, (totals.get(pid) || 0) + qty);
  }
  if (!totals.size) {
    throw new BusinessIntegrityError('采购单没有关联有效商品，不能收货', { status: 400, invariantCode: 'PUR-01' });
  }
}

export function assertReturnQtyWithinSold(
  requested: { productId: string; quantity: number; name?: string }[],
  soldMap: Map<string, number>,
  returnedMap: Map<string, number>,
): void {
  const problems: string[] = [];
  for (const p of requested) {
    const sold = soldMap.get(String(p.productId)) || 0;
    if (sold <= 0) {
      problems.push(`「${p.name || p.productId}」不在原销售单中`);
      continue;
    }
    const left = sold - (returnedMap.get(String(p.productId)) || 0);
    if (p.quantity > left + 0.0001) {
      problems.push(`「${p.name || p.productId}」可退 ${Math.max(0, left)}，本次 ${p.quantity}`);
    }
  }
  if (problems.length) {
    throw new BusinessIntegrityError(`退货数量超出可退范围：${problems.join('；')}`, {
      status: 400,
      invariantCode: 'SAL-01',
      detail: { problems },
    });
  }
}