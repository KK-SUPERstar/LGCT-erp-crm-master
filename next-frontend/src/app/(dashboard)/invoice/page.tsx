'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Search } from 'lucide-react';

const PAY_STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  paid: { text: '已收清', tone: 'ok' },
  partially: { text: '部分收款', tone: 'warn' },
  unpaid: { text: '未收款', tone: 'neutral' },
};

type ChipKey = 'all' | 'unpaid' | 'partially' | 'paid';

export default function InvoiceListPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [clients, setClients] = useState<any[]>([]);
  const [chip, setChip] = useState<ChipKey>('all');
  const [q, setQ] = useState('');
  const [kw, setKw] = useState('');

  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ client: '', date: '', amount: 0, paymentStatus: 'unpaid' });

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('invoice/list', { params: { page, items: 10 } });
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
    http
      .get('client/list', { params: { page: 1, items: 1000 } })
      .then((r) => setClients(r.data?.result || []))
      .catch(() => {});
  }, [load]);

  const summary = useMemo(() => {
    const total = data.reduce((s, r) => s + Number(r.total || 0), 0);
    const unpaid = data.filter((r) => (r.paymentStatus || 'unpaid') !== 'paid').length;
    const clients = new Set(data.map((r) => r.client?._id || r.client)).size;
    return { total, unpaid, clients };
  }, [data]);

  const rows = useMemo(() => {
    let list = data;
    if (chip !== 'all') list = list.filter((r) => (r.paymentStatus || 'unpaid') === chip);
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.client?.name || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const openEdit = (row: any) => {
    setEditing(row);
    setForm({
      client: row.client?._id || row.client || '',
      date: row.date ? dayjs(row.date).format('YYYY-MM-DD') : '',
      amount: Number(row.total ?? 0),
      paymentStatus: row.paymentStatus || 'unpaid',
    });
  };

  const submitEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const payload: any = {
        client: form.client || undefined,
        total: Number(form.amount),
        paymentStatus: form.paymentStatus,
      };
      if (form.date) payload.date = new Date(form.date).toISOString();
      await http.patch(`invoice/update/${editing._id}`, payload);
      toast.success('更新成功');
      setEditing(null);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '更新失败');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async (row: any) => {
    if (!window.confirm(`删除发票「${row.number}」？此操作不可撤销。`)) return;
    try {
      await http.delete(`invoice/delete/${row._id}`);
      toast.success('删除成功');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const columns: Column[] = [
    {
      key: 'number',
      title: '发票号',
      render: (r) => (
        <Link href={`/invoice/read/${r._id}`} className="num text-cn-sm text-ink hover:text-brand-strong">
          #{r.number}
        </Link>
      ),
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => <span className="text-cn-sm text-ink">{r.client?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '开票日期',
      render: (r) => <span className="num text-cn-xs text-ink-2">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'expiredDate',
      title: '到期日',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.expiredDate ? dayjs(r.expiredDate).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'total',
      title: '开票金额',
      className: 'text-right',
      render: (r) => <Money value={Number(r.total ?? 0)} className="text-cn-base font-semibold text-ink" />,
    },
    {
      key: 'paymentStatus',
      title: '收款',
      render: (r) => {
        const m = PAY_STATUS[r.paymentStatus || 'unpaid'] || PAY_STATUS.unpaid;
        return <StatusTag tone={m.tone}>{m.text}</StatusTag>;
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <Link href={`/invoice/read/${r._id}`} className="rounded-control px-2 py-1 text-cn-xs font-medium text-brand-strong hover:bg-brand-bg">
            详情
          </Link>
          <ActionLink onClick={() => openEdit(r)}>编辑</ActionLink>
          <ActionLink tone="danger" onClick={() => confirmDelete(r)}>
            删除
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="发票"
      subtitle="开票、到期跟踪与收款状态一览"
      actions={
        <Button asChild>
          <Link href="/invoice/create">
            <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建发票
          </Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="本页开票金额"
          tone="accent"
          value={`¥ ${summary.total.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        />
        <MetricCard label="未收清" value={summary.unpaid} unit="张" delta={summary.unpaid > 0 ? { text: '待跟进', tone: 'warn' } : undefined} />
        <MetricCard label="开票客户" value={summary.clients} unit="家" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setKw(q)}
              placeholder="发票号 / 客户，回车搜索"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'unpaid'} onClick={() => setChip('unpaid')}>
            未收款
          </FilterChip>
          <FilterChip active={chip === 'partially'} onClick={() => setChip('partially')}>
            部分收款
          </FilterChip>
          <FilterChip active={chip === 'paid'} onClick={() => setChip('paid')}>
            已收清
          </FilterChip>
          <span className="ml-auto num text-cn-xs text-ink-3">共 {pagination.count} 张</span>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="暂无发票" description="点击右上角新建发票，或从销售单开票" />
        ) : (
          <DataTable
            columns={columns}
            data={rows}
            rowKey={(r) => r._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
          />
        )}
      </SectionCard>

      <Drawer
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title="编辑发票"
        description={`发票号 #${editing?.number || ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button onClick={submitEdit} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="divide-y divide-line-subtle">
            <div className="flex items-center justify-between py-2 text-cn-sm">
              <span className="text-ink-3">原开票金额</span>
              <Money value={Number(editing?.total ?? 0)} />
            </div>
          </div>
          <FormGroup title="基本信息">
            <Select value={form.client} onValueChange={(v) => setForm((f) => ({ ...f, client: v }))}>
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
            <Input
              type="date"
              value={form.date}
              onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              className="h-9"
            />
            <Input
              type="number"
              value={form.amount || ''}
              onChange={(e) => setForm((f) => ({ ...f, amount: Number(e.target.value) }))}
              placeholder="开票金额"
              className="num h-9"
            />
            <Select value={form.paymentStatus} onValueChange={(v) => setForm((f) => ({ ...f, paymentStatus: v }))}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unpaid">未收款</SelectItem>
                <SelectItem value="partially">部分收款</SelectItem>
                <SelectItem value="paid">已收清</SelectItem>
              </SelectContent>
            </Select>
          </FormGroup>
          <p className="text-cn-xs text-ink-3">编辑仅调整客户、日期、金额与收款状态，明细与税额请新建发票。</p>
        </div>
      </Drawer>
    </PageShell>
  );
}
