'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { StatusTag, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';

type Voucher = {
  _id: string;
  voucher_no: string;
  voucher_date: string;
  period: string;
  status: string;
  source_type: string;
  source_id: string;
  memo: string | null;
  posted_at: string | null;
  debit: string | number;
  credit: string | number;
  lines: VoucherLine[];
};
type VoucherLine = {
  _id: string;
  line_no: number;
  account_code: string;
  account_name: string;
  debit: string | number;
  credit: string | number;
  memo: string | null;
};
type Violation = {
  _id: string;
  invariant_code: string;
  entity: string;
  action: string;
  request_id: string;
  message: string;
  created_at: string;
};
type Reconciliation = {
  run_id: string;
  status: string;
  findings: { invariantCode?: string; check?: string; message?: string }[];
  started_at: string;
  finished_at: string | null;
};

const num = (v: string | number | undefined | null) => Number(v ?? 0);

const TABS = [
  ['vouchers', '凭证链'],
  ['violations', '违规记录'],
  ['reconciliations', '对账运行'],
] as const;

type TabKey = (typeof TABS)[number][0];

export default function IntegrityPage() {
  const [tab, setTab] = useState<TabKey>('vouchers');
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [violations, setViolations] = useState<Violation[]>([]);
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([]);
  const [loading, setLoading] = useState(false);
  const [openVoucher, setOpenVoucher] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [v, x, r] = await Promise.all([
        http.get('business-integrity', { params: { view: 'vouchers' } }),
        http.get('business-integrity', { params: { view: 'violations' } }),
        http.get('business-integrity', { params: { view: 'reconciliations' } }),
      ]);
      if (v.data?.success) setVouchers(v.data.result || []);
      if (x.data?.success) setViolations(x.data.result || []);
      if (r.data?.success) setReconciliations(r.data.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载业务完整性数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const voucherColumns: Column<Voucher>[] = [
    { key: 'voucher_no', title: '凭证号', render: (r) => <span className="font-mono text-xs">{r.voucher_no}</span> },
    { key: 'voucher_date', title: '日期', render: (r) => String(r.voucher_date || '').slice(0, 10) },
    { key: 'period', title: '期间' },
    {
      key: 'status',
      title: '状态',
      render: (r) => (
        <StatusTag tone={r.status === 'posted' ? 'ok' : r.status === 'void' ? 'bad' : 'neutral'}>
          {r.status === 'posted' ? '已过账' : r.status === 'void' ? '已作废' : '草稿'}
        </StatusTag>
      ),
    },
    { key: 'source_type', title: '来源', render: (r) => <span className="font-mono text-xs">{r.source_type}</span> },
    {
      key: 'amount',
      title: '借/贷',
      render: (r) => `${num(r.debit).toFixed(2)} / ${num(r.credit).toFixed(2)}`,
    },
    { key: 'memo', title: '摘要' },
  ];

  const violationColumns: Column<Violation>[] = [
    { key: 'invariant_code', title: '不变量', render: (r) => <span className="font-mono text-xs">{r.invariant_code}</span> },
    { key: 'entity', title: '实体' },
    { key: 'action', title: '动作', render: (r) => <span className="font-mono text-xs">{r.action}</span> },
    { key: 'request_id', title: '请求', render: (r) => <span className="font-mono text-xs">{r.request_id || '—'}</span> },
    { key: 'message', title: '说明' },
    { key: 'created_at', title: '时间', render: (r) => (r.created_at ? new Date(r.created_at).toLocaleString() : '—') },
  ];

  const reconciliationColumns: Column<Reconciliation>[] = [
    { key: 'run_id', title: 'Run ID', render: (r) => <span className="font-mono text-xs">{r.run_id}</span> },
    {
      key: 'status',
      title: '状态',
      render: (r) => (
        <StatusTag tone={r.status === 'passed' ? 'ok' : 'bad'}>{r.status === 'passed' ? '通过' : '发现差异'}</StatusTag>
      ),
    },
    { key: 'findings', title: '发现数', render: (r) => String((r.findings || []).length) },
    { key: 'started_at', title: '开始', render: (r) => (r.started_at ? new Date(r.started_at).toLocaleString() : '—') },
    { key: 'finished_at', title: '完成', render: (r) => (r.finished_at ? new Date(r.finished_at).toLocaleString() : '—') },
  ];

  const openVoucherRow = vouchers.find((v) => v._id === openVoucher) || null;

  return (
    <PageShell
      title="业务完整性"
      subtitle="本租户总账凭证链、违规审计与对账运行（租户业务视角；平台治理视图在管理控制台）。"
      actions={
        <div className="flex gap-2">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={
                'rounded-md px-3 py-1.5 text-sm transition-colors ' +
                (tab === key
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/70')
              }
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      {tab === 'vouchers' && (
        <div className="space-y-4">
          <SectionCard
            title={`总账凭证链（${vouchers.length}）`}
            hint="点击凭证行展开借贷分录；已过账凭证不可修改，冲销以反向凭证呈现。仅展示最近 200 张凭证（按凭证日期倒序）。"
            padding={false}
          >
            {loading ? (
              <div className="py-16 text-center text-sm text-muted-foreground">加载中…</div>
            ) : vouchers.length === 0 ? (
              <EmptyState title="暂无凭证" description="完成出库确认、采购收货、收款或退货后，这里会出现对应的总账凭证。" />
            ) : (
              <DataTable
                columns={voucherColumns}
                data={vouchers}
                rowKey={(r) => r._id}
                loading={loading}
                onRowClick={(r) => setOpenVoucher((prev) => (prev === r._id ? null : r._id))}
              />
            )}
          </SectionCard>
          {openVoucherRow && (
            <SectionCard title={`凭证分录 · ${openVoucherRow.voucher_no}`} hint={`${openVoucherRow.source_type} → ${openVoucherRow.memo || ''}`}>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="py-1 text-left">行</th>
                    <th className="py-1 text-left">科目</th>
                    <th className="py-1 text-right">借方</th>
                    <th className="py-1 text-right">贷方</th>
                    <th className="py-1 text-left">摘要</th>
                  </tr>
                </thead>
                <tbody>
                  {(openVoucherRow.lines || []).map((l) => (
                    <tr key={l._id} className="border-t">
                      <td className="py-1">{l.line_no}</td>
                      <td className="py-1 font-mono">
                        {l.account_code} {l.account_name}
                      </td>
                      <td className="py-1 text-right">{num(l.debit) ? num(l.debit).toFixed(2) : ''}</td>
                      <td className="py-1 text-right">{num(l.credit) ? num(l.credit).toFixed(2) : ''}</td>
                      <td className="py-1 text-muted-foreground">{l.memo || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SectionCard>
          )}
        </div>
      )}

      {tab === 'violations' && (
        <SectionCard title={`违规审计（${violations.length}）`} hint="业务不变量在本租户拦截的异常操作记录（只读，供追溯与对账）。" padding={false}>
          {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">加载中…</div>
          ) : violations.length === 0 ? (
            <EmptyState title="暂无违规记录" description="所有业务操作都通过了完整性校验。" />
          ) : (
            <DataTable columns={violationColumns} data={violations} rowKey={(r) => r._id} loading={loading} />
          )}
        </SectionCard>
      )}

      {tab === 'reconciliations' && (
        <SectionCard title={`对账运行（${reconciliations.length}）`} hint="库存/凭证周期对账在本租户的运行记录与发现明细。" padding={false}>
          {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">加载中…</div>
          ) : reconciliations.length === 0 ? (
            <EmptyState title="暂无对账记录" description="对账由管理平面触发，运行结果按租户留存。" />
          ) : (
            <DataTable columns={reconciliationColumns} data={reconciliations} rowKey={(r) => r.run_id} loading={loading} />
          )}
        </SectionCard>
      )}
    </PageShell>
  );
}
