'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ClipboardCheck, Plus, ClipboardCheck as ClipboardList, Snowflake, XCircle } from 'lucide-react';

interface InspItem { name: string; standard: string; actual: string }
interface InspRow {
  _id: string; purchaseNumber: string; supplierName: string; productName: string;
  batch: string; quantity: number; items: InspItem[];
  status: string; conclusion: string; inspector: string;
}

export default function InspectPage() {
  const [purchases, setPurchases] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [purchase, setPurchase] = useState('');
  const [product, setProduct] = useState('');
  const [batch, setBatch] = useState('');
  const [quantity, setQuantity] = useState('');
  const [items, setItems] = useState<InspItem[]>([{ name: '', standard: '', actual: '' }]);
  const [inspList, setInspList] = useState<InspRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    http.get('purchase/list', { params: { page: 1, items: 100 } })
      .then((r) => setPurchases((r.data?.result || []).filter((p: any) => p.status === 'received')))
      .catch(() => {});
    http.get('product/list', { params: { page: 1, items: 100 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    load();
  }, []);

  const load = async () => {
    try {
      const res = await http.get('inspection/list');
      setInspList(res.data?.result || []);
    } catch { /* ignore */ }
  };

  const updateItem = (idx: number, patch: Partial<InspItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };
  const addItem = () => setItems((prev) => [...prev, { name: '', standard: '', actual: '' }]);
  const removeItem = (idx: number) => setItems((prev) => prev.filter((_, i) => i !== idx));

  const create = async () => {
    if (!purchase) return toast.error('请关联采购单（已收货）');
    if (!product) return toast.error('请选择商品');
    if (!quantity || Number(quantity) <= 0) return toast.error('请输入检验数量');
    const validItems = items.filter((it) => it.name.trim());
    setLoading(true);
    try {
      const res = await http.post('inspection/create', {
        purchase, product, batch: batch || undefined,
        quantity: Number(quantity), items: validItems,
      });
      if (res.data.success) {
        toast.success(res.data.message || '检验单已创建');
        setBatch(''); setQuantity(''); setItems([{ name: '', standard: '', actual: '' }]);
        load();
      } else {
        toast.error(res.data.message || '创建失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setLoading(false);
    }
  };

  const judge = async (id: string, conclusion: string, label: string) => {
    if (!window.confirm(`确定判定该检验单为「${label}」？`)) return;
    try {
      const res = await http.post(`inspection/judge/${id}`, { conclusion });
      const body = res.data;
      if (body.success) {
        toast.success(body.message || '判定完成');
        load();
      } else {
        toast.error(body.message || '判定失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '判定失败');
    }
  };

  const statusBadge = (s: string) => {
    if (s === 'passed') return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-cn-xs font-medium text-emerald-700">通过</span>;
    if (s === 'failed') return <span className="rounded-full bg-red-50 px-2 py-0.5 text-cn-xs font-medium text-red-700">不合格</span>;
    if (s === 'conditionally_accepted') return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-cn-xs font-medium text-amber-700">让步接收</span>;
    return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-cn-xs font-medium text-slate-600">待检</span>;
  };

  return (
    <PageShell title="来料检验" subtitle="IQC 来料检验单与检验状态机：待检库存 → 通过转可用 / 拒收；采购收货默认入 QC 待检库存">
      <SectionCard title="创建检验单" hint="关联已收货采购单，录入检验项目；收货库存处于 QC 待检（pending），判定后转可用或拒收">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="grid gap-1.5">
            <Label>采购单（已收货）</Label>
            <select value={purchase} onChange={(e) => setPurchase(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-cn-sm">
              <option value="">请选择采购单</option>
              {purchases.map((p) => <option key={p._id} value={p._id}>{p.number}（{p.supplierName || '—'}）</option>)}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label>商品</Label>
            <select value={product} onChange={(e) => setProduct(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-cn-sm">
              <option value="">请选择商品</option>
              {products.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label>批次</Label>
            <Input value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="可选" className="h-9 text-cn-sm" />
          </div>
          <div className="grid gap-1.5 md:col-span-3">
            <Label>检验数量</Label>
            <Input type="number" min={0} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-9 w-40 text-cn-sm" />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {items.map((it, idx) => (
            <div key={idx} className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_40px]">
              <Input value={it.name} onChange={(e) => updateItem(idx, { name: e.target.value })} placeholder="检验项目（如：外观）" className="h-9 text-cn-sm" />
              <Input value={it.standard} onChange={(e) => updateItem(idx, { standard: e.target.value })} placeholder="标准（如：无破损）" className="h-9 text-cn-sm" />
              <Input value={it.actual} onChange={(e) => updateItem(idx, { actual: e.target.value })} placeholder="实测（如：合格）" className="h-9 text-cn-sm" />
              <Button variant="ghost" size="icon" onClick={() => removeItem(idx)} className="text-ink-3">
                <span className="text-base leading-none">×</span>
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={addItem} className="w-full border-dashed"><Plus className="mr-1 h-3.5 w-3.5" />添加检验项目</Button>
        </div>

        <div className="mt-4">
          <Button onClick={create} disabled={loading}><ClipboardList className="mr-1 h-4 w-4" />创建检验单</Button>
        </div>
      </SectionCard>

      <SectionCard title="检验单列表" hint="待检检验单可判定：通过/让步接收转可用，不合格拒收（可登记 NCR 处置）">
        <div className="space-y-3">
          {inspList.map((inv) => (
            <div key={inv._id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-cn-sm text-ink-2">采购单 {inv.purchaseNumber || '—'}</span>
                <span className="text-cn-xs text-ink-3">{inv.supplierName} · {inv.productName} · 批次 {inv.batch || '—'}</span>
                <span className="num text-cn-sm font-semibold text-ink">×{inv.quantity}</span>
                {statusBadge(inv.status)}
                {inv.status === 'pending' && (
                  <div className="flex gap-1">
                    <Button variant="outline" size="sm" onClick={() => judge(inv._id, 'passed', '通过')}><ClipboardCheck className="mr-1 h-3.5 w-3.5" />通过</Button>
                    <Button variant="outline" size="sm" onClick={() => judge(inv._id, 'conditionally_accepted', '让步接收')}><Snowflake className="mr-1 h-3.5 w-3.5" />让步</Button>
                    <Button variant="outline" size="sm" onClick={() => judge(inv._id, 'failed', '不合格')}><XCircle className="mr-1 h-3.5 w-3.5" />不合格</Button>
                  </div>
                )}
              </div>
              {(inv.items || []).length > 0 && (
                <div className="mt-2 space-y-1 border-t border-border pt-2">
                  {(inv.items || []).map((it, i) => (
                    <div key={i} className="text-cn-xs text-ink-3">{it.name}：标准 {it.standard || '—'}，实测 {it.actual || '—'}</div>
                  ))}
                </div>
              )}
              {inv.conclusion && <p className="mt-1 text-cn-xs text-ink-2">结论：{inv.conclusion}（{inv.inspector || '—'}）</p>}
            </div>
          ))}
          {!inspList.length && <p className="py-6 text-center text-cn-sm text-ink-3">暂无检验单</p>}
        </div>
      </SectionCard>
    </PageShell>
  );
}
