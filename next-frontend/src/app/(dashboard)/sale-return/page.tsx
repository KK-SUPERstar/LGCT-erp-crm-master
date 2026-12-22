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

const STATUS_MAP: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  pending: { text: '待处理', tone: 'warn' },
  confirmed: { text: '已确认', tone: 'ok' },
  approved: { text: '已通过', tone: 'ok' },
  rejected: { text: '已拒绝', tone: 'bad' },
};

interface ItemRow {
  key: number;
  product?: string;
  name?: string;
  sold: number;
  quantity: number;
  price: number;
}

type ChipKey = 'all' | 'pending' | 'done';

export default function SaleReturnPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [chip, setChip] = useState<ChipKey>('all');
  const [kw, setKw] = useState('');

  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [sale, setSale] = useState('');
  const [client, setClient] = useState('');
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState<ItemRow[]>([{ key: 1, quantity: 1, price: 0, sold: 0 }]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('salesreturn/list', { params: { page, items: 10 } });
      const body = res.data;
      if (body.success) {
        setData(body.result || []);
        if (body.pagination) setPagination((p) => ({ ...p, page, count: body.pagination.count }));
      }
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(1);
    http.get('client/listAll').then((r) => setClients(r.data?.result || [])).catch(() => {});
  }, [load]);

  // 客户变更：拉取该客户可退的销售单
  const selectClient = async (clientId: string) => {
    setClient(clientId);
    setSale('');
    setSales([]);
    setRows([{ key: 1, quantity: 1, price: 0, sold: 0 }]);
    if (!clientId) return;
    try {
      const res = await http.get('sale/list', { params: { client: clientId, items: 100 } });
      const list = (res.data?.result || []).filter((s: any) => s.status !== 'cancelled');
      setSales(list);
    } catch {
      toast.error('销售单加载失败');
    }
  };

  // 选定原销售单：按单据明细预填退货行（数量默认 1，可改）
  const selectSale = (saleId: string) => {
    setSale(saleId);
    const s = sales.find((x) => x._id === saleId);
    const items = (s?.items || []).filter((it: any) => it.product);
    setRows(
      items.length
        ? items.map((it: any, i: number) => ({
            key: i + 1,
            product: String(it.product),
            name: it.name || it.productName || '',
            sold: Number(it.quantity) || 0,
            quantity: 1,
            price: Number(it.price) || 0,
          }))
        : [{ key: 1, quantity: 1, price: 0, sold: 0 }]
    );
  };

  const total = useMemo(() => rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.price) || 0), 0), [rows]);

  const summary = useMemo(() => {
    const amount = data.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
    const pending = data.filter((r) => (r.status || 'pending') === 'pending').length;
    return { amount, pending };
  }, [data]);

  const filtered = useMemo(() => {
    let list = data;
    if (chip === 'pending') list = list.filter((r) => (r.status || 'pending') === 'pending');
    if (chip === 'done') list = list.filter((r) => ['confirmed', 'approved'].includes(r.status || ''));
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.client?.name || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const setRow = (key: number, patch: Partial<ItemRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const openCreate = () => {
    setClient('');
    setSale('');
    setSales([]);
    setReason('');
    setRows([{ key: 1, quantity: 1, price: 0, sold: 0 }]);
    setOpen(true);
  };

  const submit = async () => {
    if (!client) return toast.warning('请选择客户');
    if (!sale) return toast.warning('请选择原销售单');
    const items = rows
      .filter((r) => r.product && Number(r.quantity) > 0)
      .map((r) => ({ product: r.product, quantity: Number(r.quantity), price: Number(r.price) }));
    if (!items.length) return toast.warning('请至少添加一条明细');
    for (const r of rows.filter((x) => x.product)) {
      if (r.sold && Number(r.quantity) > r.sold) {
        return toast.warning(`「${r.name}」原单购买 ${r.sold} 件，退货数量不能超过`);
      }
    }
    setSaving(true);
    try {
      await http.post('salesreturn/create', { client, sale, items, reason, date: new Date().toISOString() });
      toast.success('退货单创建成功，待财务确认后冲减应收');
      setOpen(false);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('删除该退货单？')) return;
    try {
      await http.delete(`salesreturn/delete/${id}`);
      toast.success('已删除');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const columns: Column[] = [
    {
      key: 'number',
      title: '单号',
      render: (r) => <span className="num text-cn-sm text-ink">#{r.number}</span>,
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => <span className="text-cn-sm text-ink">{r.client?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '退货日期',
      render: (r) => (
        <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>
      ),
    },
    {
      key: 'items',
      title: '明细',
      className: 'text-right',
      render: (r) => <Num className="text-ink-3">{(r.items || []).length} 行</Num>,
    },
    {
      key: 'totalAmount',
      title: '退货金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-cn-base font-semibold text-warn" />,
    },
    {
      key: 'reason',
      title: '原因',
      render: (r) => <span className="text-cn-xs text-ink-2">{r.reason || '—'}</span>,
    },
    {
      key: 'status',
      title: '状态',
      render: (r) => {
        const m = STATUS_MAP[r.status || 'pending'];
        return m ? <StatusTag tone={m.tone}>{m.text}</StatusTag> : <StatusTag>{r.status || '—'}</StatusTag>;
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => {
        // 仅待处理（pending）的退货单可删除；已确认/已驳回后删除涉及库存与应收回滚，前端入口收敛
        const canDelete = (r.status || 'pending') === 'pending';
        return (
          <div className="flex justify-end">
            {canDelete ? (
              <ActionLink tone="danger" onClick={() => handleDelete(r._id)}>
                删除
              </ActionLink>
            ) : (
              <span className="text-cn-xs text-ink-3">—</span>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <PageShell
      title="销售退货单"
      subtitle="客户退货登记，确认后冲减应收与库存"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建退货单
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="退货金额（本页）"
          tone="accent"
          value={`¥ ${summary.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        />
        <MetricCard label="待处理" value={summary.pending} unit="单" delta={summary.pending > 0 ? { text: '待确认', tone: 'warn' } : undefined} />
        <MetricCard label="全部单据" value={pagination.count} unit="单" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="单号 / 客户"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'pending'} onClick={() => setChip('pending')} count={summary.pending}>
            待处理
          </FilterChip>
          <FilterChip active={chip === 'done'} onClick={() => setChip('done')}>
            已确认
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {filtered.length === 0 ? (
          <EmptyState title="暂无退货单" description="客户退货时在此登记，确认后自动冲减" />
        ) : (
          <DataTable
            columns={columns}
            data={filtered}
            rowKey={(r) => r._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => {
              setPagination((prev) => ({ ...prev, page: p }));
              load(p);
            }}
          />
        )}
      </SectionCard>

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title="新建退货单"
        description="选择客户与退货商品，填写原因后提交"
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
                {saving ? '提交中…' : '创建退货单'}
              </Button>
            </div>
          </div>
        }
      >
        <FormGroup title="客户">
          <Select value={client} onValueChange={selectClient}>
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
        </FormGroup>

        <FormGroup title="原销售单（必选）">
          <Select value={sale} onValueChange={selectSale} disabled={!client}>
            <SelectTrigger className="h-9">
              <SelectValue placeholder={client ? '选择要退货的销售单' : '请先选择客户'} />
            </SelectTrigger>
            <SelectContent>
              {sales.map((s) => (
                <SelectItem key={s._id} value={s._id}>
                  #{s.number} · {s.date ? dayjs(s.date).format('YYYY-MM-DD') : ''} · ¥{Number(s.totalAmount || 0).toFixed(2)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 text-cn-xs text-ink-3">退货必须关联原单，系统按原单已售数量校验可退数量与金额</p>
        </FormGroup>

        <FormGroup title="退货明细">
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.key} className="rounded-control border border-line bg-surface p-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex-1 truncate text-cn-sm text-ink">{r.name || '选择原销售单后自动带出'}</span>
                  {r.sold > 0 && <span className="text-cn-xs text-ink-3">原购 {r.sold}</span>}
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
                    min={0.0001}
                    step="0.0001"
                    max={r.sold || undefined}
                    value={r.quantity}
                    onChange={(e) => setRow(r.key, { quantity: Number(e.target.value) })}
                    title="可退数量 = 原单数量 − 已退数量，超额将被拦截"
                    className="num h-8 w-20 text-cn-xs"
                  />
                  <Input
                    type="number"
                    step="0.01"
                    value={r.price}
                    readOnly
                    title="退货单价锁定原销售单单价，不可修改"
                    className="num h-8 w-24 text-cn-xs opacity-70"
                  />
                  <span className="ml-auto text-cn-xs text-ink-3">
                    小计 <Money value={(Number(r.quantity) || 0) * (Number(r.price) || 0)} className="text-ink-2" />
                  </span>
                </div>
              </div>
            ))}
          </div>
        </FormGroup>

        <FormGroup title="退货原因">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="质量问题 / 错发 / 客户取消等"
            className="min-h-20 text-cn-sm"
          />
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
