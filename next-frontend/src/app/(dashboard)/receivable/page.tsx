'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, KeyValue, FormGroup } from '@/components/kit';
import { StatusTag, Money, EmptyState, Num, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Search, Receipt, FileText, ShoppingCart, Download } from 'lucide-react';
import { exportCsv } from '@/lib/export-csv';

/** 应收余额：优先用后端统一口径字段，老数据兜底自行计算 */
const outstanding = (r: any) =>
  Math.max(0, Number(r?.outstanding ?? (Number(r?.totalAmount || 0) - Number(r?.paidAmount || 0) - Number(r?.returnDeducted || 0))));

const RECEIPT_LABEL: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' }> = {
  confirmed: { text: '已回单', tone: 'ok' },
  rejected: { text: '已驳回', tone: 'bad' },
  pending: { text: '待回单', tone: 'warn' },
};

const SETTLE_LABEL: Record<string, { text: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  settled: { text: '已核销', tone: 'ok' },
  partial: { text: '部分核销', tone: 'warn' },
  open: { text: '未核销', tone: 'neutral' },
};

const AR_LABEL: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' }> = {
  confirmed: { text: '已确认', tone: 'ok' },
  pending: { text: '待确认', tone: 'warn' },
  rejected: { text: '已驳回', tone: 'bad' },
};

type ChipKey = 'all' | 'receipt' | 'invoice' | 'overdue';

