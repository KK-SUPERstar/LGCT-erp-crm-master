'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ClipboardList, Flag, History } from 'lucide-react';

interface AllocRow {
  sale: string; saleNumber: string; client: string; priority: number;
  dueDate: string | null; needed: number; allocated: number; decision: string;
}
interface AllocLog {
  _id: string; saleNumber: string; clientName: string; product: string;
  warehouse: string; quantity: number; priority: number; decision: string; allocatedAt: string | null;
}

export default function AllocatePage() {
  const [products, setProducts] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [product, setProduct] = useState('');
  const [warehouse, setWarehouse] = useState('default');
  const [quantity, setQuantity] = useState('');
  const [plan, setPlan] = useState<AllocRow[] | null>(null);
  const [meta, setMeta] = useState<any>(null);
  const [logs, setLogs] = useState<AllocLog[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    http.get('product/list', { params: { page: 1, items: 100 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    http.get('warehouse/list', { params: { page: 1, items: 100 } })
      .then((r) => setWarehouses(r.data?.result || []))
      .catch(() => {});
    http.get('sale/allocations')
      .then((r) => setLogs(r.data?.result || []))
      .catch(() => {});
  }, []);

  const allocate = async () => {
    if (!product) return toast.error('请选择商品');
    if (!quantity || Number(quantity) <= 0) return toast.error('请输入分配数量');
    setLoading(true);
    try {
      const res = await http.post('sale/allocate', { product, warehouse, quantity: Number(quantity) });
      const body = res.data;
      if (body.success) {
        setPlan(body.result?.plan || []);
        setMeta({ requested: body.result?.requested, allocatable: body.result?.allocatable, remaining: body.result?.remaining });
        http.get('sale/allocations').then((r) => setLogs(r.data?.result || [])).catch(() => {});
      } else {
        toast.error(body.message || '分配失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '分配失败');
    } finally {
      setLoading(false);
    }
  };

  const decisionTag = (d: string) => {
    if (d === 'allocated') return <span className="rounded bg-ok/10 px-1.5 py-0.5 text-cn-xs text-ok">全部分配</span>;
    if (d === 'partial') return <span className="rounded bg-warn/10 px-1.5 py-0.5 text-cn-xs text-warn">部分分配</span>;
    return <span className="rounded bg-line-subtle px-1.5 py-0.5 text-cn-xs text-ink-3">未分配</span>;
  };

  return (
    <PageShell title="需求优先级分配" subtitle="库存按销售需求优先级分配：priority 大者先 → 交期早者先，逐单记录分配决策（CAP-GAP-006）">
      <SectionCard title="按优先级分配" hint="选择商品/仓/数量，按需求优先级排序分配并写决策记录">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label>商品 *</Label>
            <select
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
            >
              <option value="">选择商品</option>
              {products.map((p) => (
                <option key={p._id} value={p._id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label>仓库</Label>
            <select
              value={warehouse}
              onChange={(e) => setWarehouse(e.target.value)}
              className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
            >
              {warehouses.map((w) => (
                <option key={w._id} value={w._id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label>数量 *</Label>
            <Input type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-9 num" />
          </div>
        </div>
        <div className="mt-4">
          <Button onClick={allocate} disabled={loading}>
            <ClipboardList className="mr-1 h-3.5 w-3.5" /> {loading ? '分配中…' : '按需求优先级分配'}
          </Button>
        </div>

        {plan && plan.length > 0 && (
          <div className="mt-6">
            <div className="mb-3 flex items-center gap-2 text-cn-sm text-ink-2">
              <Flag className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
              需分配 {meta?.requested}，可分配 {meta?.allocatable}，未分配完 {meta?.remaining}，共 {plan.length} 单
            </div>
            <div className="divide-y divide-line-subtle rounded-control border">
              {plan.map((p, i) => (
                <div key={i} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-control bg-primary/10 text-cn-xs font-medium text-primary">{i + 1}</span>
                    <span className="font-medium text-ink">{p.saleNumber}</span>
                    <span className="flex items-center gap-2 text-cn-xs text-ink-3">
                      <span>优先级 {p.priority}</span>
                      {p.dueDate ? `交期 ${new Date(p.dueDate).toLocaleDateString()}` : '无交期'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="num text-cn-sm text-ink-2">需 {p.needed} · 分 {p.allocated}</span>
                    {decisionTag(p.decision)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {plan && plan.length === 0 && <EmptyState title="无分配计划" description="请先执行分配" />}
      </SectionCard>

      <SectionCard title="分配决策记录" hint="按优先级分配的逐单决策留痕（allocated/partial/skipped）">
        <div className="divide-y divide-line-subtle rounded-control border">
          {logs.map((l) => (
            <div key={l._id} className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-3">
                <History className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
                <span className="font-medium text-ink">{l.saleNumber || '—'}</span>
                <span className="text-cn-xs text-ink-3">{l.clientName || '—'} · 仓 {l.warehouse} · 优先级 {l.priority}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="num text-cn-sm text-ink-2">{l.quantity}</span>
                {decisionTag(l.decision)}
              </div>
            </div>
          ))}
          {!logs.length && <p className="py-6 text-center text-cn-sm text-ink-3">暂无分配决策记录</p>}
        </div>
      </SectionCard>
    </PageShell>
  );
}
