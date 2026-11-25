'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, ProgressBar } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Input } from '@/components/ui/input';
import { Search } from 'lucide-react';

type ChipKey = 'all' | 'todo' | 'done';

export default function SaleDeliveryPage() {
  const router = useRouter();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [chip, setChip] = useState<ChipKey>('all');
  const [kw, setKw] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('sale/deliveryList');
      if (res.data?.success) setData(res.data.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab === 'todo' || tab === 'done') setChip(tab);
  }, []);

  const summary = useMemo(() => {
    const todo = data.filter((r) => r.deliveryStatus !== 'confirmed').length;
    const amount = data.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
    const blocked = data.filter((r) => (r.priceAuditStatus || 'pending') !== 'approved' && r.deliveryStatus !== 'confirmed').length;
    return { todo, amount, blocked };
  }, [data]);

  const rows = useMemo(() => {
    let list = data;
    if (chip === 'todo') list = list.filter((r) => r.deliveryStatus !== 'confirmed');
    if (chip === 'done') list = list.filter((r) => r.deliveryStatus === 'confirmed');
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.client?.name || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const columns: Column[] = [
    {
      key: 'number',
      title: '单号',
      render: (r) => (
        <button
          type="button"
          onClick={() => router.push(`/sale-delivery/${r._id}`)}
          className="num text-cn-sm text-ink hover:text-brand-strong"
        >
          #{r.number}
        </button>
      ),
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => <span className="text-cn-sm text-ink">{r.client?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '下单时间',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'totalAmount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-cn-base font-semibold text-ink" />,
    },
    {
      key: 'priceAuditStatus',
      title: '财务审核',
      render: (r) =>
        (r.priceAuditStatus || 'pending') === 'approved' ? (
          <StatusTag tone="ok">已通过</StatusTag>
        ) : (
          <StatusTag tone="bad">未通过</StatusTag>
        ),
    },
    {
      key: 'deliveryStatus',
      title: '出库',
      render: (r) =>
        r.deliveryStatus === 'confirmed' ? <StatusTag tone="ok">已出库</StatusTag> : <StatusTag tone="warn">待出库</StatusTag>,
    },
    {
      key: 'progress',
      title: '进度',
      render: (r) => <ProgressBar percent={r.deliveryStatus === 'confirmed' ? 100 : 0} />,
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <ActionLink tone="primary" onClick={() => router.push(`/sale-delivery/${r._id}`)}>
          {r.deliveryStatus === 'confirmed' ? '查看' : '审查出库'}
        </ActionLink>
      ),
    },
  ];

  return (
    <PageShell
      title="销售出库"
      subtitle="待出库与已出库的销售单，出库前需财务审核通过"
    >
      <div className="mb-3 rounded-control border border-line bg-warn-bg px-3 py-2 text-cn-xs leading-relaxed text-ink-2">
        口径说明：销售单在<strong className="font-semibold text-ink">开单时即扣减库存并生成出库流水</strong>（预占式），
        确认出库只标记发货状态与发货人，不会重复扣减。仓储核对数量时请以「账面库存 + 本单预占」为准。
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="待出库" value={summary.todo} unit="单" tone="accent" delta={summary.todo > 0 ? { text: '待处理', tone: 'warn' } : undefined} />
        <MetricCard label="待出库金额" value={`¥ ${summary.amount.toFixed(2)}`} hint="含已出库与待出库" />
        <MetricCard
          label="财务未通过"
          value={summary.blocked}
          unit="单"
          delta={summary.blocked > 0 ? { text: '受阻', tone: 'bad' } : { text: '正常', tone: 'ok' }}
        />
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
          <FilterChip active={chip === 'todo'} onClick={() => setChip('todo')} count={summary.todo}>
            待出库
          </FilterChip>
          <FilterChip active={chip === 'done'} onClick={() => setChip('done')}>
            已出库
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="没有需要出库的单据" description="新销售单通过财务审核后会出现在这里" />
        ) : (
          <DataTable columns={columns} data={rows} rowKey={(r) => r._id} loading={loading} />
        )}
      </SectionCard>
    </PageShell>
  );
}
