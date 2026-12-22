'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';

export default function PosTransactionsPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });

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

  const stats = useMemo(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const todayRows = data.filter((r) => dayjs(r.date).format('YYYY-MM-DD') === today);
    const todayAmount = todayRows.reduce((s, r) => s + Number(r.amount || 0), 0);
    const cash = data.filter((r) => (r.paymentMode?.name || r.paymentMode || '').includes('现金').length);
    return { todayRows: todayRows.length, todayAmount, cash };
  }, [data]);

  const columns: Column[] = [
    {
      key: 'number',
      title: '单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    {
      key: 'date',
      title: '收款时间',
      render: (r) => <span className="num text-cn-xs text-ink-2">{r.date ? dayjs(r.date).format('YYYY-MM-DD HH:mm') : '—'}</span>,
    },
    {
      key: 'paymentMode',
      title: '收款方式',
      render: (r) => <span className="text-cn-xs text-ink-2">{r.paymentMode?.name || r.paymentMode || '—'}</span>,
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => <span className="text-cn-xs text-ink-3">{r.client?.name || '散客'}</span>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-ink" />,
    },
  ];

  return (
    <PageShell title="前台收银流水" subtitle="POS 收款记录，与销售单、发票收款同源">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="今日笔数" value={stats.todayRows} unit="笔" tone="accent" />
        <MetricCard label="今日收款" value={stats.todayAmount} unit="元" />
        <MetricCard label="现金笔数（本页）" value={stats.cash} unit="笔" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false} title="收款流水" hint={`共 ${pagination.count} 笔`}>
          {data.length === 0 ? (
            <EmptyState title="暂无收银记录" description="在收银台完成一笔收款后会出现在这里" />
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
