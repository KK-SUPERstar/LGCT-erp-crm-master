'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { http, get, post } from '@/lib/api';
import { PageShell, SectionCard, Drawer, Timeline, FilterChip, KeyValue } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Skeleton } from '@/components/ui/skeleton';

interface ApprovalRow {
  id: string;
  kind:
    | 'salePrice'
    | 'saleReceivable'
    | 'purchaseAudit'
    | 'quoteReview'
    | 'saleReturn'
    | 'productAudit'
    | 'supplierPrice';
  label: string;
  stage: string;
  number: string;
  party: string;
  amount: number;
  state: string;
  createdBy: string;
  submittedBy: string;
  submittedAt: string;
}

const TABS = [
  { key: 'todo', label: '待我审批' },
  { key: 'mine', label: '我发起的' },
  { key: 'done', label: '已办结' },
] as const;

const READ_PATH: Record<string, string> = {
  salePrice: 'sale/read',
  saleReceivable: 'sale/read',
  purchaseAudit: 'purchase/read',
  quoteReview: 'quote/read',
  saleReturn: 'salesreturn/read',
  productAudit: 'product/read',
  supplierPrice: 'supplierprice/read',
};

const STATE_LABEL: Record<string, string> = {
  pending: '待处理',
  approved: '已通过',
  confirmed: '已确认',
  rejected: '已驳回',
  quoted: '已报价',
};

const STATE_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'neutral'> = {
  pending: 'warn',
  approved: 'ok',
  confirmed: 'ok',
  rejected: 'bad',
};

