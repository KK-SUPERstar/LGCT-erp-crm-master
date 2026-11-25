'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { get, http, post } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, AreaChart, BarRow, FilterChip } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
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
import { Download } from 'lucide-react';
import { exportCsv } from '@/lib/export-csv';

interface FinanceAnalytics {
  balance: { assets: { cash: number; inventory: number; receivable: number; total: number }; liabilities: { payable: number } };
  profit: { salesRevenue: number; salesCost: number; grossProfit: number; netProfit: number };
}

interface SaleAnalytics {
  count: number;
  revenue: number;
  cost: number;
  grossProfit: number;
  sales: any[];
}

interface ApprovalRow {
  id: string;
  kind: string;
  label: string;
  stage: string;
  number: string;
  party: string;
  amount: number;
  submittedBy: string;
  submittedAt: string;
}

const RANGES = [
  { key: 7, label: '近 7 天' },
  { key: 30, label: '近 30 天' },
  { key: 90, label: '近 90 天' },
];

const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending: '待审核',
  approved: '已审核',
  confirmed: '已确认',
  shipped: '已发货',
  completed: '已完成',
  cancelled: '已取消',
  rejected: '已驳回',
};

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'neutral'> = {
  draft: 'neutral',
  pending: 'warn',
  approved: 'ok',
  confirmed: 'ok',
  shipped: 'ok',
  completed: 'ok',
  cancelled: 'bad',
  rejected: 'bad',
};

