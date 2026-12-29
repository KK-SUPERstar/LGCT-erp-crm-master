'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { get, post, del, http } from '@/lib/api';
import { PageShell, Drawer, FilterChip, KeyValue, ProgressBar } from '@/components/kit';
import { Money, ActionLink, StatusTag, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Search, Download } from 'lucide-react';
import { exportCsv } from '@/lib/export-csv';

type FilterKey = 'all' | 'pending' | 'approved' | 'outbound' | 'done' | 'cancelled';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待审核' },
  { key: 'approved', label: '已审核' },
  { key: 'outbound', label: '已出库' },
  { key: 'done', label: '已完成' },
  { key: 'cancelled', label: '已取消' },
];

/** 由状态字段推导展示状态（只做展示，不改数据） */
function deriveStage(r: any): {
  key: string;
  text: string;
  tone: 'neutral' | 'brand' | 'ok' | 'warn' | 'bad';
  progress: number;
} {
  if (r.status === 'cancelled') return { key: 'cancelled', text: '已取消', tone: 'bad', progress: 0 };
  if (r.status === 'draft') return { key: 'draft', text: '草稿', tone: 'neutral', progress: 0 };
  const audit = r.priceAuditStatus || 'pending';
  if (audit === 'pending') return { key: 'pending', text: '待审核', tone: 'warn', progress: 0 };
  if (audit === 'rejected') return { key: 'rejected', text: '已驳回', tone: 'bad', progress: 0 };
  const paid = Number(r.paidAmount || 0);
  const total = Number(r.totalAmount || 0);
  if (r.deliveryStatus === 'confirmed' && paid >= total - 0.005 && total > 0)
    return { key: 'done', text: '已完成', tone: 'ok', progress: 100 };
  if (r.deliveryStatus === 'confirmed') return { key: 'outbound', text: '已出库', tone: 'brand', progress: 100 };
  return { key: 'approved', text: '已审核', tone: 'brand', progress: 0 };
}

const PILL_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'brand' | 'neutral'> = {
  ok: 'ok',
  brand: 'brand',
  warn: 'warn',
  bad: 'bad',
  neutral: 'neutral',
};

