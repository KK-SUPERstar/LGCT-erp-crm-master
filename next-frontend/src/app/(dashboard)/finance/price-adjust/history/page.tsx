'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard } from '@/components/kit';
import { Money, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { History } from 'lucide-react';

export default function PriceAdjustHistoryPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('pricechange/list', { params: { page, items: 10 } });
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

  const ups = data.filter((r) => Number(r.newPrice || 0) > Number(r.oldPrice || 0)).length;
  const downs = data.filter((r) => Number(r.newPrice || 0) < Number(r.oldPrice || 0)).length;

  const columns: Column[] = [
    {
      key: 'product',
      title: '商品',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-cn-sm text-ink">{r.product?.name || '—'}</p>
          <p className="num truncate text-cn-xs text-ink-3">{r.product?.barcode || ''}</p>
        </div>
      ),
    },
    {
      key: 'oldPrice',
      title: '原价',
      className: 'text-right',
      render: (r) => <Money value={r.oldPrice} className="text-ink-3 line-through" />,
    },
    {
      key: 'newPrice',
      title: '新价',
      className: 'text-right',
      render: (r) => <Money value={r.newPrice} className="text-ink" />,
    },
    {
      key: 'delta',
      title: '变动',
      className: 'text-right',
      render: (r) => {
        const d = Number(r.newPrice || 0) - Number(r.oldPrice || 0);
        if (!d) return <span className="text-cn-xs text-ink-3">—</span>;
        return (
          <span className={`num text-cn-xs ${d > 0 ? 'text-warn' : 'text-ok'}`}>
            {d > 0 ? '+' : ''}
            {d.toFixed(2)}
          </span>
        );
      },
    },
    {
      key: 'reason',
      title: '原因',
      render: (r) => <span className="text-cn-xs text-ink-2">{r.reason || '—'}</span>,
    },
    {
      key: 'date',
      title: '调价时间',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD HH:mm') : '—'}</span>,
    },
  ];

  return (
    <PageShell
      title="历史调价"
      subtitle="商品价格变更记录，用于追溯毛利变化"
      actions={
        <Button variant="outline" asChild>
          <Link href="/finance/price-adjust">
            <History className="mr-1 h-4 w-4" strokeWidth={1.5} /> 发起调价
          </Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="调价记录" value={pagination.count} unit="条" tone="accent" />
        <MetricCard label="本页上调" value={ups} unit="条" />
        <MetricCard label="本页下调" value={downs} unit="条" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="暂无调价记录" description="在调价管理中提交一次改价后会出现" />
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