export default function DashboardPage() {
  const router = useRouter();
  const [range, setRange] = useState(30);
  const [finance, setFinance] = useState<FinanceAnalytics | null>(null);
  const [sales, setSales] = useState<SaleAnalytics | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [receivables, setReceivables] = useState<any[]>([]);
  const [recent, setRecent] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [approvalSel, setApprovalSel] = useState<string[]>([]);
  const [deliverySel, setDeliverySel] = useState<string[]>([]);
  const [overdueSel, setOverdueSel] = useState<string[]>([]);
  const [rejecting, setRejecting] = useState<ApprovalRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [batchRejectTargets, setBatchRejectTargets] = useState<ApprovalRow[]>([]);
  const [batchRejectReason, setBatchRejectReason] = useState('');
  const [collectTargets, setCollectTargets] = useState<any[]>([]);
  const [deliverTargets, setDeliverTargets] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      const from = dayjs().subtract(range, 'day').format('YYYY-MM-DD');
      const [fin, saleRes, approvalRes, deliveryRes, alertRes, receiveRes, recentRes] = await Promise.all([
        get<FinanceAnalytics>('finance/analytics').catch(() => null),
        get<SaleAnalytics>('sale/analytics', { from }).catch(() => null),
        http.get('approval/list', { params: { tab: 'todo' } }).catch(() => null),
        get<any[]>('sale/deliveryList').catch(() => []),
        get<any[]>('product/stockAlert').catch(() => []),
        get<any[]>('sale/receivables').catch(() => []),
        get<any[]>('sale/list', { items: 8 }).catch(() => []),
      ]);
      if (!alive) return;
      setFinance(fin);
      setSales(saleRes);
      setApprovals((approvalRes?.data?.result || []) as ApprovalRow[]);
      setPendingCount(Number(approvalRes?.data?.summary?.pending || 0));
      setDeliveries(deliveryRes || []);
      setAlerts(alertRes || []);
      setReceivables(receiveRes || []);
      setRecent(recentRes || []);
      setApprovalSel([]);
      setDeliverySel([]);
      setOverdueSel([]);
      setLoading(false);
    })().catch((e) => {
      if (alive) {
        toast.error(e?.message || '加载失败');
        setLoading(false);
      }
    });
    return () => {
      alive = false;
    };
  }, [range]);

  const uncollected = useMemo(
    () =>
      receivables.reduce(
        (s, r) => s + Math.max(0, Number(r.totalAmount || 0) - Number(r.paidAmount || 0)),
        0
      ),
    [receivables]
  );

  const trend = useMemo(() => {
    const salesRows = sales?.sales || [];
    const days = new Map<string, number>();
    for (let i = range - 1; i >= 0; i -= 1) {
      days.set(dayjs().subtract(i, 'day').format('MM-DD'), 0);
    }
    salesRows.forEach((r) => {
      const key = dayjs(r.date).format('MM-DD');
      if (days.has(key)) days.set(key, (days.get(key) || 0) + Number(r.totalAmount || 0));
    });
    // 30/90 天太长，按周聚合后再画，避免折线糊成一片
    const entries = [...days.entries()];
    const bucket = range > 30 ? 7 : 1;
    if (bucket === 1) return entries.map(([label, value]) => ({ label, value }));
    const out: { label: string; value: number }[] = [];
    for (let i = 0; i < entries.length; i += bucket) {
      const chunk = entries.slice(i, i + bucket);
      out.push({
        label: chunk[0][0],
        value: chunk.reduce((s, [, v]) => s + v, 0),
      });
    }
    return out;
  }, [sales, range]);

  const statusDist = useMemo(() => {
    const rows = sales?.sales || [];
    const counts: Record<string, number> = {};
    rows.forEach((r) => {
      const k = String(r.status || 'draft');
      counts[k] = (counts[k] || 0) + 1;
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => ({ key: k, label: STATUS_LABEL[k] || k, value: v }));
  }, [sales]);

  const overdue = useMemo(() => {
    return receivables.filter((r) => {
      const due = r.expiredDate || dayjs(r.date).add(30, 'day');
      return dayjs(due).isBefore(dayjs()) && Number(r.totalAmount || 0) > Number(r.paidAmount || 0);
    });
  }, [receivables]);

  const collectMessage = useMemo(() => {
    if (!collectTargets.length) return '';
    const total = collectTargets.reduce(
      (sum, r) =>
        sum + Math.max(0, Number(r.totalAmount || 0) - Number(r.paidAmount || 0)),
      0
    );
    const lines = collectTargets.map((r) => {
      const due = r.expiredDate || dayjs(r.date).add(30, 'day');
      const unpaid = Math.max(0, Number(r.totalAmount || 0) - Number(r.paidAmount || 0));
      return `- ${r.client?.name || '客户'} / SO-${String(r.number || '').replace(/\.0+$/, '')} / 未收 ¥${unpaid.toFixed(2)} / 到期 ${dayjs(due).format('YYYY-MM-DD')}`;
    });
    return [
      '您好，以下应收款已逾期，请安排付款并回复回单：',
      ...lines,
      `合计未收：¥${total.toFixed(2)}`,
      `如已付款请忽略，感谢配合。`,
    ].join('\n');
  }, [collectTargets]);

  const copyCollectMessage = async () => {
    if (!collectMessage) return;
    try {
      await navigator.clipboard.writeText(collectMessage);
      toast.success('催收文案已复制，可粘贴到邮件或聊天窗口发送');
    } catch {
      toast.error('复制失败，请手动选择下方文案复制');
    }
  };

  const money = (v: number) => `¥ ${(Number(v) || 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;

  const pendingDeliveries = useMemo(
    () => deliveries.filter((d) => d.deliveryStatus !== 'confirmed'),
    [deliveries]
  );

  const pendingApprovals = approvals.slice(0, 5);

  const decideApproval = async (row: ApprovalRow, action: 'approve' | 'reject', note?: string) => {
    const key = `${row.kind}:${row.id}`;
    setBusy(key);
    try {
      await post('approval/decide', { kind: row.kind, id: row.id, action, note });
      setApprovals((prev) => prev.filter((a) => `${a.kind}:${a.id}` !== key));
      setPendingCount((n) => Math.max(0, n - 1));
      setApprovalSel((keys) => keys.filter((k) => k !== key));
      setRejecting(null);
      setRejectReason('');
      toast.success(action === 'approve' ? '已通过审批' : '已驳回');
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setBusy(null);
    }
  };

  const approveSelected = async () => {
    const rows = approvals.filter((a) => approvalSel.includes(`${a.kind}:${a.id}`));
    if (!rows.length) return;
    let done = 0;
    const failed: string[] = [];
    for (const row of rows) {
      try {
        await post('approval/decide', { kind: row.kind, id: row.id, action: 'approve' });
        done += 1;
      } catch (e: any) {
        failed.push(`${row.number}: ${e?.message || '失败'}`);
      }
    }
    if (done) {
      setApprovals((prev) =>
        prev.filter((a) => !rows.some((r) => r.kind === a.kind && r.id === a.id))
      );
      setPendingCount((n) => Math.max(0, n - done));
      setApprovalSel([]);
    }
    if (failed.length) toast.warning(`已通过 ${done} 单，${failed.length} 单失败`);
    else toast.success(`已通过 ${done} 单`);
  };

  const rejectSelected = async () => {
    const rows = batchRejectTargets;
    const note = batchRejectReason.trim();
    if (!rows.length || !note) return;
    setBusy('batch-reject');
    let done = 0;
    const failed: string[] = [];
    for (const row of rows) {
      try {
        await post('approval/decide', { kind: row.kind, id: row.id, action: 'reject', note });
        done += 1;
      } catch (e: any) {
        failed.push(`${row.number}: ${e?.message || '失败'}`);
      }
    }
    if (done) {
      setApprovals((prev) =>
        prev.filter((a) => !rows.some((r) => r.kind === a.kind && r.id === a.id))
      );
      setPendingCount((n) => Math.max(0, n - done));
      setApprovalSel((keys) =>
        keys.filter((k) => !rows.some((r) => `${r.kind}:${r.id}` === k))
      );
      setBatchRejectTargets([]);
      setBatchRejectReason('');
    }
    if (failed.length) toast.warning(`已驳回 ${done} 单，${failed.length} 单失败`);
    else if (done) toast.success(`已驳回 ${done} 单`);
    setBusy(null);
  };

  const confirmDeliveries = async (rows: any[]) => {
    const eligible = rows.filter(
      (r) => r.deliveryStatus !== 'confirmed' && (r.priceAuditStatus || 'pending') === 'approved'
    );
    if (!eligible.length) {
      toast.warning('所选订单尚未通过财务审核，暂不能出库');
      return;
    }
    setBusy('delivery');
    let done = 0;
    const failed: string[] = [];
    for (const row of eligible) {
      try {
        await http.patch(`sale/delivery/${row._id}`);
        done += 1;
      } catch (e: any) {
        failed.push(`SO-${row.number}: ${e?.message || '失败'}`);
      }
    }
    if (done) {
      setDeliveries((prev) =>
        prev.filter((d) => !eligible.some((r) => r._id === d._id && d.deliveryStatus !== 'confirmed'))
      );
      setDeliverySel([]);
      setDeliverTargets([]);
      toast.success(`已确认出库 ${done} 单`);
    }
    if (failed.length) toast.warning(`成功 ${done} 单，${failed.length} 单失败`);
    setBusy(null);
  };

  const openDeliveries = (rows: any[]) => {
    const eligible = rows.filter(
      (r) => r.deliveryStatus !== 'confirmed' && (r.priceAuditStatus || 'pending') === 'approved'
    );
    if (!eligible.length) {
      toast.warning('所选订单尚未通过财务审核，暂不能出库');
      return;
    }
    setDeliverTargets(eligible);
  };

  return (
    <PageShell
      title="经营概览"
      subtitle={`${dayjs().format('YYYY 年 M 月 D 日')} · 账本式业务后台，今天该处理的事都在这里`}
      range={
        <div className="flex items-center gap-1">
          {RANGES.map((r) => (
            <FilterChip key={r.key} active={range === r.key} onClick={() => setRange(r.key)}>
              {r.label}
            </FilterChip>
          ))}
        </div>
      }
      actions={
        <Button onClick={() => router.push('/sale/create')}>
          新建销售订单
        </Button>
      }
    >
      {loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-[104px] rounded-card" />
          ))}
        </div>
      ) : (
        <>
          {/* 5 张指标卡：桌面 5 等分，平板 2 列，手机 1 列 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <MetricCard
              label="区间销售额"
              tone="accent"
              value={money(sales?.revenue ?? 0)}
              hint={`近 ${range} 天 · ${sales?.count ?? 0} 单`}
              onClick={() => router.push('/sale')}
            />
            <MetricCard
              label="待审批单据"
              value={pendingCount}
              unit="条"
              delta={pendingCount > 0 ? { text: '待处理', tone: 'warn' } : { text: '已清空', tone: 'ok' }}
              onClick={() => router.push('/approvals?tab=todo')}
            />
            <MetricCard
              label="待发货订单"
              value={pendingDeliveries.length}
              unit="单"
              hint="点击进入待出库队列"
              onClick={() => router.push('/sale-delivery?tab=todo')}
            />
            <MetricCard
              label="库存预警"
              value={alerts.length}
              unit="个规格"
              delta={alerts.length > 0 ? { text: '低于安全库存', tone: 'bad' } : { text: '库存正常', tone: 'ok' }}
              onClick={() => router.push('/product?filter=low')}
            />
            <MetricCard
              label="未收款金额"
              value={money(uncollected)}
              hint={`${receivables.length} 张未核销单据`}
              onClick={() => router.push('/receivable?filter=overdue')}
            />
          </div>

          {/* 待办三分区：可勾选、可直接处理 */}
          <div className="mt-6 grid grid-cols-1 gap-3 lg:grid-cols-3">
            <ActionQueue
              tone="warn"
              title="待我审批"
              count={pendingCount}
              empty="没有需要你审批的单据"
              href="/approvals?tab=todo"
              selected={approvalSel}
              onSelectionChange={setApprovalSel}
              items={pendingApprovals.map((a) => ({
                key: `${a.kind}:${a.id}`,
                title: a.label,
                meta: `${a.party} · ${a.stage} · #${a.number}`,
                amount: a.amount,
                href: '/approvals?tab=todo',
                action: (
                  <div className="flex items-center gap-1">
                    <ActionLink
                      tone="primary"
                      onClick={() => decideApproval(a, 'approve')}
                    >
                      {busy === `${a.kind}:${a.id}` ? '处理中…' : '通过'}
                    </ActionLink>
                    <ActionLink tone="danger" onClick={() => setRejecting(a)}>
                      驳回
                    </ActionLink>
                  </div>
                ),
              }))}
              bulk={
                approvalSel.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={approveSelected}>
                      批量通过（{approvalSel.length}）
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setBatchRejectTargets(
                          approvals.filter((a) => approvalSel.includes(`${a.kind}:${a.id}`))
                        );
                        setBatchRejectReason('');
                      }}
                    >
                      批量驳回
                    </Button>
                  </div>
                ) : undefined
              }
            />
            <ActionQueue
              tone="info"
              title="待我发货"
              count={pendingDeliveries.length}
              empty="没有待发货订单"
              href="/sale-delivery?tab=todo"
              selected={deliverySel}
              onSelectionChange={setDeliverySel}
              items={pendingDeliveries.slice(0, 5).map((s) => ({
                key: s._id,
                title: `SO-${s.number}`,
                meta: `${s.client?.name || '—'} · ${dayjs(s.date).format('MM-DD')}`,
                amount: Number(s.totalAmount || 0),
                href: `/sale-delivery/${s._id}`,
                action:
                  (s.priceAuditStatus || 'pending') === 'approved' ? (
                    <ActionLink tone="primary" onClick={() => openDeliveries([s])}>
                      确认出库
                    </ActionLink>
                  ) : (
                    <span className="text-cn-xs text-ink-3">待财务审核</span>
                  ),
              }))}
              bulk={
                deliverySel.length > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      openDeliveries(
                        pendingDeliveries.filter((s) => deliverySel.includes(s._id))
                      )
                    }
                  >
                    批量出库（{deliverySel.length}）
                  </Button>
                ) : undefined
              }
            />
            <ActionQueue
              tone="bad"
              title="逾期未收款"
              count={overdue.length}
              empty="暂无逾期应收"
              href="/receivable?filter=overdue"
              selected={overdueSel}
              onSelectionChange={setOverdueSel}
              items={overdue.slice(0, 5).map((r) => ({
                key: r._id,
                title: `SO-${r.number}`,
                meta: `${r.client?.name || '—'} · 到期 ${dayjs(r.expiredDate || r.date).format('MM-DD')}`,
                amount: Number(r.totalAmount || 0) - Number(r.paidAmount || 0),
                href: `/receivable?focus=${r._id}`,
                action: (
                  <ActionLink tone="primary" onClick={() => setCollectTargets([r])}>
                    催收
                  </ActionLink>
                ),
              }))}
              bulk={
                overdueSel.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setCollectTargets(overdue.filter((r) => overdueSel.includes(r._id)))
                      }
                    >
                      批量催收（{overdueSel.length}）
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        exportCsv(
                          `逾期应收-${new Date().toISOString().slice(0, 10)}`,
                          overdue.filter((r) => overdueSel.includes(r._id)),
                          [
                            { key: 'number', title: '销售单号' },
                            { value: (r) => r.client?.name, title: '客户' },
                            { value: (r) => (Number(r.totalAmount || 0) - Number(r.paidAmount || 0)).toFixed(2), title: '未收金额' },
                            { value: (r) => dayjs(r.expiredDate || r.date).format('YYYY-MM-DD'), title: '到期日' },
                          ]
                        )
                      }
                    >
                      <Download className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 导出清单
                    </Button>
                  </div>
                ) : undefined
              }
            />
          </div>

          {/* 图表区：2:1 分栏，走势 + 状态分布 */}
          <div className="mt-6 grid grid-cols-1 gap-3 lg:grid-cols-3">
            <SectionCard
              className="lg:col-span-2"
              title="销售走势"
              hint={`按日汇总，近 ${range} 天`}
              extra={<span className="text-cn-xs text-ink-3">单位：元</span>}
            >
              {trend.some((t) => t.value > 0) ? (
                <AreaChart points={trend} valueFormatter={money} />
              ) : (
                <EmptyState title="区间内暂无销售单" description="新建订单或切换更长的统计区间" />
              )}
            </SectionCard>

            <SectionCard title="订单状态分布" hint="按当前状态计数">
              {statusDist.length === 0 ? (
                <EmptyState title="暂无订单" description="审核通过的订单会进入状态统计" />
              ) : (
                <div className="space-y-3">
                  {statusDist.map((s) => (
                    <BarRow
                      key={s.key}
                      label={s.label}
                      value={s.value}
                      total={sales?.count || 1}
                      tone={STATUS_TONE[s.key] === 'warn' ? 'soft' : 'brand'}
                    />
                  ))}
                </div>
              )}
            </SectionCard>
          </div>

          {/* 最近操作：紧凑列表，行高 40px，时间右对齐等宽 */}
          <div className="mt-6">
            <SectionCard title="最近单据" hint="最新 8 张销售单" padding={false}>
              {recent.length === 0 ? (
                <EmptyState title="还没有销售单" description="新建第一张订单后，这里会显示最近操作" />
              ) : (
                <ul className="divide-y divide-line-subtle">
                  {recent.map((r) => (
                    <li key={r._id}>
                      <button
                        type="button"
                        onClick={() => router.push(`/sale/print/${r._id}`)}
                        className="flex h-10 w-full items-center gap-3 px-5 text-left text-cn-sm transition-colors hover:bg-raised"
                      >
                        <Money value={r.totalAmount} className="w-24 shrink-0 text-cn-xs text-ink-2" />
                        <span className="min-w-0 flex-1 truncate text-ink">
                          SO-{r.number} · {r.client?.name || '—'}
                        </span>
                        <StatusTag tone={STATUS_TONE[r.status] || 'neutral'}>
                          {STATUS_LABEL[r.status] || r.status}
                        </StatusTag>
                        <span className="num w-24 shrink-0 text-right text-cn-xs text-ink-3">
                          {dayjs(r.date).format('MM-DD HH:mm')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          {/* 驳回：必须填写原因，和审批中心的处理口径一致 */}
          <AlertDialog open={!!rejecting} onOpenChange={(o) => !o && (setRejecting(null), setRejectReason(''))}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>驳回这张单据？</AlertDialogTitle>
                <AlertDialogDescription>
                  {rejecting ? `${rejecting.label} · ${rejecting.party} · #${rejecting.number}` : ''}
                  <br />
                  驳回原因会回传给发起人，请写明需要修改的内容。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="例如：成本价与最新报价不符，请附供应商报价单后重提"
                className="min-h-24 bg-page"
              />
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction
                  disabled={!rejectReason.trim() || !!busy}
                  onClick={(e) => {
                    e.preventDefault();
                    if (rejecting) decideApproval(rejecting, 'reject', rejectReason.trim());
                  }}
                  className="bg-bad text-surface hover:bg-bad/90"
                >
                  {busy ? '处理中…' : '确认驳回'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {/* 批量驳回：统一填写一次原因，逐单回传 */}
          <AlertDialog
            open={batchRejectTargets.length > 0}
            onOpenChange={(o) => {
              if (!o) {
                setBatchRejectTargets([]);
                setBatchRejectReason('');
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>批量驳回 {batchRejectTargets.length} 张单据？</AlertDialogTitle>
                <AlertDialogDescription>
                  以下单据将统一使用本条原因驳回：
                  <br />
                  <span className="num text-ink">
                    {batchRejectTargets
                      .slice(0, 6)
                      .map((r) => `#${r.number}`)
                      .join('、')}
                    {batchRejectTargets.length > 6 ? ' 等' : ''}
                  </span>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Textarea
                value={batchRejectReason}
                onChange={(e) => setBatchRejectReason(e.target.value)}
                placeholder="请填写统一的驳回原因"
                className="min-h-24 bg-page"
              />
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction
                  disabled={!batchRejectReason.trim() || busy === 'batch-reject'}
                  onClick={(e) => {
                    e.preventDefault();
                    rejectSelected();
                  }}
                  className="bg-bad text-surface hover:bg-bad/90"
                >
                  {busy === 'batch-reject' ? '处理中…' : `确认驳回 ${batchRejectTargets.length} 单`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {/* 催收：生成可直接发送的催收文案，批量时合并为一条 */}
          <AlertDialog open={collectTargets.length > 0} onOpenChange={(o) => !o && setCollectTargets([])}>
            <AlertDialogContent className="max-w-[560px]">
              <AlertDialogHeader>
                <AlertDialogTitle>催收提醒 · {collectTargets.length} 张单据</AlertDialogTitle>
                <AlertDialogDescription>
                  文案已汇总客户、单号、未收金额和到期日。复制后可直接发邮件或聊天窗口。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Textarea
                readOnly
                value={collectMessage}
                className="min-h-48 bg-page font-mono text-cn-xs"
              />
              <AlertDialogFooter>
                <AlertDialogCancel>关闭</AlertDialogCancel>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (collectTargets.length === 1) {
                      router.push(`/receivable?focus=${collectTargets[0]._id}`);
                      setCollectTargets([]);
                    }
                  }}
                  disabled={collectTargets.length !== 1}
                >
                  查看台账
                </Button>
                <AlertDialogAction
                  onClick={(e) => {
                    e.preventDefault();
                    copyCollectMessage();
                  }}
                >
                  复制催收文案
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog open={deliverTargets.length > 0} onOpenChange={(o) => !o && setDeliverTargets([])}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>确认出库 {deliverTargets.length} 单？</AlertDialogTitle>
                <AlertDialogDescription>
                  系统将按单内数量扣减实际库存并生成出库记录。若库存不足，接口会逐单返回失败原因。
                  <br />
                  <span className="num text-ink">
                    {deliverTargets
                      .slice(0, 6)
                      .map((r) => `SO-${r.number}`)
                      .join('、')}
                    {deliverTargets.length > 6 ? ` 等 ${deliverTargets.length} 单` : ''}
                  </span>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction
                  disabled={busy === 'delivery'}
                  onClick={(e) => {
                    e.preventDefault();
                    confirmDeliveries(deliverTargets);
                  }}
                >
                  {busy === 'delivery' ? '出库中…' : '确认出库'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </PageShell>
  );
}

function ActionQueue({
  tone,
  title,
  count,
  empty,
  href,
  items,
  selected,
  onSelectionChange,
  bulk,
}: {
  tone: 'warn' | 'info' | 'bad';
  title: string;
  count: number;
  empty: string;
  href: string;
  selected: string[];
  onSelectionChange: (keys: string[]) => void;
  bulk?: ReactNode;
  items: {
    key: string;
    title: string;
    meta: string;
    amount: number;
    href: string;
    action?: ReactNode;
  }[];
}) {
  const router = useRouter();
  const bar = tone === 'warn' ? 'bg-warn' : tone === 'info' ? 'bg-info' : 'bg-bad';
  const keys = items.map((i) => i.key);
  const allChecked = keys.length > 0 && keys.every((k) => selected.includes(k));
  const someChecked = keys.some((k) => selected.includes(k));

  const toggleAll = (checked: boolean) => {
    if (checked) onSelectionChange(Array.from(new Set([...selected, ...keys])));
    else onSelectionChange(selected.filter((k) => !keys.includes(k)));
  };

  const toggle = (key: string, checked: boolean) => {
    onSelectionChange(checked ? Array.from(new Set([...selected, key])) : selected.filter((k) => k !== key));
  };

  return (
    <section className="self-start overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <div className="flex items-center gap-2.5 border-b border-line-subtle px-4 py-3">
        <span className={`h-4 w-1.5 rounded-tag ${bar}`} aria-hidden />
        {items.length > 0 && (
          <Checkbox
            checked={allChecked ? true : someChecked ? 'indeterminate' : false}
            onCheckedChange={(v) => toggleAll(v === true)}
            aria-label={`选择${title}全部`}
          />
        )}
        <h3 className="text-cn-base font-medium text-ink">{title}</h3>
        <span className="num text-cn-xs text-ink-3">{count}</span>
        <button
          type="button"
          onClick={() => router.push(href)}
          className="ml-auto text-cn-xs text-ink-3 transition-colors hover:text-brand"
        >
          查看全部 →
        </button>
      </div>

      {selected.length > 0 && (
        <div className="flex items-center gap-3 border-b border-line-subtle bg-brand-bg/60 px-4 py-2">
          <span className="num text-cn-xs text-ink-2">已选 {selected.length} 项</span>
          {bulk}
        </div>
      )}

      {items.length === 0 ? (
        <p className="px-4 py-4 text-center text-cn-sm text-ink-3">{empty}</p>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {items.map((it) => (
            <li key={it.key} className="flex items-center gap-2 px-4 py-2.5 transition-colors hover:bg-raised">
              <Checkbox
                checked={selected.includes(it.key)}
                onCheckedChange={(v) => toggle(it.key, v === true)}
                aria-label="选择此项"
              />
              <button
                type="button"
                onClick={() => router.push(it.href)}
                className="min-w-0 flex-1 text-left"
              >
                <span className="block truncate text-cn-sm text-ink">{it.title}</span>
                <span className="block truncate text-cn-xs text-ink-3">{it.meta}</span>
              </button>
              <span className="num shrink-0 text-cn-xs text-ink-2">¥ {Number(it.amount || 0).toFixed(0)}</span>
              {it.action && (
                <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  {it.action}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