export default function ReceivablePage() {
  const router = useRouter();
  const [data, setData] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [chip, setChip] = useState<ChipKey>('all');
  const [q, setQ] = useState('');
  const [kw, setKw] = useState('');

  const [receiptTarget, setReceiptTarget] = useState<any | null>(null);
  const [receiptNote, setReceiptNote] = useState('');
  const [receipting, setReceipting] = useState(false);
  const [confirmingAr, setConfirmingAr] = useState<string | null>(null);
  const [batchConfirming, setBatchConfirming] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [detailTarget, setDetailTarget] = useState<any | null>(null);
  const deepLinkDone = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, clientRes] = await Promise.all([
        http.get('sale/receivables'),
        http.get('client/listAll').catch(() => null),
      ]);
      if (res.data?.success) setData(res.data.result || []);
      if (clientRes?.data?.success) setClients(clientRes.data.result || []);
      setSelectedKeys([]);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** 客户账期映射：账龄按「到期日」而不是固定 30 天 */
  const creditDaysOf = useCallback(
    (clientRef: any) => {
      const id = typeof clientRef === 'string' ? clientRef : clientRef?._id;
      const hit = clients.find((c) => c._id === id);
      const days = Number(hit?.creditDays);
      return Number.isFinite(days) && days > 0 ? days : 30;
    },
    [clients]
  );

  const dueDateOf = useCallback(
    (r: any) => dayjs(r.date || r.created).add(creditDaysOf(r.client), 'day'),
    [creditDaysOf]
  );

  const summary = useMemo(() => {
    const sales = data.filter((r) => r.docType === 'sale');
    const invoices = data.filter((r) => r.docType === 'invoice');
    const total = data.reduce((s, r) => s + outstanding(r), 0);
    const receiptPending = sales.filter((r) => (r.receiptStatus || 'pending') !== 'confirmed' && outstanding(r) > 0).length;
    const overdueRows = sales.filter((r) => outstanding(r) > 0 && dueDateOf(r).isBefore(dayjs(), 'day'));
    const overdueAmount = overdueRows.reduce((s, r) => s + outstanding(r), 0);
    const pendingAr = sales.filter((r) => (r.receivableStatus || 'pending') === 'pending').length;
    return { total, receiptPending, overdueRows: overdueRows.length, overdueAmount, invoices: invoices.length, sales: sales.length, pendingAr };
  }, [data, dueDateOf]);

  const filtered = useMemo(() => {
    let rows = data;
    if (chip === 'receipt') rows = rows.filter((r) => r.docType === 'sale' && (r.receiptStatus || 'pending') !== 'confirmed');
    if (chip === 'invoice') rows = rows.filter((r) => r.docType === 'invoice');
    if (chip === 'overdue')
      rows = rows.filter(
        (r) => r.docType === 'sale' && outstanding(r) > 0 && dueDateOf(r).isBefore(dayjs(), 'day')
      );
    if (kw.trim()) {
      const k = kw.trim();
      rows = rows.filter((r) => `${r.number || ''}${r.client?.name || ''}`.includes(k));
    }
    return rows;
  }, [data, chip, kw, dueDateOf]);

  useEffect(() => {
    setSelectedKeys([]);
  }, [chip, kw]);

  // 首页逾期队列 / 命令面板直达：?filter=overdue、?focus=<id>
  useEffect(() => {
    if (deepLinkDone.current || data.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('filter') === 'overdue') setChip('overdue');
    const focus = params.get('focus');
    if (focus) {
      const row = data.find((r) => r._id === focus);
      if (row) setDetailTarget(row);
    }
    deepLinkDone.current = true;
  }, [data]);

  const submitReceipt = async () => {
    if (!receiptTarget) return;
    setReceipting(true);
    try {
      await http.patch(`sale/receivable/${receiptTarget._id}/receipt`, { action: 'confirm', note: receiptNote });
      toast.success('回单已确认');
      setReceiptTarget(null);
      load();
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setReceipting(false);
    }
  };

  const confirmAr = async (r: any) => {
    setConfirmingAr(r._id);
    try {
      await http.patch(`sale/receivable/${r._id}`, { action: 'confirm' });
      toast.success('应收已确认，可继续收款');
      load();
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setConfirmingAr(null);
    }
  };

  const confirmAllAr = async () => {
    const pending = data.filter((r) => r.docType === 'sale' && (r.receivableStatus || 'pending') === 'pending');
    if (pending.length === 0) return;
    setBatchConfirming(true);
    try {
      let done = 0;
      const failed: string[] = [];
      for (const r of pending) {
        try {
          await http.patch(`sale/receivable/${r._id}`, { action: 'confirm' });
          done += 1;
        } catch (e: any) {
          failed.push(`${r.number || r._id}: ${e?.message || '失败'}`);
        }
      }
      if (failed.length) {
        toast.warning(`已确认 ${done} 单，${failed.length} 单失败：${failed.slice(0, 3).join('；')}${failed.length > 3 ? ' 等' : ''}`);
      } else {
        toast.success(`已确认应收 ${done} 单`);
      }
      load();
    } finally {
      setBatchConfirming(false);
    }
  };

  const confirmSelected = async () => {
    const pending = data.filter(
      (r) =>
        selectedKeys.includes(r._id) &&
        r.docType === 'sale' &&
        (r.receivableStatus || 'pending') === 'pending'
    );
    if (!pending.length) return toast.warning('所选单据中没有待确认应收');
    setBatchConfirming(true);
    try {
      let done = 0;
      const failed: string[] = [];
      for (const r of pending) {
        try {
          await http.patch(`sale/receivable/${r._id}`, { action: 'confirm' });
          done += 1;
        } catch (e: any) {
          failed.push(`${r.number || r._id}: ${e?.message || '失败'}`);
        }
      }
      if (failed.length) toast.warning(`已确认 ${done} 单，${failed.length} 单失败`);
      else toast.success(`已确认应收 ${done} 单`);
      load();
    } finally {
      setBatchConfirming(false);
    }
  };

  const columns: Column[] = [
    {
      key: 'number',
      title: '单号',
      render: (r) => <span className="num text-cn-sm text-ink">#{r.number}</span>,
    },
    {
      key: 'docType',
      title: '类型',
      render: (r) =>
        r.docType === 'invoice' ? (
          <StatusTag tone="neutral">
            <FileText className="mr-1 inline h-3 w-3" strokeWidth={1.5} />发票
          </StatusTag>
        ) : (
          <StatusTag tone="brand">
            <ShoppingCart className="mr-1 inline h-3 w-3" strokeWidth={1.5} />销售
          </StatusTag>
        ),
    },
    { key: 'client', title: '客户', render: (r) => <span className="text-cn-sm text-ink">{r.client?.name || '—'}</span> },
    {
      key: 'receivableStatus',
      title: '应收确认',
      render: (r) => {
        if (r.docType === 'invoice') return <span className="text-ink-3">—</span>;
        const m = AR_LABEL[r.receivableStatus || 'pending'] || AR_LABEL.pending;
        return <StatusTag tone={m.tone}>{m.text}</StatusTag>;
      },
    },
    {
      key: 'date',
      title: '下单 / 到期',
      render: (r) => {
        const due =
          r.docType === 'invoice'
            ? r.expiredDate
              ? dayjs(r.expiredDate)
              : null
            : dueDateOf(r);
        const overdue = !!due && outstanding(r) > 0 && due.isBefore(dayjs(), 'day');
        return (
          <div className="leading-tight">
            <div className="num text-cn-xs text-ink-2">{dayjs(r.date).format('YYYY-MM-DD')}</div>
            <div className={overdue ? 'num text-cn-xs font-medium text-bad' : 'num text-cn-xs text-ink-3'}>
              {due ? due.format('YYYY-MM-DD') : '—'}
              {overdue ? ` · 逾期${due ? dayjs().diff(due, 'day') : 0}天` : ''}
            </div>
          </div>
        );
      },
    },
    {
      key: 'totalAmount',
      title: '单据金额',
      className: 'text-right',
      render: (r) => <Num>{Number(r.totalAmount || 0).toFixed(2)}</Num>,
    },
    {
      key: 'paidAmount',
      title: '已收 / 退货',
      className: 'text-right',
      render: (r) => (
        <div className="leading-tight">
          <div className="text-ok"><Num>{Number(r.paidAmount || 0).toFixed(2)}</Num></div>
          {Number(r.returnDeducted || 0) > 0 && (
            <div className="text-warn text-cn-xs">退 {Number(r.returnDeducted).toFixed(2)}</div>
          )}
        </div>
      ),
    },
    {
      key: 'outstanding',
      title: '应收余额',
      className: 'text-right',
      render: (r) => {
        const v = outstanding(r);
        return v > 0 ? (
          <Money value={v} className="text-cn-base font-semibold text-bad" />
        ) : (
          <StatusTag tone="ok">已结清</StatusTag>
        );
      },
    },
    {
      key: 'status',
      title: '回单 / 核销',
      render: (r) => {
        if (r.docType === 'invoice') return <span className="text-ink-3">—</span>;
        const rm = RECEIPT_LABEL[r.receiptStatus || 'pending'] || RECEIPT_LABEL.pending;
        const sm = SETTLE_LABEL[r.settlementStatus || 'open'] || SETTLE_LABEL.open;
        return (
          <div className="flex flex-wrap gap-1">
            <StatusTag tone={rm.tone}>{rm.text}</StatusTag>
            <StatusTag tone={sm.tone}>{sm.text}</StatusTag>
          </div>
        );
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {r.docType === 'sale' && r.receivableStatus && r.receivableStatus !== 'confirmed' && (
            <ActionLink onClick={() => confirmAr(r)}>{confirmingAr === r._id ? '处理中…' : '确认应收'}</ActionLink>
          )}
          {r.docType === 'sale' && (r.receiptStatus || 'pending') !== 'confirmed' && outstanding(r) > 0 && (
            <ActionLink onClick={() => (setReceiptTarget(r), setReceiptNote(''))}>确认回单</ActionLink>
          )}
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="应收台账"
      subtitle="未收清 / 已收待核销的销售单与发票 · 应收余额 = 单据金额 − 已收款 − 退货冲减"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="应收余额合计"
          tone="accent"
          value={`¥ ${summary.total.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint={`${summary.sales} 张销售单 / ${summary.invoices} 张发票`}
        />
        <MetricCard label="待确认应收" value={summary.pendingAr} unit="单" hint="财务确认后才允许收款" />
        <MetricCard label="待回单" value={summary.receiptPending} unit="单" hint="仅统计仍有余额的销售单" />
        <MetricCard
          label="已逾期"
          value={summary.overdueRows}
          unit="单"
          delta={
            summary.overdueRows > 0
              ? { text: `逾期 ¥${summary.overdueAmount.toFixed(2)}`, tone: 'bad' }
              : { text: '正常', tone: 'ok' }
          }
        />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setKw(q)}
              placeholder="单号 / 客户，回车搜索"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'receipt'} onClick={() => setChip('receipt')} count={summary.receiptPending}>
            待回单
          </FilterChip>
          <FilterChip active={chip === 'invoice'} onClick={() => setChip('invoice')} count={summary.invoices}>
            发票
          </FilterChip>
          <FilterChip active={chip === 'overdue'} onClick={() => setChip('overdue')} count={summary.overdueRows}>
            已逾期
          </FilterChip>
          {summary.pendingAr > 0 && (
            <Button
              variant="outline"
              className="h-8 px-3 text-cn-xs"
              onClick={confirmAllAr}
              disabled={batchConfirming}
            >
              {batchConfirming ? '确认中…' : `批量确认应收（${summary.pendingAr}）`}
            </Button>
          )}
          <span className="ml-auto num text-cn-xs text-ink-3">
            共 {filtered.length} 单 · 余额 ¥
            {filtered.reduce((s, r) => s + outstanding(r), 0).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}
          </span>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {filtered.length === 0 ? (
          <EmptyState title="没有符合条件的应收单" description="换个筛选条件，或先在销售订单中登记收款" />
        ) : (
          <DataTable
            columns={columns}
            data={filtered}
            rowKey={(r) => r._id}
            loading={loading}
            onRowClick={(r) => setDetailTarget(r)}
            selectable
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            stickyFirstColumn
            maxHeight="calc(100vh - 330px)"
            bulkActions={(rows) => {
              const pending = rows.filter(
                (r) => r.docType === 'sale' && (r.receivableStatus || 'pending') === 'pending'
              ).length;
              return (
                <>
                  {pending > 0 && (
                    <Button size="sm" variant="outline" onClick={confirmSelected} disabled={batchConfirming}>
                      {batchConfirming ? '确认中…' : `批量确认应收（${pending}）`}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      exportCsv(
                        `应收台账-${new Date().toISOString().slice(0, 10)}`,
                        rows,
                        [
                          { key: 'number', title: '单号' },
                          { value: (r) => (r.docType === 'invoice' ? '发票' : '销售'), title: '类型' },
                          { value: (r) => r.client?.name, title: '客户' },
                          { value: (r) => Number(r.totalAmount || 0).toFixed(2), title: '单据金额' },
                          { value: (r) => Number(r.paidAmount || 0).toFixed(2), title: '已收' },
                          { value: (r) => outstanding(r).toFixed(2), title: '应收余额' },
                        ]
                      )
                    }
                  >
                    <Download className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 导出所选
                  </Button>
                </>
              );
            }}
          />
        )}
      </SectionCard>

      <Drawer
        open={!!detailTarget}
        onOpenChange={(o) => !o && setDetailTarget(null)}
        title={detailTarget ? `${detailTarget.docType === 'invoice' ? '发票' : '销售单'} #${detailTarget.number}` : '应收详情'}
        description={detailTarget?.client?.name}
        width={560}
        footer={
          detailTarget ? (
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  router.push(
                    detailTarget.docType === 'invoice'
                      ? `/invoice/read/${detailTarget._id}`
                      : `/sale/print/${detailTarget._id}`
                  )
                }
              >
                完整单据
              </Button>
              {detailTarget.docType === 'sale' &&
                (detailTarget.receivableStatus || 'pending') === 'pending' && (
                  <Button
                    variant="outline"
                    onClick={() => confirmAr(detailTarget)}
                    disabled={confirmingAr === detailTarget._id}
                  >
                    确认应收
                  </Button>
                )}
              {detailTarget.docType === 'sale' &&
                (detailTarget.receiptStatus || 'pending') !== 'confirmed' &&
                outstanding(detailTarget) > 0 && (
                  <Button
                    onClick={() => {
                      const row = detailTarget;
                      setDetailTarget(null);
                      setReceiptTarget(row);
                      setReceiptNote('');
                    }}
                  >
                    确认回单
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
              <KeyValue label="退货冲减"><Money value={detailTarget.returnDeducted || 0} /></KeyValue>
              <KeyValue label="应收余额">
                <Money value={outstanding(detailTarget)} className="font-semibold text-bad" />
              </KeyValue>
              <KeyValue label="下单日期">
                <span className="num">{dayjs(detailTarget.date).format('YYYY-MM-DD')}</span>
              </KeyValue>
              <KeyValue label="到期日期">
                <span className="num">{dayjs(dueDateOf(detailTarget)).format('YYYY-MM-DD')}</span>
              </KeyValue>
              <KeyValue label="应收确认">
                <StatusTag tone={AR_LABEL[detailTarget.receivableStatus || 'pending']?.tone || 'warn'}>
                  {AR_LABEL[detailTarget.receivableStatus || 'pending']?.text || '待确认'}
                </StatusTag>
              </KeyValue>
              <KeyValue label="回单状态">
                <StatusTag tone={RECEIPT_LABEL[detailTarget.receiptStatus || 'pending']?.tone || 'warn'}>
                  {RECEIPT_LABEL[detailTarget.receiptStatus || 'pending']?.text || '待回单'}
                </StatusTag>
              </KeyValue>
            </div>

            {Number(detailTarget.returnDeducted || 0) > 0 && (
              <p className="rounded-control border border-warn/30 bg-warn-bg px-3 py-2 text-cn-xs text-warn">
                该单存在退货冲减 ¥{Number(detailTarget.returnDeducted || 0).toFixed(2)}，催收金额以应收余额为准。
              </p>
            )}
          </div>
        )}
      </Drawer>

      {/* 确认回单 */}
      <Drawer
        open={!!receiptTarget}
        onOpenChange={(o) => !o && setReceiptTarget(null)}
        title="确认回单"
        description={`销售单 #${receiptTarget?.number || ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReceiptTarget(null)}>
              取消
            </Button>
            <Button onClick={submitReceipt} disabled={receipting}>
              {receipting ? '处理中…' : '确认回单'}
            </Button>
          </div>
        }
      >
        <div className="divide-y divide-line-subtle">
          <KeyValue label="客户">{receiptTarget?.client?.name || '—'}</KeyValue>
          <KeyValue label="单据金额">
            <Money value={receiptTarget?.totalAmount} />
          </KeyValue>
          <KeyValue label="已收款">
            <Money value={receiptTarget?.paidAmount} />
          </KeyValue>
          <KeyValue label="应收余额">
            <span className="text-bad">
              <Money value={outstanding(receiptTarget)} />
            </span>
          </KeyValue>
        </div>
        <div className="mt-5">
          <FormGroup title="回单信息">
            <Textarea
              value={receiptNote}
              onChange={(e) => setReceiptNote(e.target.value)}
              placeholder="客户签收人、签收日期、异常说明（可选）"
              className="min-h-24 text-cn-sm"
            />
          </FormGroup>
          <p className="flex items-start gap-2 text-cn-xs text-ink-3">
            <Receipt className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            确认后该单进入已回单状态，财务可继续发起核销。
          </p>
        </div>
      </Drawer>
    </PageShell>
  );
}
