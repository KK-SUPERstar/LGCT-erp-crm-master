'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, Toolbar, FilterChip } from '@/components/kit';
import { Money, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';

const ENTITIES: { value: string; label: string }[] = [
  { value: 'payment', label: '收款' },
  { value: 'paymentout', label: '付款' },
  { value: 'expense', label: '费用支出' },
  { value: 'otherincome', label: '其他收入' },
];

const COLUMNS: Record<string, Column[]> = {
  payment: [
    {
      key: 'number',
      title: '单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    {
      key: 'date',
      title: '日期',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-ok" />,
    },
    { key: 'description', title: '说明', render: (r) => <span className="text-cn-xs text-ink-3">{r.description || '—'}</span> },
  ],
  paymentout: [
    {
      key: 'number',
      title: '单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    {
      key: 'date',
      title: '日期',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'payToName',
      title: '收款方',
      render: (r) => <span className="text-cn-xs text-ink-2">{r.payToName || '—'}</span>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-warn" />,
    },
    { key: 'description', title: '说明', render: (r) => <span className="text-cn-xs text-ink-3">{r.description || '—'}</span> },
  ],
  expense: [
    { key: 'name', title: '名称', render: (r) => <span className="text-cn-sm text-ink">{r.name || '—'}</span> },
    {
      key: 'date',
      title: '日期',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-warn" />,
    },
    { key: 'description', title: '说明', render: (r) => <span className="text-cn-xs text-ink-3">{r.description || '—'}</span> },
  ],
  otherincome: [
    { key: 'name', title: '名称', render: (r) => <span className="text-cn-sm text-ink">{r.name || '—'}</span> },
    {
      key: 'date',
      title: '日期',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-ok" />,
    },
    { key: 'description', title: '说明', render: (r) => <span className="text-cn-xs text-ink-3">{r.description || '—'}</span> },
  ],
};

export default function FinanceSearchPage() {
  const [entity, setEntity] = useState('payment');
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });

  const load = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const res = await http.get(`${entity}/list`, { params: { page, items: 10 } });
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
    },
    [entity]
  );

  useEffect(() => {
    load(1);
  }, [load]);

  const columns = COLUMNS[entity] || COLUMNS.payment;
  const total = useMemo(() => data.reduce((s, r) => s + Number(r.amount || 0), 0), [data]);
  const label = ENTITIES.find((e) => e.value === entity)?.label || '';

  return (
    <PageShell title="财务搜索" subtitle="按类型检索收款、付款、费用与其他收入">
      <Toolbar>
        {ENTITIES.map((e) => (
          <FilterChip key={e.value} active={entity === e.value} onClick={() => setEntity(e.value)}>
            {e.label}
          </FilterChip>
        ))}
        <span className="ml-auto text-cn-xs text-ink-3">
          当前「{label}」共 {pagination.count} 条 · 本页合计 ¥{total.toFixed(2)}
        </span>
      </Toolbar>

      <div className="mt-4">
        <SectionCard padding={false} title={`${label}记录`}>
          {data.length === 0 ? (
            <EmptyState title={`没有${label}记录`} description="换个类型，或先在对应模块登记一笔" />
          ) : (
            <DataTable
              columns={columns}
              data={data}
              rowKey={(r) => r._id}
              loading={loading}
              pagination={pagination}
              onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
            />
          )}
        </SectionCard>
      </div>
    </PageShell>
  );
}
