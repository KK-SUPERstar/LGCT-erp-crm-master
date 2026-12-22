'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, KeyValue, FormGroup } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Search, Banknote } from 'lucide-react';

// 应付余额口径与后端一致：单据金额 − 已退货 − 已付款
const outstanding = (r: any) =>
  Math.max(0, Number(r?.totalAmount || 0) - Number(r?.returnedAmount || 0) - Number(r?.paidAmount || 0));

const supplierName = (r: any) =>
  r?.supplierName || (typeof r?.supplier === 'object' ? r?.supplier?.name : '') || '';

const supplierId = (r: any) =>
  typeof r?.supplier === 'string' ? r.supplier : r?.supplier?._id || '';

export default function PayablePage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [chip, setChip] = useState<'all' | 'open' | 'paid'>('all');
  const [kw, setKw] = useState('');

  const [payTarget, setPayTarget] = useState<any | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('银行转账');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);
  const [ledger, setLedger] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('purchase/payables');
      if (res.data?.success) setData(res.data.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  // 供应商往来余额（只读聚合）：应付 / 预付 / 应退
  const loadLedger = useCallback(async () => {
    try {
      const res = await http.get('purchase/ledger');
      if (res.data?.success) setLedger(res.data.result || []);
    } catch {
      /* 忽略：往来表仅作参考 */
    }
  }, []);

  useEffect(() => {
    load();
    loadLedger();
  }, [load, loadLedger]);

  const summary = useMemo(() => {
    const total = data.reduce((s, r) => s + outstanding(r), 0);
    const open = data.filter((r) => outstanding(r) > 0).length;
    const paid = data.filter((r) => outstanding(r) <= 0).length;
    const overdue = data.filter((r) => outstanding(r) > 0 && dayjs(r.date).add(30, 'day').isBefore(dayjs())).length;
    return { total, open, paid, overdue };
  }, [data]);

  const filtered = useMemo(() => {
    let rows = data;
    if (chip === 'open') rows = rows.filter((r) => outstanding(r) > 0);
    if (chip === 'paid') rows = rows.filter((r) => outstanding(r) <= 0);
    if (kw.trim()) {
      const k = kw.trim();
      rows = rows.filter((r) => `${r.number || ''}${supplierName(r)}`.includes(k));
    }
    return rows;
  }, [data, chip, kw]);

  const openPay = (record: any) => {
    if (outstanding(record) <= 0) return toast.warning('该采购单已付清');
    setPayTarget(record);
    setPayAmount(Number(outstanding(record).toFixed(2)));
    setPayMethod('银行转账');
    setPayNote('');
  };

  const submitPay = async () => {
    if (!payTarget) return;
    if (!payAmount || Number(payAmount) <= 0) return toast.warning('付款金额必须大于 0');
    const max = outstanding(payTarget);
    if (Number(payAmount) > max + 0.005) return toast.warning(`付款金额不能超过应付余额 ¥${max.toFixed(2)}`);
    setPaying(true);
    try {
      await http.post('paymentout/create', {
        purchase: payTarget._id,
        supplier: supplierId(payTarget) || undefined,
        amount: Number(payAmount),
        payToName: supplierName(payTarget) || undefined,
        method: payMethod,
        description: payNote || undefined,
      });
      toast.success('付款成功');
      setPayTarget(null);
      load();
      loadLedger();
    } catch (e: any) {
      toast.error(e?.message || '付款失败');
    } finally {
      setPaying(false);
    }
  };

  const columns: Column[] = [
    { key: 'number', title: '单号', render: (r) => <span className="num text-cn-sm text-ink">#{r.number}</span> },
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => <span className="text-cn-sm text-ink">{supplierName(r) || '—'}</span>,
    },
    {
      key: 'date',
      title: '采购日期',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'totalAmount',
      title: '单据金额',
      className: 'text-right',
      render: (r) => <Num>{Number(r.totalAmount || 0).toFixed(2)}</Num>,
    },
    {
      key: 'returnedAmount',
      title: '已退货',
      className: 'text-right',
      render: (r) =>
        Number(r.returnedAmount || 0) > 0 ? (
          <span className="text-warn"><Num>{Number(r.returnedAmount).toFixed(2)}</Num></span>
        ) : (
          <span className="text-ink-3">—</span>
        ),
    },
    {
      key: 'paidAmount',
      title: '已付',
      className: 'text-right',
      render: (r) => <span className="text-ink-2"><Num>{Number(r.paidAmount || 0).toFixed(2)}</Num></span>,
    },
    {
      key: 'outstanding',
      title: '应付余额',
      className: 'text-right',
      render: (r) => {
        const v = outstanding(r);
        return v > 0 ? (
          <Money value={v} className="text-cn-base font-semibold text-bad" />
        ) : (
          <StatusTag tone="ok">已付清</StatusTag>
        );
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) =>
        outstanding(r) > 0 ? <ActionLink onClick={() => openPay(r)}>登记付款</ActionLink> : <span className="text-cn-xs text-ink-3">—</span>,
    },
  ];

  const ledgerColumns: Column[] = [
    {
      key: 'supplierName',
      title: '供应商',
      render: (r) => <span className="text-cn-sm text-ink">{r.supplierName || '—'}</span>,
    },
    {
      key: 'payable',
      title: '应付（已收货未付）',
      className: 'text-right',
      render: (r) => <Num className={Number(r.payable) > 0 ? 'text-bad' : 'text-ink-3'}>{Number(r.payable).toFixed(2)}</Num>,
    },
    {
      key: 'advance',
      title: '预付（无单付款）',
      className: 'text-right',
      render: (r) => <Num className={Number(r.advance) > 0 ? 'text-brand-strong' : 'text-ink-3'}>{Number(r.advance).toFixed(2)}</Num>,
    },
    {
      key: 'refundDue',
      title: '应退（付超部分）',
      className: 'text-right',
      render: (r) => <Num className={Number(r.refundDue) > 0 ? 'text-warn' : 'text-ink-3'}>{Number(r.refundDue).toFixed(2)}</Num>,
    },
    {
      key: 'net',
      title: '往来净额',
      className: 'text-right',
      render: (r) => (
        <span className={Number(r.net) > 0 ? 'text-bad' : 'text-ok'}>
          <Num className="font-semibold">{Number(r.net).toFixed(2)}</Num>
        </span>
      ),
    },
  ];

  return (
    <PageShell title="应付台账" subtitle="未付清的采购单 · 应付余额 = 单据金额 − 已退货 − 已付">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="应付余额合计"
          tone="accent"
          value={`¥ ${summary.total.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint="待支付给供应商"
        />
        <MetricCard label="未付清" value={summary.open} unit="单" />
        <MetricCard label="已付清" value={summary.paid} unit="单" />
        <MetricCard
          label="超 30 天未付"
          value={summary.overdue}
          unit="单"
          delta={summary.overdue > 0 ? { text: '需安排', tone: 'warn' } : { text: '正常', tone: 'ok' }}
        />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="单号 / 供应商"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'open'} onClick={() => setChip('open')} count={summary.open}>
            未付清
          </FilterChip>
          <FilterChip active={chip === 'paid'} onClick={() => setChip('paid')} count={summary.paid}>
            已付清
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {filtered.length === 0 ? (
          <EmptyState title="没有符合条件的应付单" description="换个筛选条件，或先去采购入库" />
        ) : (
          <DataTable columns={columns} data={filtered} rowKey={(r) => r._id} loading={loading} />
        )}
      </SectionCard>

      <div className="mt-4">
        <SectionCard
          title="供应商往来余额"
          hint="应付 = 已收货未付；预付 = 未关联采购单的零散付款；应退 = 已付超过应付的部分。净额为正表示我方应付。"
          padding={false}
        >
          {ledger.length === 0 ? (
            <EmptyState title="暂无供应商往来" description="有采购或付款记录后自动汇总" />
          ) : (
            <DataTable columns={ledgerColumns} data={ledger} rowKey={(r) => r.supplierId || r.supplierName} />
          )}
        </SectionCard>
      </div>

      <Drawer
        open={!!payTarget}
        onOpenChange={(o) => !o && setPayTarget(null)}
        title="登记付款"
        description={`采购单 #${payTarget?.number || ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPayTarget(null)}>
              取消
            </Button>
            <Button onClick={submitPay} disabled={paying}>
              {paying ? '付款中…' : '确认付款'}
            </Button>
          </div>
        }
      >
        <div className="divide-y divide-line-subtle">
          <KeyValue label="供应商">{supplierName(payTarget) || '—'}</KeyValue>
          <KeyValue label="单据金额">
            <Money value={payTarget?.totalAmount} />
          </KeyValue>
          <KeyValue label="已付">
            <Money value={payTarget?.paidAmount} />
          </KeyValue>
          <KeyValue label="应付余额">
            <span className="font-semibold text-bad">
              <Money value={outstanding(payTarget)} />
            </span>
          </KeyValue>
        </div>

        <div className="mt-5">
          <FormGroup title="付款信息">
            <Input
              type="number"
              step="0.01"
              value={payAmount}
              onChange={(e) => setPayAmount(Number(e.target.value))}
              className="num h-11 text-cn-lg font-semibold"
            />
            <p className="flex items-center gap-1.5 text-cn-xs text-ink-3">
              <Banknote className="h-3.5 w-3.5" strokeWidth={1.5} />
              不得超过应付余额 ¥{outstanding(payTarget).toFixed(2)}
            </p>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
            >
              {['银行转账', '现金', '微信', '支付宝', '承兑汇票', '其他'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <Input
              value={payNote}
              onChange={(e) => setPayNote(e.target.value)}
              placeholder="付款说明 / 凭证号（可选）"
              className="text-cn-sm"
            />
          </FormGroup>
        </div>
      </Drawer>
    </PageShell>
  );
}
