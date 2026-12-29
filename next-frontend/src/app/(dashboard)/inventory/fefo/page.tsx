'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CalendarClock, ClipboardList } from 'lucide-react';

export default function FefoPage() {
  const [products, setProducts] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [product, setProduct] = useState('');
  const [warehouse, setWarehouse] = useState('default');
  const [quantity, setQuantity] = useState('');
  const [plan, setPlan] = useState<any[] | null>(null);
  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    http.get('product/list', { params: { page: 1, items: 100 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    http.get('warehouse/list', { params: { page: 1, items: 100 } })
      .then((r) => setWarehouses(r.data?.result || []))
      .catch(() => {});
  }, []);

  const pick = async () => {
    if (!product) return toast.error('请选择商品');
    if (!quantity || Number(quantity) <= 0) return toast.error('请输入拣货数量');
    setLoading(true);
    try {
      const res = await http.get('inventory/fefo', { params: { product, warehouse, quantity } });
      const body = res.data;
      if (body.success) {
        setPlan(body.result?.plan || []);
        setMeta({ requested: body.result?.requested, totalAvailable: body.result?.totalAvailable });
      } else {
        toast.error(body.message || '拣货失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '拣货失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageShell title="效期拣货（FEFO）" subtitle="按效期优先选批：无批次无效期的批次排最后，过期批次禁止出库（CAP-GAP-004）">
      <SectionCard title="拣货计划" hint="出库前按 FEFO 生成批次拣选顺序；仅未过期批次参与">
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
          <Button onClick={pick} disabled={loading}>
            <ClipboardList className="mr-1 h-3.5 w-3.5" /> {loading ? '拣选中…' : '生成 FEFO 拣货计划'}
          </Button>
        </div>

        {plan && plan.length > 0 && (
          <div className="mt-6">
            <div className="mb-3 flex items-center gap-2 text-cn-sm text-ink-2">
              <CalendarClock className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
              需拣 {meta?.requested}，未过期批次可用 {meta?.totalAvailable}，共 {plan.length} 个批次
            </div>
            <div className="divide-y divide-line-subtle rounded-control border">
              {plan.map((p, i) => (
                <div key={i} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-control bg-primary/10 text-cn-xs font-medium text-primary">{i + 1}</span>
                    <span className="font-medium text-ink">{p.batch}</span>
                    <span className="text-cn-xs text-ink-3">
                      {p.expiryDate ? `效期至 ${new Date(p.expiryDate).toLocaleDateString()}` : '无批次效期（最后拣选）'}
                    </span>
                  </div>
                  <span className="num text-cn-sm font-semibold text-ink">{p.quantity}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {plan && plan.length === 0 && <EmptyState title="无拣货计划" description="请先生成计划" />}
      </SectionCard>
    </PageShell>
  );
}
