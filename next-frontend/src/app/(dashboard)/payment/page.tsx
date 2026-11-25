'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Input } from '@/components/ui/input';
import { Search } from 'lucide-react';

export default function PaymentListPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [kw, setKw] = useState('');
  const [chip, setChip] = useState<'all' | 'month'>('all');

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('payment/list', { params: { page, items: 10 } });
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
  }, [load]);

  const rows = useMemo(() => {
    let list = data;
    if (chip === 'month') list = list.filter((r) => dayjs(r.date).isSame(dayjs(), 'month'));
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.client?.name || ''}${r.description || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const monthTotal = useMemo(
    () => data.filter((r) => dayjs(r.date).isSame(dayjs(), 'month')).reduce((s, r) => s + Number(r.amount || 0), 0),
    [data]
  );

  const columns: Column[] = [
    { key: 'number', title: '单号', render: (r) => <span className="num text-cn-sm text-ink">#{r.number}</span> },
    {
      key: 'date',
      title: '收款日期',
      render: (r) => <span className="num text-cn-xs text-ink-2">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => (
        <span className="text-cn-sm text-ink">{r.client?.name || (typeof r.client === 'string' ? r.client : '—')}</span>
      ),
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-cn-base font-semibold text-ok" />,
    },
    {
      key: 'related',
      title: '关联单据',
      render: (r) => {
        const parts: string[] = [];
        if (r.invoice?.number) parts.push(`发票 #${r.invoice.number}`);
        if (r.sale?.number) parts.push(`销售 #${r.sale.number}`);
        return parts.length ? (
          <span className="num text-cn-xs text-ink-2">{parts.join(' · ')}</span>
        ) : (
          <span className="text-cn-xs text-ink-3">—</span>
        );
      },
    },
    {
      key: 'description',
      title: '说明',
      render: (r) => <span className="text-cn-xs text-ink-3">{r.description || '—'}</span>,
    },
  ];

  return (
    <PageShell title="收款记录" subtitle="每一笔客户回款，按时间倒序">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="本月收款"
          tone="accent"
          value={`¥ ${monthTotal.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint="含所有渠道回款"
        />
        <MetricCard label="收款笔数（本页）" value={data.length} unit="笔" />
        <MetricCard label="全部记录" value={pagination.count} unit="笔" hint="含历史往来" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="单号 / 客户 / 说明"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'month'} onClick={() => setChip('month')}>
            本月
          </FilterChip>
          <span className="ml-auto text-cn-xs text-ink-3">
            数据来自销售收款与发票核销，登记请到销售订单详情或发票页
          </span>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="暂无收款记录" description="在销售订单中登记收款后，这里会自动出现" />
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
    </PageShell>
  );
}
