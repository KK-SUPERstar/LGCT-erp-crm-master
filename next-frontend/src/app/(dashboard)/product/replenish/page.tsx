'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Package, ShoppingCart } from 'lucide-react';

interface Suggestion {
  product: string; name: string; barcode: string; supplier: string | null;
  stock: number; minStock: number; maxStock: number; moq: number; packSize: number; suggestedQty: number;
  salesDemand?: number; reserved?: number; netDemand?: number;
  leadTimeDays?: number; safetyStock?: number; dailyAvgDemand?: number; reorderPoint?: number; gap?: number;
}

export default function ReplenishPage() {
  const [mode, setMode] = useState<'minmax' | 'net' | 'rop'>('minmax');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [supplier, setSupplier] = useState('');
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [converting, setConverting] = useState(false);

  const load = async () => {
    try {
      const res = await http.get(
        mode === 'net' ? 'product/replenish-net' : mode === 'rop' ? 'product/reorder-point' : 'product/replenish'
      );
      setSuggestions(res.data?.result || []);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    load();
    http.get('supplier/list', { params: { page: 1, items: 100 } })
      .then((r) => setSuppliers(r.data?.result || []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const toggle = (product: string, qty: number) => {
    setSelected((s) => {
      const next = { ...s };
      if (next[product] === qty) delete next[product];
      else next[product] = qty;
      return next;
    });
  };

  const convert = async () => {
    if (!supplier) return toast.error('请选择供应商');
    const items = Object.entries(selected).map(([product, quantity]) => ({ product, quantity }));
    if (!items.length) return toast.error('请勾选至少一条补货明细');
    setConverting(true);
    try {
      const res = await http.post('product/replenish-convert', { supplier, items });
      const body = res.data;
      if (body.success) {
        toast.success(body.message || '采购单已生成');
        setSelected({});
        load();
      } else {
        toast.error(body.message || '转采购单失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '转采购单失败');
    } finally {
      setConverting(false);
    }
  };

  return (
    <PageShell title="补货建议" subtitle="min/max 阈值或按需净需求（未满足销售需求 + 活跃预留 − 可用），一键转采购单（CAP-GAP-013/014）">
      <SectionCard
        title="补货策略建议"
        hint={mode === 'minmax'
          ? '可用 ≤ 安全库存（minStock）触发；建议量 = 目标库存（maxStock）− 可用，按包装倍数取整、≥ 最小起订量'
          : mode === 'net'
            ? '按需净需求 = 未满足销售需求 + 活跃预留 − 可用库存；净需求 > 0 生成补货建议'
            : '重订货点 ROP = 近14日日均销量 × 提前期 + 安全库存；可用 ≤ ROP 触发补货建议'}
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex rounded-control border border-line p-0.5">
            <button
              type="button"
              onClick={() => setMode('minmax')}
              className={`h-8 rounded px-3 text-cn-sm ${mode === 'minmax' ? 'bg-primary text-surface' : 'text-ink-2 hover:bg-raised'}`}
            >
              min/max 阈值
            </button>
            <button
              type="button"
              onClick={() => setMode('net')}
              className={`h-8 rounded px-3 text-cn-sm ${mode === 'net' ? 'bg-primary text-surface' : 'text-ink-2 hover:bg-raised'}`}
            >
              按需净需求
            </button>
            <button
              type="button"
              onClick={() => setMode('rop')}
              className={`h-8 rounded px-3 text-cn-sm ${mode === 'rop' ? 'bg-primary text-surface' : 'text-ink-2 hover:bg-raised'}`}
            >
              重订货点
            </button>
          </div>
          <div className="space-y-1.5">
            <Label>转采购供应商</Label>
            <select
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="h-9 rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
            >
              <option value="">选择供应商</option>
              {suppliers.map((s) => (
                <option key={s._id} value={s._id}>{s.name}</option>
              ))}
            </select>
          </div>
          <Button onClick={convert} disabled={converting}>
            <ShoppingCart className="mr-1 h-3.5 w-3.5" /> {converting ? '生成中…' : '勾选后转采购单'}
          </Button>
        </div>
        <div className="divide-y divide-line-subtle rounded-control border">
          {suggestions.map((s) => {
            const checked = selected[s.product] === s.suggestedQty;
            return (
              <div key={s.product} className="flex items-center justify-between px-4 py-3">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(s.product, s.suggestedQty)}
                    className="h-4 w-4 rounded border-line accent-ink"
                  />
                  <Package className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
                  <span className="font-medium text-ink">{s.name}</span>
                  <span className="text-cn-xs text-ink-3">
                    {mode === 'net'
                      ? <>可用 {s.stock} · 销售需求 {s.salesDemand ?? 0} · 预留 {s.reserved ?? 0} · 净需求 {s.netDemand}</>
                      : mode === 'rop'
                        ? <>可用 {s.stock} · ROP {s.reorderPoint}（日均 {s.dailyAvgDemand} × 提前 {s.leadTimeDays} 天 + 安全库存 {s.safetyStock}）</>
                        : <>可用 {s.stock} · 安全 {s.minStock}{s.maxStock > 0 ? ` · 目标 ${s.maxStock}` : ''}
                          {s.packSize > 0 ? ` · 倍数 ${s.packSize}` : ''}{s.moq > 0 ? ` · MOQ ${s.moq}` : ''}</>}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="num text-cn-sm text-ink-2">建议补货</span>
                  <span className="num text-cn-sm font-semibold text-ink">{s.suggestedQty}</span>
                </div>
              </div>
            );
          })}
          {!suggestions.length && <p className="py-6 text-center text-cn-sm text-ink-3">{mode === 'net' ? '暂无可按需补货的商品' : mode === 'rop' ? '暂无跌破重订货点的商品' : '暂无低库存商品'}</p>}
        </div>
      </SectionCard>
    </PageShell>
  );
}
