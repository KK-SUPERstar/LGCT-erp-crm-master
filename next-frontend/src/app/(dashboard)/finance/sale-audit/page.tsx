'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';

type ChipKey = 'pending' | 'approved' | 'rejected' | 'all';

export default function SaleAuditPage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const router = useRouter();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [statusFilter, setStatusFilter] = useState<ChipKey>('pending');

  const load = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const res = await http.get('sale/list', { params: { page, items: 10 } });
        const body = res.data;
        if (body.success) {
          const all = body.result || [];
          const filtered =
            statusFilter === 'all' ? all : all.filter((r: any) => (r.priceAuditStatus || 'pending') === statusFilter);
          setData(filtered);
          if (body.pagination) setPagination((p) => ({ ...p, page, count: body.pagination.count }));
        }
      } catch (e: any) {
        toast.error(e?.message || '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    load(1);
  }, [load]);

  const columns: Column[] = [
    {
      key: 'number',
      title: '单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => <span className="text-cn-sm text-ink-2">{r.client?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '下单日',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'totalAmount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-ink" />,
    },
    {
      key: 'grossProfit',
      title: '毛利',
      className: 'text-right',
      render: (r) => {
        const g = Number(r.grossProfit || 0);
        return <Money value={g} className={g < 0 ? 'text-bad' : 'text-ok'} />;
      },
    },
    {
      key: 'priceAuditStatus',
      title: '审核状态',
      render: (r) => {
        const s = r.priceAuditStatus || 'pending';
        if (s === 'approved') return <StatusTag tone="ok">已通过 · 可打印</StatusTag>;
        if (s === 'rejected') return <StatusTag tone="bad">已驳回</StatusTag>;
        return <StatusTag tone="warn">待审核</StatusTag>;
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => <ActionLink onClick={() => router.push(`/finance/sale-audit/${r._id}`)}>进入审核</ActionLink>,
    },
  ];

  return (
    <PageShell title="销售单据审核" subtitle="财务审核销售单的价格与数量，通过后销售单方可打印与出库">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="单据总数" value={pagination.count} unit="张" tone="accent" />
        <MetricCard label="本页金额" value={data.reduce((s, r) => s + Number(r.totalAmount || 0), 0)} unit="元" />
        <MetricCard
          label="本页毛利"
          value={data.reduce((s, r) => s + Number(r.grossProfit || 0), 0)}
          unit="元"
          delta={data.some((r) => Number(r.grossProfit || 0) < 0) ? { text: '含负毛利单据', tone: 'bad' } : undefined}
        />
      </div>

      <div className="mt-4">
        <Toolbar>
          <FilterChip
            active={statusFilter === 'pending'}
            onClick={() => setStatusFilter('pending')}
          >
            待审核
          </FilterChip>
          <FilterChip active={statusFilter === 'approved'} onClick={() => setStatusFilter('approved')}>
            已通过
          </FilterChip>
          <FilterChip active={statusFilter === 'rejected'} onClick={() => setStatusFilter('rejected')}>
            已驳回
          </FilterChip>
          <FilterChip active={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>
            全部
          </FilterChip>
          <span className="ml-auto text-cn-xs text-ink-3">审核通过后可在销售单详情中打印</span>
        </Toolbar>
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="没有匹配的单据" description="切换筛选条件，或等待业务员提交新单" />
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
