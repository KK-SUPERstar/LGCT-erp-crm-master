'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FileCheck2, Plus, AlertTriangle, CheckCircle2 } from 'lucide-react';

interface InvItem { product: string; quantity: number; unitPrice: number }
interface InvRow {
  _id: string; number: string; supplierName: string; purchaseNumber: string;
  totalAmount: number; status: string; matchResult: any; payableId: string | null;
}

export default function SupplierInvoicePage() {
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [supplier, setSupplier] = useState('');
  const [purchase, setPurchase] = useState('');
  const [number, setNumber] = useState('');
  const [items, setItems] = useState<InvItem[]>([{ product: '', quantity: 1, unitPrice: 0 }]);
  const [tolerance, setTolerance] = useState({ qty: '5', price: '3' });
  const [invoices, setInvoices] = useState<InvRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    http.get('supplier/list', { params: { page: 1, items: 100 } })
      .then((r) => setSuppliers(r.data?.result || []))
      .catch(() => {});
    http.get('purchase/list', { params: { page: 1, items: 100 } })
      .then((r) => setPurchases((r.data?.result || []).filter((p: any) => p.status === 'received')))
      .catch(() => {});
    http.get('product/list', { params: { page: 1, items: 100 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    loadInvoices();
  }, []);

  const loadInvoices = async () => {
    try {
      const res = await http.get('supplierinvoice/list');
      setInvoices(res.data?.result || []);
    } catch { /* ignore */ }
  };

  const updateItem = (idx: number, patch: Partial<InvItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };
  const addItem = () => setItems((prev) => [...prev, { product: '', quantity: 1, unitPrice: 0 }]);
  const removeItem = (idx: number) => setItems((prev) => prev.filter((_, i) => i !== idx));

  const createInvoice = async () => {
    if (!supplier) return toast.error('请选择供应商');
    if (!purchase) return toast.error('请关联采购单');
    if (!items.length || items.some((it) => !it.product || !it.quantity || it.quantity <= 0)) {
      return toast.error('发票明细需完整填写商品与数量');
    }
    setLoading(true);
    try {
      const res = await http.post('supplierinvoice/create', {
        supplier, purchase, number: number || undefined, items,
      });
      if (res.data.success) {
        toast.success(res.data.message || '供应商发票已创建');
        setNumber('');
        loadInvoices();
      } else {
        toast.error(res.data.message || '创建失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setLoading(false);
    }
  };

  const runMatch = async (inv: InvRow) => {
    try {
      const res = await http.post(`supplierinvoice/match/${inv._id}`, {
        qtyTolerancePct: Number(tolerance.qty) || 5,
        priceTolerancePct: Number(tolerance.price) || 3,
      });
      const body = res.data;
      if (body.success) {
        toast.success(body.message || '三单匹配通过');
      } else if (body.message?.includes('挂起')) {
        toast.warning(body.message);
      } else {
        toast.error(body.message || '匹配失败');
      }
      loadInvoices();
    } catch (e: any) {
      toast.error(e?.message || '匹配失败');
    }
  };

  const statusBadge = (status: string) => {
    if (status === 'matched') return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-cn-xs font-medium text-emerald-700"><CheckCircle2 className="h-3 w-3" />匹配通过</span>;
    if (status === 'exception') return <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-cn-xs font-medium text-amber-700"><AlertTriangle className="h-3 w-3" />差异挂起</span>;
    return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-cn-xs font-medium text-slate-600">待匹配</span>;
  };

  return (
    <PageShell title="供应商发票" subtitle="三单匹配：采购订单 → 收货单 → 供应商发票，按数量/单价容差生成应付或差异挂起">
      <SectionCard title="新建发票" hint="录入供应商发票并关联采购单，保存后执行三单匹配">
        <div className="grid gap-4 md:grid-cols-4">
          <div className="grid gap-1.5">
            <Label>供应商</Label>
            <select value={supplier} onChange={(e) => setSupplier(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-cn-sm">
              <option value="">请选择供应商</option>
              {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label>关联采购单</Label>
            <select value={purchase} onChange={(e) => setPurchase(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-cn-sm">
              <option value="">请选择采购单（已收货）</option>
              {purchases.map((p) => <option key={p._id} value={p._id}>{p.number}（{p.supplierName || p.supplier?.name || p.supplier || '—'}）</option>)}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label>发票号</Label>
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="可选" className="h-9 text-cn-sm" />
          </div>
          <div className="grid gap-1.5">
            <Label>数量容差 %</Label>
            <Input type="number" value={tolerance.qty} onChange={(e) => setTolerance((t) => ({ ...t, qty: e.target.value }))} className="h-9 text-cn-sm" />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {items.map((it, idx) => (
            <div key={idx} className="grid gap-2 md:grid-cols-[1fr_110px_120px_40px]">
              <select
                value={it.product}
                onChange={(e) => updateItem(idx, { product: e.target.value })}
                className="h-9 rounded-md border border-input bg-background px-2 text-cn-sm"
              >
                <option value="">选择商品</option>
                {products.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <Input type="number" min={0} value={it.quantity ?? ''} onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })} placeholder="数量" className="h-9 text-cn-sm" />
              <Input type="number" min={0} value={it.unitPrice ?? ''} onChange={(e) => updateItem(idx, { unitPrice: Number(e.target.value) })} placeholder="单价" className="h-9 text-cn-sm" />
              <Button variant="ghost" size="icon" onClick={() => removeItem(idx)} className="text-ink-3">
                <span className="text-base leading-none">×</span>
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={addItem} className="w-full border-dashed"><Plus className="mr-1 h-3.5 w-3.5" />添加发票行</Button>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <Button onClick={createInvoice} disabled={loading}><FileCheck2 className="mr-1 h-4 w-4" />创建发票</Button>
          <Label className="text-ink-3">单价容差 %</Label>
          <Input type="number" value={tolerance.price} onChange={(e) => setTolerance((t) => ({ ...t, price: e.target.value }))} className="h-9 w-20 text-cn-sm" />
        </div>
      </SectionCard>

      <SectionCard title="发票列表" hint="点击「匹配」执行三单匹配：通过生成应付，差异超容差挂起">
        <div className="space-y-3">
          {invoices.map((inv) => (
            <div key={inv._id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="num text-cn-sm font-semibold text-ink">{inv.number || '(无号)'}</span>
                <span className="text-cn-sm text-ink-2">{inv.supplierName}</span>
                <span className="text-cn-xs text-ink-3">采购单 {inv.purchaseNumber || '—'}</span>
                <span className="num text-cn-sm font-semibold text-emerald-700">¥{Number(inv.totalAmount).toFixed(2)}</span>
                {statusBadge(inv.status)}
                {inv.status === 'pending' && (
                  <Button variant="outline" size="sm" onClick={() => runMatch(inv)}>匹配</Button>
                )}
                {inv.payableId && <span className="text-cn-xs text-ink-3">应付单 {inv.payableId.slice(-6)}</span>}
              </div>
              {inv.matchResult ? (
                <div className="mt-2 space-y-1 border-t border-border pt-2">
                  {(inv.matchResult.details || []).map((d: any, i: number) => (
                    <div key={i} className={`grid gap-1 text-cn-xs ${d.status === 'exception' ? 'text-amber-700' : 'text-emerald-700'}`}>
                      <span>{d.product}：采购 {d.poQty} / 收货 {d.recvQty} / 发票 {d.invQty}（数量差 {d.qtyDiff}，容差 {d.qtyTolerance}）；单价 采购 {d.poPrice} / 发票 {d.invPrice}（差 {d.priceDiff}，容差 {d.priceTolerance}）</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          {!invoices.length && <p className="py-6 text-center text-cn-sm text-ink-3">暂无供应商发票</p>}
        </div>
      </SectionCard>
    </PageShell>
  );
}

