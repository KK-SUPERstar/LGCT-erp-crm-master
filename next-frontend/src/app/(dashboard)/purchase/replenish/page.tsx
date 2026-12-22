'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';

export default function PurchaseReplenishPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    http
      .get('purchase/replenish', { params: { days: 30 } })
      .then((res) => setData(res.data?.result || []))
      .catch((e: any) => toast.error(e?.message || '加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const summary = useMemo(() => {
    const rows = data.map((r) => ({
      ...r,
      gap: Math.max(0, Number(r.minStock || 0) - Number(r.stock || 0)),
      cost: Math.max(0, Number(r.minStock || 0) - Number(r.stock || 0)) * Number(r.costPrice || 0),
    }));
    return {
      rows,
      amount: rows.reduce((s, r) => s + r.cost, 0),
      totalGap: rows.reduce((s, r) => s + r.gap, 0),
    };
  }, [data]);

  const columns: Column[] = [
    {
      key: 'name',
      title: '商品',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-cn-sm text-ink">{r.name}</p>
          <p className="num truncate text-cn-xs text-ink-3">{r.barcode || '—'}</p>
        </div>
      ),
    },
    {
      key: 'stock',
      title: '当前库存',
      className: 'text-right',
      render: (r) => <span className="text-bad"><Num>{Number(r.stock || 0)}</Num></span>,
    },
    {
      key: 'minStock',
      title: '安全库存',
      className: 'text-right',
      render: (r) => <Num className="text-ink-2">{Number(r.minStock || 0)}</Num>,
    },
    {
      key: 'soldLastDays',
      title: '近 30 天销量',
      className: 'text-right',
      render: (r) => <Num className="text-ink-3">{Number(r.soldLastDays || 0)}</Num>,
    },
    {
      key: 'gap',
      title: '建议补货',
      className: 'text-right',
      render: (r) => (
        <Num className="font-semibold text-ink">
          {Math.max(0, Number(r.minStock || 0) - Number(r.stock || 0))}
        </Num>
      ),
    },
    {
      key: 'cost',
      title: '预计成本',
      className: 'text-right',
      render: (r) => (
        <Money
          value={Math.max(0, Number(r.minStock || 0) - Number(r.stock || 0)) * Number(r.costPrice || 0)}
          className="text-ink-2"
        />
      ),
    },
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => (
        <span className="text-cn-xs text-ink-3">
          {r.supplierName || (typeof r.supplier === 'object' ? r.supplier?.name : '') || '—'}
        </span>
      ),
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <Link href="/purchase/create" className="text-cn-xs font-medium text-brand-strong hover:underline">
          去下单
        </Link>
      ),
    },
  ];

  return (
    <PageShell
      title="智能补货"
      subtitle="仅统计已设置安全库存（>0）且当前库存不高于安全库存的商品；近 30 天销量取自销售单明细"
      actions={
        <Button asChild>
          <Link href="/purchase/create">生成采购单</Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="待补货规格" value={summary.rows.length} unit="个" tone="accent" />
        <MetricCard label="建议补货总量" value={summary.totalGap} unit="件" />
        <MetricCard
          label="预计采购成本"
          value={`¥ ${summary.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint="按成本价估算"
        />
      </div>

      <div className="mt-4">
        <SectionCard title="补货清单" hint="按缺口从大到小排列" padding={false}>
          {summary.rows.length === 0 ? (
            <EmptyState title="库存健康" description="当前没有低于安全库存的规格" />
          ) : (
            <DataTable columns={columns} data={summary.rows} rowKey={(r) => r._id || r.name} loading={loading} />
          )}
        </SectionCard>
      </div>
    </PageShell>
  );
}
