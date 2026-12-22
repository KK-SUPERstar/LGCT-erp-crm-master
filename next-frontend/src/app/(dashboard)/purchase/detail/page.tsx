'use client';

import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export default function PurchaseDetailPage() {
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [supplier, setSupplier] = useState<string>('');
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    http.get('supplier/listAll')
      .then((r) => setSuppliers(r.data?.result || []))
      .catch(() => {});
  }, []);

  const loadDetail = async (supplierId: string) => {
    if (!supplierId) return;
    setLoading(true);
    try {
      const res = await http.get('purchase/detail', { params: { supplier: supplierId } });
      if (res.data?.success) setData(res.data.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  };

  const summary = useMemo(() => {
    const amount = data.reduce((s, r) => s + Number(r.quantity || 0) * Number(r.costPrice || 0), 0);
    const qty = data.reduce((s, r) => s + Number(r.quantity || 0), 0);
    const last = data.reduce<string>((acc, r) => {
      const d = r.date ? dayjs(r.date) : null;
      if (!d || !d.isValid()) return acc;
      return !acc || d.isAfter(dayjs(acc)) ? d.format('YYYY-MM-DD') : acc;
    }, '');
    return { amount, qty, last: last || '—' };
  }, [data]);

  const columns: Column[] = [
    {
      key: 'number',
      title: '采购单',
      render: (r) => <span className="num text-cn-sm text-ink">#{String(r.purchase?.number || r.number || '—').replace(/\.0+$/, '')}</span>,
    },
    {
      key: 'date',
      title: '日期',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'product',
      title: '商品',
      render: (r) => <span className="text-cn-sm text-ink">{r.product?.name || r.product || '—'}</span>,
    },
    {
      key: 'quantity',
      title: '数量',
      className: 'text-right',
      render: (r) => <Num>{Number(r.quantity || 0)}</Num>,
    },
    {
      key: 'costPrice',
      title: '进价',
      className: 'text-right',
      render: (r) => <Num className="text-ink-2">{Number(r.costPrice || 0).toFixed(2)}</Num>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={Number(r.quantity || 0) * Number(r.costPrice || 0)} className="text-cn-base font-semibold text-ink" />,
    },
  ];

  return (
    <PageShell title="采购明细查询" subtitle="按供应商查看历史采购行，用于比价与对账">
      <div className="mb-4">
        <Toolbar>
          <div className="w-64 space-y-1.5">
            <Label className="text-cn-xs text-ink-3">供应商</Label>
            <Select
              value={supplier}
              onValueChange={(v) => {
                setSupplier(v);
                loadDetail(v);
              }}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="选择供应商" />
              </SelectTrigger>
              <SelectContent>
                {suppliers.map((c) => (
                  <SelectItem key={c._id} value={c._id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {supplier && (
            <span className="ml-auto text-cn-xs text-ink-3">
              最近采购 <span className="num text-ink-2">{summary.last}</span>
            </span>
          )}
        </Toolbar>
      </div>

      {supplier ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MetricCard
              label="采购金额合计"
              tone="accent"
              value={`¥ ${summary.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            />
            <MetricCard label="采购数量合计" value={summary.qty} unit="件" />
            <MetricCard label="明细行数" value={data.length} unit="行" />
          </div>
          <div className="mt-4">
            <SectionCard padding={false}>
              {data.length === 0 ? (
                <EmptyState title="该供应商暂无采购记录" description="换个供应商，或先去新增采购入库单" />
              ) : (
                <DataTable columns={columns} data={data} rowKey={(r) => `${r.purchaseId}-${r.productId}`} loading={loading} />
              )}
            </SectionCard>
          </div>
        </>
      ) : (
        <SectionCard>
          <EmptyState title="先选择供应商" description="选定后按单号列出该供应商的全部采购明细" />
        </SectionCard>
      )}
    </PageShell>
  );
}
