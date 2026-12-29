'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, Toolbar, Drawer, FormGroup } from '@/components/kit';
import { EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Search, Timer, Lock, Hourglass } from 'lucide-react';

const emptyForm = {
  product: '',
  warehouse: 'default',
  quantity: 1,
  type: 'soft',
  ttlMinutes: 30,
  batch: '',
};

export default function ReservationPage() {
  const [data, setData] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [kw, setKw] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('reservation/list');
      const body = res.data;
      if (body.success) setData(body.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    http.get('product/list', { params: { page: 1, items: 100 } })
      .then((r) => setProducts(r.data?.result || []))
      .catch(() => {});
    http.get('warehouse/list', { params: { page: 1, items: 100 } })
      .then((r) => setWarehouses(r.data?.result || []))
      .catch(() => {});
    // 软预留 TTL 到期自动释放：30 秒轮询
    const timer = setInterval(() => { load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const set = (key: keyof typeof emptyForm, value: any) => setForm((f) => ({ ...f, [key]: value }));

  const openCreate = () => {
    setForm({ ...emptyForm });
    setFormOpen(true);
  };

  const submit = async () => {
    if (!form.product) return toast.error('请选择商品');
    if (!form.quantity || Number(form.quantity) <= 0) return toast.error('预留数量必须大于 0');
    setSaving(true);
    try {
      await http.post('reservation/create', {
        product: form.product,
        warehouse: form.warehouse,
        quantity: Number(form.quantity),
        type: form.type,
        ttlMinutes: Number(form.ttlMinutes) || 30,
        batch: form.batch.trim() || undefined,
      });
      toast.success(form.type === 'soft' ? '软预留创建成功，到期自动释放' : '硬预留创建成功');
      setFormOpen(false);
      load();
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const release = async (id: string, name: string) => {
    if (!window.confirm(`确定释放预留「${name}」？释放后数量回到可用库存。`)) return;
    try {
      await http.post(`reservation/release/${id}`, {});
      toast.success('预留已释放');
      load();
    } catch (e: any) {
      toast.error(e?.message || '释放失败');
    }
  };

  const convertHard = async (id: string, name: string) => {
    if (!window.confirm(`确定将软预留「${name}」确认转硬？转硬后长期占用直至出库消耗或释放。`)) return;
    try {
      await http.post(`reservation/convert/${id}`, {});
      toast.success('软预留已确认转硬预留');
      load();
    } catch (e: any) {
      toast.error(e?.message || '转硬失败');
    }
  };

  const releaseExpired = async () => {
    try {
      const res = await http.post('reservation/expire', {});
      const body = res.data;
      if (body.success) {
        toast.success(body.message || '无过期软预留');
        load();
      } else {
        toast.error(body.message || '释放失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '释放失败');
    }
  };

  const filtered = data.filter((r) =>
    [r.batch, r.note, r.productName].some((v) => String(v || '').toLowerCase().includes(kw.toLowerCase()))
  );

  const columns: Column[] = [
    {
      key: 'product',
      title: '商品',
      render: (r) => <span className="font-medium text-ink">{r.productName || r.product}</span>,
    },
    {
      key: 'warehouse',
      title: '仓库',
      render: (r) => <span className="text-cn-sm text-ink-2">{r.warehouseName || r.warehouse}</span>,
    },
    { key: 'quantity', title: '数量', render: (r) => <span className="num text-cn-sm text-ink">{r.quantity}</span> },
    {
      key: 'type',
      title: '类型',
      render: (r) => (
        <span className={r.type === 'hard' ? 'rounded-control bg-bad/10 px-1.5 py-0.5 text-cn-xs text-bad' : 'rounded-control bg-warn-bg/60 px-1.5 py-0.5 text-cn-xs text-warn'}>
          {r.type === 'hard' ? '硬预留' : '软预留'}
        </span>
      ),
    },
    { key: 'batch', title: '批次', render: (r) => <span className="text-cn-xs text-ink-3">{r.batch || '—'}</span> },
    {
      key: 'expiresAt',
      title: '到期/状态',
      render: (r) => (
        <span className="flex items-center gap-1 text-cn-xs text-ink-3">
          {r.type === 'hard' ? <Lock className="h-3.5 w-3.5" strokeWidth={1.5} /> : <Timer className="h-3.5 w-3.5" strokeWidth={1.5} />}
          {r.type === 'hard' ? '长期有效' : (r.expiresAt ? new Date(r.expiresAt).toLocaleString() : '—')}
        </span>
      ),
    },
    {
      key: 'actions',
      title: '操作',
      render: (r) => (
        <div className="flex gap-1">
          {r.type === 'soft' && (
            <Button variant="ghost" size="sm" onClick={() => convertHard(r._id, `${r.productName || r.product} ×${r.quantity}`)}>
              转硬
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => release(r._id, `${r.productName || r.product} ×${r.quantity}`)}>
            释放
          </Button>
        </div>
      ),
    },
  ];

  return (
    <PageShell title="库存预留" subtitle="硬/软预留占用可用量；软预留 TTL 到期自动释放，出库消耗、取消释放（CAP-GAP-001）">
      <SectionCard
        title="预留列表"
        hint="可用量 = 按仓聚合可用 − 活跃预留；出库时消耗预留（FIFO），取消即释放"
        extra={
          <Button size="sm" onClick={openCreate}>
            <Plus className="mr-1 h-3.5 w-3.5" /> 新建预留
          </Button>
        }
      >
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
            <Input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="搜索批次/备注/商品"
              className="h-9 w-56 pl-8 text-cn-sm"
            />
          </div>
          <Button variant="outline" size="sm" onClick={releaseExpired}>
            <Hourglass className="mr-1 h-3.5 w-3.5" /> 释放过期预留
          </Button>
        </Toolbar>
        {filtered.length ? (
          <DataTable columns={columns} data={filtered} rowKey={(r) => r._id} loading={loading} />
        ) : (
          <EmptyState title="暂无活跃预留" description="点击右上角「新建预留」占用可用库存" />
        )}
      </SectionCard>

      <Drawer
        open={formOpen}
        onOpenChange={(o) => !o && setFormOpen(false)}
        title="新建预留"
        description="软预留到期自动释放；硬预留长期占用直至释放或出库消耗"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? '创建中…' : '创建预留'}
            </Button>
          </div>
        }
      >
        <FormGroup title="预留信息">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>商品 *</Label>
              <select
                value={form.product}
                onChange={(e) => set('product', e.target.value)}
                className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
              >
                <option value="">选择商品</option>
                {products.map((p) => (
                  <option key={p._id} value={p._id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>仓库</Label>
                <select
                  value={form.warehouse}
                  onChange={(e) => set('warehouse', e.target.value)}
                  className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
                >
                  {warehouses.map((w) => (
                    <option key={w._id} value={w._id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>数量 *</Label>
                <Input type="number" min="1" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} className="h-9 num" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>类型</Label>
                <select
                  value={form.type}
                  onChange={(e) => set('type', e.target.value)}
                  className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
                >
                  <option value="soft">软预留（TTL 自动释放）</option>
                  <option value="hard">硬预留（长期占用）</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>TTL（分钟，软预留）</Label>
                <Input type="number" min="1" value={form.ttlMinutes} onChange={(e) => set('ttlMinutes', e.target.value)} className="h-9 num" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>批次</Label>
              <Input value={form.batch} onChange={(e) => set('batch', e.target.value)} placeholder="如：PO20261230-01（可选）" />
            </div>
          </div>
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