export default function SaleListPage() {
  const router = useRouter();
  const [allData, setAllData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [q, setQ] = useState('');
  const [payTarget, setPayTarget] = useState<any | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [paying, setPaying] = useState(false);
  const [detailTarget, setDetailTarget] = useState<any | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  const load = useCallback(async (keyword = q) => {
    setLoading(true);
    try {
      const list = await get<any[]>('sale/list', { page: 1, items: 200, q: keyword.trim() || undefined });
      setAllData(list || []);
      setSelectedKeys([]);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data = useMemo(() => {
    if (filter === 'all') return allData;
    return allData.filter((r) => deriveStage(r).key === filter);
  }, [allData, filter]);

  useEffect(() => {
    setSelectedKeys([]);
  }, [filter]);

  const totalAmount = useMemo(() => data.reduce((s, r) => s + Number(r.totalAmount || 0), 0), [data]);
  const outstandingAmount = useMemo(
    () =>
      data.reduce(
        (s, r) =>
          s + Math.max(0, Number(r.totalAmount || 0) - Number(r.paidAmount || 0) - Number(r.returnDeducted || 0)),
        0
      ),
    [data]
  );

  const handleDelete = async (id: string) => {
    if (!window.confirm('确认删除该销售单？已收款单据不允许删除。')) return;
    try {
      await del(`sale/delete/${id}`);
      toast.success('已删除');
      load();
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const handleCancel = async (id: string) => {
    const reason = window.prompt('请输入作废原因（未出库且未收款的单据可作废）');
    if (reason === null) return;
    try {
      await http.patch(`sale/cancel/${id}`, { reason: reason.trim() || undefined });
      toast.success('销售单已作废');
      load();
    } catch (e: any) {
      toast.error(e?.message || '作废失败');
    }
  };

  const handleConfirm = async (id: string) => {
    try {
      await http.patch(`sale/confirm/${id}`);
      toast.success('销售单已确认');
      load();
    } catch (e: any) {
      toast.error(e?.message || '确认失败');
    }
  };

  const openPay = (record: any) => {
    const outstanding = Math.max(
      0,
      (record.totalAmount || 0) - (record.paidAmount || 0) - (record.returnDeducted || 0)
    );
    setPayTarget(record);
    setPayAmount(Number(outstanding.toFixed(2)));
  };

  const submitPay = async () => {
    if (!payTarget || payAmount <= 0) return;
    setPaying(true);
    try {
      await post('payment/create', {
        sale: payTarget._id,
        client: payTarget.client?._id || payTarget.client,
        amount: Number(payAmount),
        date: new Date().toISOString(),
        description: `销售单收款 #${payTarget.number || ''}`,
      });
      toast.success('收款成功');
      setPayTarget(null);
      load();
    } catch (e: any) {
      toast.error(e?.message || '收款失败');
    } finally {
      setPaying(false);
    }
  };

  const columns: Column[] = [
    {
      key: 'number',
      title: '订单号',
      render: (r) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ActionLink tone="primary" onClick={() => router.push(`/sale/print/${r._id}`)}>
            <span className="num">#{r.number}</span>
          </ActionLink>
        </div>
      ),
    },
    { key: 'client', title: '客户', render: (r) => <span className="text-ink">{r.client?.name || '—'}</span> },
    {
      key: 'items',
      title: '商品',
      render: (r) => <span className="num text-cn-xs text-ink-3">{(r.items || []).length} 行</span>,
    },
    {
      key: 'date',
      title: '下单人 / 时间',
      render: (r) => (
        <div>
          <div className="text-cn-sm text-ink-2">{r.createdBy?.name || '—'}</div>
          <div className="num text-cn-xs text-ink-3">
            {r.date
              ? new Date(r.date).toLocaleString('zh-CN', {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'stage',
      title: '状态',
      render: (r) => {
        const st = deriveStage(r);
        return <StatusTag tone={PILL_TONE[st.tone]}>{st.text}</StatusTag>;
      },
    },
    {
      key: 'audit',
      title: '当前环节',
      render: (r) => {
        const a = r.priceAuditStatus || 'pending';
        return (
          <span className="text-cn-xs text-ink-2">
            {a === 'approved' ? '财务已审' : a === 'rejected' ? '财务驳回' : '财务审核中'}
          </span>
        );
      },
    },
    {
      key: 'progress',
      title: '发货进度',
      render: (r) => (
        <div className="w-28">
          <ProgressBar percent={deriveStage(r).progress} />
        </div>
      ),
    },
    {
      key: 'totalAmount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} />,
    },
    {
      key: 'paidAmount',
      title: '已收',
      className: 'text-right',
      render: (r) => <Money value={r.paidAmount} className="text-ink-2" />,
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <ActionLink onClick={() => router.push(`/sale/print/${r._id}`)}>详情</ActionLink>
          {r.status === 'draft' && (r.priceAuditStatus || 'pending') === 'approved' && (
            <ActionLink tone="primary" onClick={() => handleConfirm(r._id)}>确认</ActionLink>
          )}
          {r.status !== 'draft' && r.paymentStatus !== 'paid' && <ActionLink tone="primary" onClick={() => openPay(r)}>收款</ActionLink>}
          {r.status !== 'cancelled' && (
            <>
              <ActionLink tone="danger" onClick={() => handleCancel(r._id)}>作废</ActionLink>
              <ActionLink tone="danger" onClick={() => handleDelete(r._id)}>删除</ActionLink>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="销售订单"
      subtitle="提交后进入财务审核，审核通过后仓库按单出库；收款与出库状态在列表中实时反映"
      actions={
        <Button asChild>
          <Link href="/sale/create">
            <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建销售订单
          </Link>
        </Button>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72 max-w-full">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
            strokeWidth={1.5}
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="单号 / 客户名称"
            className="h-9 bg-surface pl-8"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) => (
            <FilterChip
              key={f.key}
              active={filter === f.key}
              onClick={() => setFilter(f.key)}
              count={f.key === 'all' ? allData.length : undefined}
            >
              {f.label}
            </FilterChip>
          ))}
        </div>
        <span className="ml-auto text-cn-xs text-ink-3">
          合计 <span className="num text-ink-2"><Money value={totalAmount} /></span>
          <span className="mx-2">·</span>
          未结 <span className="num text-ink-2"><Money value={outstandingAmount} /></span>
        </span>
      </div>

      {data.length === 0 && !loading ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState title="没有符合条件的销售单" description="调整筛选条件，或新建第一张订单" />
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={data}
          rowKey={(r) => r._id}
          loading={loading}
          onRowClick={(r) => setDetailTarget(r)}
          selectable
          selectedKeys={selectedKeys}
          onSelectionChange={setSelectedKeys}
          stickyFirstColumn
          maxHeight="calc(100vh - 360px)"
          bulkActions={(rows) => (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                exportCsv(
                  `销售订单-${new Date().toISOString().slice(0, 10)}`,
                  rows,
                  [
                    { key: 'number', title: '单号' },
                    { value: (r) => r.client?.name, title: '客户' },
                    { value: (r) => (r.items || []).length, title: '商品行数' },
                    { value: (r) => deriveStage(r).text, title: '状态' },
                    { key: 'totalAmount', title: '金额' },
                    { key: 'paidAmount', title: '已收' },
                  ]
                )
              }
            >
              <Download className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 导出所选
            </Button>
          )}
          footer={
            <>
              <span>
                本期未结金额 <span className="num font-medium text-ink-2"><Money value={outstandingAmount} /></span>
              </span>
              <span>
                共 <span className="num">{data.length}</span> 条记录
              </span>
            </>
          }
        />
      )}

      <Drawer
        open={!!detailTarget}
        onOpenChange={(o) => !o && setDetailTarget(null)}
        title={detailTarget ? `销售单 #${detailTarget.number}` : '销售单详情'}
        description={detailTarget ? `${detailTarget.client?.name || '—'} · ${deriveStage(detailTarget).text}` : undefined}
        width={560}
        footer={
          detailTarget ? (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => router.push(`/sale/print/${detailTarget._id}`)}>
                完整单据
              </Button>
              {detailTarget.paymentStatus !== 'paid' && detailTarget.status !== 'cancelled' && (
                <Button
                  onClick={() => {
                    const record = detailTarget;
                    setDetailTarget(null);
                    openPay(record);
                  }}
                >
                  登记收款
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {detailTarget && (
          <div className="space-y-5">
            <div className="rounded-card border border-line px-4 py-3">
              <KeyValue label="客户">{detailTarget.client?.name || '—'}</KeyValue>
              <KeyValue label="单据金额"><Money value={detailTarget.totalAmount} /></KeyValue>
              <KeyValue label="已收款"><Money value={detailTarget.paidAmount} /></KeyValue>
              <KeyValue label="退货抵扣"><Money value={detailTarget.returnDeducted || 0} /></KeyValue>
              <KeyValue label="未结金额">
                <Money
                  value={Math.max(
                    0,
                    Number(detailTarget.totalAmount || 0) -
                      Number(detailTarget.paidAmount || 0) -
                      Number(detailTarget.returnDeducted || 0)
                  )}
                  className="font-semibold text-ink"
                />
              </KeyValue>
              <KeyValue label="当前状态"><StatusTag tone={PILL_TONE[deriveStage(detailTarget).tone]}>{deriveStage(detailTarget).text}</StatusTag></KeyValue>
              <KeyValue label="下单时间">
                <span className="num">
                  {detailTarget.date ? new Date(detailTarget.date).toLocaleString('zh-CN') : '—'}
                </span>
              </KeyValue>
            </div>

            <div>
              <p className="mb-2 text-cn-xs font-medium text-ink-2">商品明细</p>
              {(detailTarget.items || []).length === 0 ? (
                <p className="rounded-card border border-line px-4 py-4 text-cn-sm text-ink-3">该单没有明细行</p>
              ) : (
                <ul className="divide-y divide-line-subtle rounded-card border border-line">
                  {(detailTarget.items || []).map((it: any, i: number) => (
                    <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-cn-sm">
                      <span className="min-w-0 truncate text-ink">{it.product?.name || it.name || '商品'}</span>
                      <span className="num shrink-0 text-cn-xs text-ink-3">
                        {Number(it.quantity || 0)} × ¥{Number(it.price || 0).toFixed(2)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Drawer>

      <Drawer
        open={!!payTarget}
        onOpenChange={(o) => !o && setPayTarget(null)}
        title="登记收款"
        description={`销售单 #${payTarget?.number || ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPayTarget(null)}>
              取消
            </Button>
            <Button onClick={submitPay} disabled={paying}>
              {paying ? '收款中…' : '确认收款'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-card border border-line px-4 py-3">
            <KeyValue label="单据金额"><Money value={payTarget?.totalAmount} /></KeyValue>
            <KeyValue label="已收金额"><Money value={payTarget?.paidAmount} /></KeyValue>
            <KeyValue label="退货抵扣"><Money value={payTarget?.returnDeducted} /></KeyValue>
            <KeyValue label="未结金额">
              <Money
                value={(payTarget?.totalAmount || 0) - (payTarget?.paidAmount || 0) - (payTarget?.returnDeducted || 0)}
                className="font-medium text-ink"
              />
            </KeyValue>
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">本次收款金额</Label>
            <Input
              type="number"
              className="num text-cn-title"
              value={payAmount}
              onChange={(e) => setPayAmount(Number(e.target.value))}
            />
            <p className="mt-1.5 text-cn-xs text-ink-3">收款金额不得超过未结金额，登记后会同步回销售单。</p>
          </div>
        </div>
      </Drawer>
    </PageShell>
  );
}

