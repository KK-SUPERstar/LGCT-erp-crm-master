'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Drawer, FormGroup } from '@/components/kit';
import { Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';

const fmtNo = (v: any) => String(v ?? '').replace(/\.0+$/, '');

export default function PurchaseReturnListPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [summary, setSummary] = useState({ count: 0, amount: 0 });
  const [target, setTarget] = useState<any | null>(null);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('purchasereturn/list', { params: { page, items: 10 } });
      const body = res.data;
      if (body.success) {
        setData(body.result || []);
        if (body.pagination) setPagination({ page, count: body.pagination.count, size: body.pagination.size || 10 });
        if (body.summary) setSummary({ count: body.summary.count || 0, amount: Number(body.summary.amount) || 0 });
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

  const pageQty = useMemo(() => data.reduce((s, r) => s + Number(r.totalQty || 0), 0), [data]);

  const columns: Column[] = [
    {
      key: 'number',
      title: '退货单号',
      render: (r) => <span className="num text-cn-sm text-ink">#{fmtNo(r.number)}</span>,
    },
    {
      key: 'date',
      title: '日期',
      render: (r) => <span className="num text-cn-xs text-ink-2">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => <span className="text-cn-sm text-ink-2">{r.supplierName || '—'}</span>,
    },
    {
      key: 'purchase',
      title: '关联采购单',
      render: (r) =>
        r.purchaseNumber ? (
          <span className="num text-cn-xs text-ink-2">#{fmtNo(r.purchaseNumber)}</span>
        ) : (
          <span className="text-cn-xs text-ink-3">历史单未关联</span>
        ),
    },
    {
      key: 'items',
      title: '商品 / 数量',
      render: (r) => (
        <div className="flex flex-col">
          <Num className="text-cn-sm text-ink">{Number(r.totalQty || 0)}</Num>
          <span className="text-cn-xs text-ink-3">{Number(r.itemCount || 0)} 个规格</span>
        </div>
      ),
    },
    {
      key: 'totalAmount',
      title: '退货金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-warn" />,
    },
    {
      key: 'note',
      title: '原因',
      render: (r) => (
        <span className="line-clamp-1 max-w-[220px] text-cn-xs text-ink-3" title={r.note || ''}>
          {r.note || '—'}
        </span>
      ),
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => <ActionLink onClick={() => setTarget(r)}>查看明细</ActionLink>,
    },
  ];

  return (
    <PageShell
      title="采购退货"
      subtitle="仅展示已关联采购单的退货记录；退货金额冲减对应采购单应付，库存按退货明细扣减"
      actions={
        <Button asChild>
          <Link href="/purchase-return/create">
            <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建退货单
          </Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="退货单据" value={summary.count} unit="单" tone="accent" />
        <MetricCard
          label="累计退货金额"
          value={`¥ ${summary.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint="已冲减对应采购单应付"
        />
        <MetricCard label="本页退货数量" value={pageQty} unit="件" hint="当前页明细合计" />
      </div>

      <div className="mt-4">
        <SectionCard title="退货记录" hint="按退货日期倒序" padding={false}>
          {data.length === 0 ? (
            <EmptyState
              title="还没有采购退货单"
              description="在采购单收货后，如有质量问题或超量采购，可在这里发起退货"
            />
          ) : (
            <DataTable
              columns={columns}
              data={data}
              rowKey={(r) => r._id}
              loading={loading}
              pagination={pagination}
              onPageChange={(p) => load(p)}
            />
          )}
        </SectionCard>
      </div>

      <Drawer
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title={target ? `退货单 #${fmtNo(target.number)}` : '退货单'}
        description={target ? `${target.supplierName || ''} · ${target.date ? dayjs(target.date).format('YYYY-MM-DD') : ''}` : ''}
        width={560}
      >
        {target && (
          <>
            <FormGroup title="单据信息">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-control bg-raised px-3 py-2">
                  <p className="text-cn-xs text-ink-3">关联采购单</p>
                  <p className="num text-cn-sm text-ink">{target.purchaseNumber ? `#${fmtNo(target.purchaseNumber)}` : '—'}</p>
                </div>
                <div className="rounded-control bg-raised px-3 py-2">
                  <p className="text-cn-xs text-ink-3">退货金额</p>
                  <Money value={target.totalAmount} className="text-warn" />
                </div>
              </div>
              {target.note && <p className="mt-3 text-cn-xs leading-relaxed text-ink-3">原因：{target.note}</p>}
            </FormGroup>

            <FormGroup title={`退货明细（${target.itemCount || 0} 个规格）`}>
              <table className="w-full text-cn-sm">
                <thead>
                  <tr className="bg-raised text-cn-xs text-ink-2">
                    <th className="px-3 py-2 text-left font-medium">商品</th>
                    <th className="w-20 px-3 py-2 text-right font-medium">数量</th>
                    <th className="w-24 px-3 py-2 text-right font-medium">进价</th>
                    <th className="w-28 px-3 py-2 text-right font-medium">金额</th>
                  </tr>
                </thead>
                <tbody>
                  {(target.items || []).map((it: any, i: number) => (
                    <tr key={`${it.product}-${i}`} className="border-t border-line-subtle">
                      <td className="px-3 py-2">
                        <p className="truncate text-cn-xs text-ink">{it.name || '—'}</p>
                        <p className="num text-cn-xs text-ink-3">{it.barcode || ''}</p>
                      </td>
                      <td className="num px-3 py-2 text-right text-cn-xs text-ink-2">{Number(it.quantity) || 0}</td>
                      <td className="num px-3 py-2 text-right text-cn-xs text-ink-2">¥ {Number(it.costPrice || 0).toFixed(2)}</td>
                      <td className="num px-3 py-2 text-right text-cn-xs text-warn">¥ {Number(it.amount || 0).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </FormGroup>
          </>
        )}
      </Drawer>
    </PageShell>
  );
}
