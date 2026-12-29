'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ClipboardCheck, Plus, ShieldCheck, Trash2, Snowflake, RotateCcw } from 'lucide-react';

interface NcrRow {
  _id: string; number: string; supplierName: string; productName: string;
  batch: string; quantity: number; defectReason: string;
  disposition: string; status: string; reviewNote: string; reviewer: string;
}
interface StatRow { supplierId: string; supplierName: string; totalNcr: number; defectNcr: number; defectRatePct: string }

export default function NcrPage() {
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [supplier, setSupplier] = useState('');
  const [product, setProduct] = useState('');
  const [batch, setBatch] = useState('');
  const [quantity, setQuantity] = useState('');
  const [defectReason, setDefectReason] = useState('');
  const [ncls, setNcls] = useState<NcrRow[]>([]);
  const [stats, setStats] = useState<StatRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    http.get('supplier/list', { params: { page: 1, items: 100 } })
      .then((r) => setSuppliers(r.data?.result || []))
      .catch(() => {});
    http.get('product/list', { params: { page: 1, items: 100 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    load();
  }, []);

  const load = async () => {
    try {
      const [listRes, statsRes] = await Promise.all([
        http.get('ncl/list'),
        http.get('ncl/stats'),
      ]);
      setNcls(listRes.data?.result || []);
      setStats(statsRes.data?.result || []);
    } catch { /* ignore */ }
  };

  const create = async () => {
    if (!supplier) return toast.error('请选择供应商');
    if (!product) return toast.error('请选择商品');
    if (!quantity || Number(quantity) <= 0) return toast.error('请输入不合格数量');
    setLoading(true);
    try {
      const res = await http.post('ncl/create', {
        supplier, product, batch: batch || undefined,
        quantity: Number(quantity), defectReason: defectReason || undefined,
      });
      if (res.data.success) {
        toast.success(res.data.message || 'NCR 已创建');
        setBatch(''); setQuantity(''); setDefectReason('');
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

  const review = async (id: string, disposition: string, label: string) => {
    if (!window.confirm(`确定对该 NCR 执行「${label}」处置？`)) return;
    try {
      const res = await http.post(`ncl/review/${id}`, { disposition });
      const body = res.data;
      if (body.success) {
        toast.success(body.message || '处置完成');
        load();
      } else {
        toast.error(body.message || '处置失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '处置失败');
    }
  };

  const dispositionBadge = (d: string) => {
    if (d === 'accept') return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-cn-xs font-medium text-emerald-700">让步接收</span>;
    if (d === 'reject') return <span className="rounded-full bg-red-50 px-2 py-0.5 text-cn-xs font-medium text-red-700">报废</span>;
    if (d === 'return') return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-cn-xs font-medium text-amber-700">退供应商</span>;
    if (d === 'freeze') return <span className="rounded-full bg-blue-50 px-2 py-0.5 text-cn-xs font-medium text-blue-700">库存冻结</span>;
    return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-cn-xs font-medium text-slate-600">待评审</span>;
  };

  return (
    <PageShell title="不合格品评审" subtitle="NCR 不合格品评审与处置：让步接收 / 报废 / 退供应商 / 库存冻结，联动库存扣减与供应商质量指标">
      <SectionCard title="登记 NCR" hint="记录不合格批次（供应商/商品/批次/数量/缺陷原因），保存后进入评审处置">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="grid gap-1.5">
            <Label>供应商</Label>
            <select value={supplier} onChange={(e) => setSupplier(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-cn-sm">
              <option value="">请选择供应商</option>
              {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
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
          <div className="grid gap-1.5">
            <Label>不合格数量</Label>
            <Input type="number" min={0} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-9 text-cn-sm" />
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <Label>缺陷原因</Label>
            <Input value={defectReason} onChange={(e) => setDefectReason(e.target.value)} placeholder="如：破损/效期/规格不符" className="h-9 text-cn-sm" />
          </div>
        </div>
        <div className="mt-4">
          <Button onClick={create} disabled={loading}><Plus className="mr-1 h-4 w-4" />登记 NCR</Button>
        </div>
      </SectionCard>

      <SectionCard title="供应商质量指标" hint="按 NCR 退货/报废次数统计供应商不良率（仅展示有 NCR 记录的供应商）">
        <div className="space-y-2">
          {stats.map((s) => (
            <div key={s.supplierId} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-2.5">
              <span className="text-cn-sm font-medium text-ink">{s.supplierName}</span>
              <span className="text-cn-xs text-ink-3">NCR {s.totalNcr} 单，不合格 {s.defectNcr} 单</span>
              <span className="num rounded-full bg-red-50 px-2 py-0.5 text-cn-xs font-medium text-red-700">{s.defectRatePct}%</span>
            </div>
          ))}
          {!stats.length && <p className="py-4 text-center text-cn-sm text-ink-3">暂无质量指标数据</p>}
        </div>
      </SectionCard>

      <SectionCard title="NCR 列表" hint="待评审 NCR 可执行四种处置；让步接收不影响库存，报废/退供应商扣库存，冻结用硬预留占用">
        <div className="space-y-3">
          {ncls.map((n) => (
            <div key={n._id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="num text-cn-sm font-semibold text-ink">{n.number}</span>
                <span className="text-cn-sm text-ink-2">{n.supplierName}</span>
                <span className="text-cn-xs text-ink-3">{n.productName} · 批次 {n.batch || '—'}</span>
                <span className="num text-cn-sm font-semibold text-red-700">×{n.quantity}</span>
                {dispositionBadge(n.disposition)}
                {n.status === 'open' && (
                  <div className="flex gap-1">
                    <Button variant="outline" size="sm" onClick={() => review(n._id, 'accept', '让步接收')}><ShieldCheck className="mr-1 h-3.5 w-3.5" />让步</Button>
                    <Button variant="outline" size="sm" onClick={() => review(n._id, 'reject', '报废')}><Trash2 className="mr-1 h-3.5 w-3.5" />报废</Button>
                    <Button variant="outline" size="sm" onClick={() => review(n._id, 'return', '退供应商')}><RotateCcw className="mr-1 h-3.5 w-3.5" />退货</Button>
                    <Button variant="outline" size="sm" onClick={() => review(n._id, 'freeze', '库存冻结')}><Snowflake className="mr-1 h-3.5 w-3.5" />冻结</Button>
                  </div>
                )}
              </div>
              {n.defectReason && <p className="mt-1 text-cn-xs text-ink-3">缺陷原因：{n.defectReason}</p>}
              {n.reviewNote && <p className="mt-1 text-cn-xs text-ink-2">评审意见：{n.reviewNote}（{n.reviewer || '—'}）</p>}
            </div>
          ))}
          {!ncls.length && <p className="py-6 text-center text-cn-sm text-ink-3">暂无 NCR</p>}
        </div>
      </SectionCard>
    </PageShell>
  );
}
