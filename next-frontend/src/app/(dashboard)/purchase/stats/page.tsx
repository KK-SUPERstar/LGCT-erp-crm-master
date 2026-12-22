'use client';

import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, BarRow } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';

export default function PurchaseStatsPage() {
  const [totalAmount, setTotalAmount] = useState(0);
  const [count, setCount] = useState(0);
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    http
      .get('purchase/analytics')
      .then((res) => {
        const result = res.data?.result || {};
        setTotalAmount(Number(result.totalAmount || result.total || 0));
        setCount(Number(result.count || result.totalCount || 0));
        setList(result.purchases || result.list || result.orders || result.items || []);
      })
      .catch((e: any) => toast.error(e?.message || '加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const bySupplier = useMemo(() => {
    const map = new Map<string, number>();
    list.forEach((r) => {
      const name = r.supplierName || (typeof r.supplier === 'object' ? r.supplier?.name : '') || '未指定供应商';
      map.set(name, (map.get(name) || 0) + Number(r.totalAmount ?? r.amount ?? 0));
    });
    const rows = Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { rows, max: Math.max(1, ...rows.map((r) => r[1])) };
  }, [list]);

  const columns: Column[] = [
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => (
        <span className="text-cn-sm text-ink">
          {r.supplierName || (typeof r.supplier === 'object' ? r.supplier?.name : '') || '—'}
        </span>
      ),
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
      render: (r) => <Money value={Number(r.totalAmount ?? r.amount ?? 0)} className="text-cn-base font-semibold text-ink" />,
    },
  ];

  return (
    <PageShell title="采购统计" subtitle="按供应商与单据汇总的采购金额">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="采购总金额"
          tone="accent"
          value={`¥ ${totalAmount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint="不含已作废单据"
        />
        <MetricCard label="采购单据数" value={count} unit="单" />
        <MetricCard
          label="平均单值"
          value={`¥ ${(count > 0 ? totalAmount / count : 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`}
          hint="总额 / 单据数"
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <SectionCard title="供应商占比" hint="按采购金额 Top 8">
            {bySupplier.rows.length === 0 ? (
              <EmptyState title="暂无供应商数据" />
            ) : (
              <div className="space-y-3">
                {bySupplier.rows.map(([name, amount]) => (
                  <BarRow
                    key={name}
                    label={name}
                    value={Math.round(amount)}
                    total={bySupplier.max}
                    amount={`¥ ${amount.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`}
                  />
                ))}
              </div>
            )}
          </SectionCard>
        </div>
        <div className="lg:col-span-8">
          <SectionCard title="采购单据列表" padding={false}>
            {list.length === 0 ? (
              <EmptyState title="暂无采购单据" />
            ) : (
              <DataTable columns={columns} data={list} rowKey={(r) => r._id || `${r.date}-${r.supplierName || r.supplier}`} loading={loading} />
            )}
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