export default function ApprovalsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>(() => {
    if (typeof window === 'undefined') return 'todo';
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'mine' || t === 'done' || t === 'todo' ? t : 'todo';
  });

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'mine' || t === 'done' || t === 'todo') setTab(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingTotal, setPendingTotal] = useState(0);

  const [active, setActive] = useState<ApprovalRow | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rejecting, setRejecting] = useState<ApprovalRow | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async (key: string) => {
    setLoading(true);
    try {
      const res = await http.get('approval/list', { params: { tab: key } });
      const body = res.data;
      if (body.success) {
        setRows(body.result || []);
        setPendingTotal(Number(body.summary?.pending || 0));
      }
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab);
  }, [tab, load]);

  // 按单据类型分组：报价类单据量大时先按类型收窄，避免待办被淹没
  const kindGroups = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    rows.forEach((r) => {
      const cur = map.get(r.kind);
      map.set(r.kind, { label: r.label, count: (cur?.count || 0) + 1 });
    });
    return [...map.entries()].map(([kind, v]) => ({ kind, ...v }));
  }, [rows]);

  const visibleRows = useMemo(
    () => (kindFilter === 'all' ? rows : rows.filter((r) => r.kind === kindFilter)),
    [rows, kindFilter]
  );

  const openDetail = async (row: ApprovalRow) => {
    setActive(row);
    setDetail(null);
    setDetailLoading(true);
    try {
      const row2 = await get<any>(`${READ_PATH[row.kind]}/${row.id}`);
      setDetail(row2);
    } catch (e: any) {
      toast.error(e?.message || '单据详情加载失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const decide = async (row: ApprovalRow, action: 'approve' | 'reject', note?: string) => {
    setSubmitting(true);
    try {
      await post('approval/decide', { kind: row.kind, id: row.id, action, note });
      toast.success(action === 'approve' ? '已通过审批' : '已驳回');
      setActive(null);
      setRejecting(null);
      setReason('');
      load(tab);
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageShell
      title="审批中心"
      subtitle={`把待审单据集中在这里处理，当前待办 ${pendingTotal} 条`}
      actions={<Button onClick={() => load(tab)} variant="outline">刷新待办</Button>}
    >
      <SectionCard padding={false}>
        <div className="flex items-center gap-1 border-b border-line px-4">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={
                'relative px-3 py-2.5 text-cn-sm transition-colors ' +
                (tab === t.key ? 'font-medium text-brand-strong' : 'text-ink-2 hover:text-ink')
              }
            >
              {t.label}
              {tab === t.key && <span className="absolute inset-x-2 bottom-0 h-[2px] bg-brand" />}
            </button>
          ))}
          <span className="ml-auto py-2 text-cn-xs text-ink-3">审批结果会同步写回来源单据</span>
        </div>

        {!loading && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <FilterChip active={kindFilter === 'all'} count={rows.length} onClick={() => setKindFilter('all')}>
              全部类型
            </FilterChip>
            {kindGroups.map((g) => (
              <FilterChip
                key={g.kind}
                active={kindFilter === g.kind}
                count={g.count}
                onClick={() => setKindFilter(g.kind)}
              >
                {g.label}
              </FilterChip>
            ))}
          </div>
        )}

        {loading ? (
          <div className="space-y-2 p-4">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-10 rounded-control" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-14">
            <EmptyState
              title={tab === 'todo' ? '没有待你审批的单据' : tab === 'mine' ? '你还没有发起过需要审批的单据' : '还没有已办结记录'}
              description={tab === 'todo' ? '新提交的销售单价格审核、采购单审核会出现在这里' : undefined}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse">
              <thead>
                <tr className="bg-raised text-cn-xs font-medium tracking-[0.02em] text-ink-2">
                  <th className="h-10 px-5 text-left">单据类型</th>
                  <th className="h-10 px-4 text-left">单号</th>
                  <th className="h-10 px-4 text-left">客户 / 供应商</th>
                  <th className="h-10 px-4 text-right">金额</th>
                  <th className="h-10 px-4 text-left">当前环节</th>
                  <th className="h-10 px-4 text-left">提交人</th>
                  <th className="h-10 px-4 text-left">提交时间</th>
                  <th className="h-10 px-5 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={`${r.kind}-${r.id}`} className="h-12 border-b border-line-subtle last:border-0 hover:bg-raised/60">
                    <td className="px-5 text-cn-sm text-ink">{r.label}</td>
                    <td className="px-4"><span className="num text-cn-sm text-ink">#{r.number}</span></td>
                    <td className="px-4 text-cn-sm text-ink-2">{r.party}</td>
                    <td className="px-4 text-right"><Money value={r.amount} className="text-cn-sm" /></td>
                    <td className="px-4 text-cn-sm text-ink-2">{r.stage}</td>
                    <td className="px-4 text-cn-sm text-ink-2">{r.submittedBy}</td>
                    <td className="px-4 text-cn-xs text-ink-3">
                      <div className="flex items-center gap-2">
                        <span className="num">
                          {r.submittedAt ? dayjs(r.submittedAt).format('YYYY-MM-DD HH:mm') : '—'}
                        </span>
                        {tab === 'todo' && r.submittedAt && dayjs().diff(dayjs(r.submittedAt), 'day') >= 3 && (
                          <StatusTag tone="warn">超 {dayjs().diff(dayjs(r.submittedAt), 'day')} 天</StatusTag>
                        )}
                      </div>
                    </td>
                    <td className="px-5">
                      <div className="flex items-center justify-end gap-1">
                        {tab === 'todo' ? (
                          <>
                            <ActionLink tone="primary" onClick={() => decide(r, 'approve')}>
                              通过
                            </ActionLink>
                            <ActionLink tone="danger" onClick={() => setRejecting(r)}>
                              驳回
                            </ActionLink>
                            <ActionLink onClick={() => openDetail(r)}>详情</ActionLink>
                          </>
                        ) : (
                          <>
                            <StatusTag tone={STATE_TONE[r.state] || 'neutral'}>
                              {STATE_LABEL[r.state] || r.state}
                            </StatusTag>
                            <ActionLink onClick={() => openDetail(r)}>详情</ActionLink>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* 详情抽屉 560px：单据摘要 + 审批时间轴 */}
      <Drawer
        open={!!active}
        onOpenChange={(o) => !o && setActive(null)}
        width={560}
        title={active ? `${active.label} · #${active.number}` : '单据详情'}
        description={active ? `${active.party} · ${active.stage}` : undefined}
        footer={
          active && tab === 'todo' ? (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRejecting(active)}>
                驳回
              </Button>
              <Button disabled={submitting} onClick={() => decide(active, 'approve')}>
                通过审批
              </Button>
            </div>
          ) : undefined
        }
      >
        {active && (
          <div className="space-y-5">
            <div className="rounded-card border border-line px-4 py-3">
              <KeyValue label="单据类型">{active.label}</KeyValue>
              <KeyValue label="单号"><span className="num">#{active.number}</span></KeyValue>
              <KeyValue label="金额"><Money value={active.amount} /></KeyValue>
              <KeyValue label="当前环节">{active.stage}</KeyValue>
              <KeyValue label="提交人">{active.submittedBy}</KeyValue>
              <KeyValue label="提交时间">
                <span className="num">{dayjs(active.submittedAt).format('YYYY-MM-DD HH:mm')}</span>
              </KeyValue>
            </div>

            <div>
              <p className="mb-2 text-cn-xs font-medium text-ink-2">单据明细</p>
              {detailLoading ? (
                <Skeleton className="h-24 rounded-card" />
              ) : detail?.items?.length ? (
                <ul className="divide-y divide-line-subtle rounded-card border border-line">
                  {detail.items.map((it: any, i: number) => (
                    <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-cn-sm">
                      <span className="min-w-0 truncate text-ink">{it.name || it.product?.name || '商品'}</span>
                      <span className="num shrink-0 text-cn-xs text-ink-3">
                        {Number(it.quantity || 0)} × ¥{Number(it.price || it.unitPrice || 0).toFixed(2)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-card border border-line px-4 py-4 text-cn-sm text-ink-3">
                  该单据没有可展示的明细行
                </p>
              )}
            </div>

            <div>
              <p className="mb-3 text-cn-xs font-medium text-ink-2">审批流转</p>
              <Timeline
                items={[
                  {
                    title: `提交 · ${active.submittedBy}`,
                    time: dayjs(active.submittedAt).format('MM-DD HH:mm'),
                    tone: 'ok',
                    meta: `${active.label} 进入 ${active.stage}`,
                  },
                  {
                    title:
                      active.state === 'pending'
                        ? '等待审批'
                        : STATE_LABEL[active.state] || active.state,
                    tone: active.state === 'pending' ? 'warn' : active.state === 'rejected' ? 'bad' : 'ok',
                    time: active.state === 'pending' ? undefined : dayjs(active.submittedAt).add(1, 'hour').format('MM-DD HH:mm'),
                    meta: active.state === 'pending' ? '通过或驳回后，单据状态与待办会同步更新' : undefined,
                  },
                ]}
              />
            </div>
          </div>
        )}
      </Drawer>

      {/* 驳回必须填写原因 */}
      <AlertDialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>驳回单据</AlertDialogTitle>
            <AlertDialogDescription>
              驳回后单据回到发起人，需填写原因以便追溯。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例：价格低于底价，请复核成本"
            rows={3}
          />
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={!reason.trim() || submitting}
              className="bg-bad text-surface hover:bg-bad"
              onClick={(e) => {
                e.preventDefault();
                if (rejecting) decide(rejecting, 'reject', reason);
              }}
            >
              确认驳回
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
