'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Search, Trash2 } from 'lucide-react';

interface ItemRow {
  key: number;
  product?: string;
  quantity: number;
  price: number;
}

const STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  approved: { text: '已通过', tone: 'ok' },
  pending: { text: '待审核', tone: 'warn' },
  rejected: { text: '已驳回', tone: 'bad' },
  draft: { text: '草稿', tone: 'neutral' },
};

type ChipKey = 'all' | 'pending' | 'approved' | 'rejected';

export default function QuotePage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [chip, setChip] = useState<ChipKey>('all');
  const [q, setQ] = useState('');
  const [kw, setKw] = useState('');

  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [client, setClient] = useState('');
  const [validType, setValidType] = useState('date');
  const [validTo, setValidTo] = useState('');
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<ItemRow[]>([{ key: 1, quantity: 1, price: 0 }]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('quote/list');
      if (res.data?.success) setData(res.data.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    http.get('client/listAll').then((r) => setClients(r.data?.result || [])).catch(() => {});
    http.get('product/listAll').then((r) => setProducts(r.data?.result || [])).catch(() => {});
  }, [load]);

  const total = useMemo(() => rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.price) || 0), 0), [rows]);

  const summary = useMemo(() => {
    const amount = data.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
    const pending = data.filter((r) => (r.status || 'pending') === 'pending').length;
    const approved = data.filter((r) => r.status === 'approved').length;
    return { amount, pending, approved };
  }, [data]);

  const filtered = useMemo(() => {
    let list = data;
    if (chip !== 'all') list = list.filter((r) => (r.status || 'pending') === chip);
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.client?.name || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const setRow = (key: number, patch: Partial<ItemRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const onProductSelect = (key: number, productId: string) => {
    const p = products.find((x) => x._id === productId);
    setRow(key, { product: productId, price: Number(p?.retailPrice || p?.unitPrice || 0) });
  };

  const openCreate = () => {
    setClient('');
    setValidType('date');
    setValidTo(dayjs().add(7, 'day').format('YYYY-MM-DD'));
    setNote('');
    setRows([{ key: 1, quantity: 1, price: 0 }]);
    setOpen(true);
  };

  const submit = async () => {
    if (!client) return toast.warning('请选择客户');
    const items = rows
      .filter((r) => r.product && Number(r.quantity) > 0)
      .map((r) => ({ product: r.product, quantity: Number(r.quantity), price: Number(r.price) }));
    if (!items.length) return toast.warning('请至少添加一条明细');
    setSaving(true);
    try {
      await http.post('quote/create', {
        client,
        items,
        validType,
        validTo: validTo || undefined,
        note,
        date: new Date().toISOString(),
      });
      toast.success('报价单创建成功');
      setOpen(false);
      load();
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('删除该报价单？')) return;
    try {
      await http.delete(`quote/delete/${id}`);
      toast.success('已删除');
      load();
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const columns: Column[] = [
    { key: 'number', title: '单号', render: (r) => <span className="num text-cn-sm text-ink">#{r.number}</span> },
    { key: 'client', title: '客户', render: (r) => <span className="text-cn-sm text-ink">{r.client?.name || '—'}</span> },
    {
      key: 'items',
      title: '明细',
      className: 'text-right',
      render: (r) => <Num className="text-ink-3">{(r.items || []).length} 行</Num>,
    },
    {
      key: 'validTo',
      title: '有效期',
      render: (r) => (
        <span className="num text-cn-xs text-ink-2">
          {r.validTo ? dayjs(r.validTo).format('YYYY-MM-DD') : '—'}
        </span>
      ),
    },
    {
      key: 'totalAmount',
      title: '报价金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-cn-base font-semibold text-ink" />,
    },
    {
      key: 'status',
      title: '审核',
      render: (r) => {
        const m = STATUS[r.status || 'pending'] || STATUS.pending;
        return <StatusTag tone={m.tone}>{m.text}</StatusTag>;
      },
    },
    {
      key: 'note',
      title: '备注',
      render: (r) => <span className="text-cn-xs text-ink-3">{r.note || '—'}</span>,
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end">
          <ActionLink tone="danger" onClick={() => handleDelete(r._id)}>
            删除
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="客户报价"
      subtitle="报价单发出后走财务审核，通过后可一键转销售单"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建报价单
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="报价总额"
          tone="accent"
          value={`¥ ${summary.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        />
        <MetricCard label="待审核" value={summary.pending} unit="单" delta={summary.pending > 0 ? { text: '待处理', tone: 'warn' } : undefined} />
        <MetricCard label="已通过" value={summary.approved} unit="单" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setKw(q)}
              placeholder="单号 / 客户，回车搜索"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'pending'} onClick={() => setChip('pending')} count={summary.pending}>
            待审核
          </FilterChip>
          <FilterChip active={chip === 'approved'} onClick={() => setChip('approved')} count={summary.approved}>
            已通过
          </FilterChip>
          <FilterChip active={chip === 'rejected'} onClick={() => setChip('rejected')}>
            已驳回
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {filtered.length === 0 ? (
          <EmptyState title="暂无报价单" description="点击右上角新建报价单，客户确认后可转销售订单" />
        ) : (
          <DataTable columns={columns} data={filtered} rowKey={(r) => r._id} loading={loading} />
        )}
      </SectionCard>

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title="新建报价单"
        description="填写客户、有效期与明细，提交后进入财务审核"
        width={560}
        footer={
          <div className="flex items-center justify-between">
            <span className="text-cn-sm text-ink-2">
              合计 <Money value={total} className="text-cn-lg font-semibold text-ink" />
            </span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button onClick={submit} disabled={saving}>
                {saving ? '提交中…' : '创建报价单'}
              </Button>
            </div>
          </div>
        }
      >
        <FormGroup title="基本信息">
          <Select value={client} onValueChange={setClient}>
            <SelectTrigger className="h-9">
              <SelectValue placeholder="选择客户" />
            </SelectTrigger>
            <SelectContent>
              {clients.map((c) => (
                <SelectItem key={c._id} value={c._id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Select value={validType} onValueChange={setValidType}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="有效期类型" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="date">固定日期</SelectItem>
                <SelectItem value="days">按天数</SelectItem>
              </SelectContent>
            </Select>
            <Input type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} className="h-9" />
          </div>
        </FormGroup>

        <FormGroup title="报价明细">
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.key} className="rounded-control border border-line bg-surface p-2.5">
                <div className="flex items-center gap-2">
                  <Select value={r.product} onValueChange={(v) => onProductSelect(r.key, v)}>
                    <SelectTrigger className="h-8 flex-1 text-cn-xs">
                      <SelectValue placeholder="选择商品" />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map((p) => (
                        <SelectItem key={p._id} value={p._id}>
                          {p.name}
                          {p.barcode ? ` / ${p.barcode}` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== r.key) : prev))}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                  </Button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    value={r.quantity}
                    onChange={(e) => setRow(r.key, { quantity: Number(e.target.value) })}
                    placeholder="数量"
                    className="num h-8 w-20 text-cn-xs"
                  />
                  <Input
                    type="number"
                    step="0.01"
                    value={r.price}
                    onChange={(e) => setRow(r.key, { price: Number(e.target.value) })}
                    placeholder="单价"
                    className="num h-8 w-24 text-cn-xs"
                  />
                  <span className="ml-auto text-cn-xs text-ink-3">
                    小计 <Money value={(Number(r.quantity) || 0) * (Number(r.price) || 0)} className="text-ink-2" />
                  </span>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRows((prev) => [...prev, { key: Date.now(), quantity: 1, price: 0 }])}
            >
              <Plus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 添加明细
            </Button>
          </div>
        </FormGroup>

        <FormGroup title="备注">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="交期、运输、折扣说明" className="min-h-20 text-cn-sm" />
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
