'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ArrowRight, TriangleAlert } from 'lucide-react';

function priceMove(oldValue: number, pendingValue: number) {
  const next = pendingValue > 0 ? pendingValue : oldValue;
  const diff = next - oldValue;
  const pct = oldValue > 0 ? (diff / oldValue) * 100 : null;
  return { oldValue, next, diff, pct, changed: pendingValue > 0 && Math.abs(diff) > 0.0001 };
}

function PriceMoveCard({
  label,
  oldValue,
  pendingValue,
}: {
  label: string;
  oldValue: number;
  pendingValue: number;
}) {
  const m = priceMove(oldValue, pendingValue);
  return (
    <div className="rounded-card border border-line bg-surface px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-cn-xs text-ink-3">{label}</p>
        {m.changed ? (
          <span
            className={
              'num rounded-tag border px-1.5 py-0.5 text-[10px] ' +
              (m.diff > 0
                ? 'border-warn/30 bg-warn-bg text-warn'
                : 'border-ok/30 bg-ok-bg text-ok')
            }
          >
            {m.diff > 0 ? '+' : ''}
            {m.pct === null ? '—' : `${m.pct.toFixed(1)}%`}
          </span>
        ) : (
          <span className="text-[10px] text-ink-3">未调价</span>
        )}
      </div>
      <div className="mt-2 flex items-end gap-2">
        <span className="num text-cn-xs text-ink-3 line-through">¥{m.oldValue.toFixed(2)}</span>
        <ArrowRight className="mb-0.5 h-3 w-3 text-ink-3" strokeWidth={1.5} />
        <span className="num text-cn-lg font-semibold text-ink">¥{m.next.toFixed(2)}</span>
      </div>
      {m.changed && (
        <p className={'num mt-1 text-cn-xs ' + (m.diff > 0 ? 'text-warn' : 'text-ok')}>
          差额 {m.diff > 0 ? '+' : ''}¥{m.diff.toFixed(2)}
        </p>
      )}
    </div>
  );
}

export default function ProductAuditPage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [target, setTarget] = useState<any | null>(null);
  const [action, setAction] = useState<'approved' | 'rejected'>('approved');
  const [note, setNote] = useState('');
  const [auditing, setAuditing] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('product/list', { params: { page, items: 10, auditStatus: 'pending' } });
      const body = res.data;
      if (body.success) {
        setData(body.result || []);
        if (body.pagination) setPagination((p) => ({ ...p, page, count: body.pagination.count }));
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

  const openAudit = (row: any, act: 'approved' | 'rejected') => {
    setTarget(row);
    setAction(act);
    setNote('');
  };

  const costMove = priceMove(Number(target?.costPrice || 0), Number(target?.pendingCostPrice || 0));
  const retailMove = priceMove(Number(target?.retailPrice || 0), Number(target?.pendingRetailPrice || 0));
  const marginOld =
    retailMove.oldValue > 0
      ? ((retailMove.oldValue - costMove.oldValue) / retailMove.oldValue) * 100
      : null;
  const marginNew =
    retailMove.next > 0 ? ((retailMove.next - costMove.next) / retailMove.next) * 100 : null;
  const marginDelta = marginOld !== null && marginNew !== null ? marginNew - marginOld : null;
  const belowCost = retailMove.next > 0 && retailMove.next < costMove.next;

  const submitAudit = async () => {
    if (!target) return;
    if (action === 'rejected' && !note.trim()) return toast.warning('拒绝请填写原因');
    setAuditing(true);
    try {
      await http.patch(`product/review/${target._id}`, { status: action, note });
      toast.success(action === 'approved' ? '已通过' : '已拒绝');
      setTarget(null);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '审核失败');
    } finally {
      setAuditing(false);
    }
  };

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
    { key: 'category', title: '分类', render: (r) => <span className="text-cn-xs text-ink-2">{r.category || '—'}</span> },
    {
      key: 'costPrice',
      title: '成本价（待审）',
      className: 'text-right',
      render: (r) => (
        <div className="flex flex-col items-end">
          {Number(r.pendingCostPrice || 0) > 0 ? (
            <>
              <Money value={r.pendingCostPrice} className="text-warn" />
              <span className="num text-cn-xs text-ink-3">原 {Number(r.costPrice || 0).toFixed(2)}</span>
            </>
          ) : (
            <Money value={r.costPrice} className="text-ink-3" />
          )}
        </div>
      ),
    },
    {
      key: 'retailPrice',
      title: '零售价（待审）',
      className: 'text-right',
      render: (r) => (
        <div className="flex flex-col items-end">
          {Number(r.pendingRetailPrice || 0) > 0 ? (
            <>
              <Money value={r.pendingRetailPrice} className="text-warn" />
              <span className="num text-cn-xs text-ink-3">原 {Number(r.retailPrice || 0).toFixed(2)}</span>
            </>
          ) : (
            <Money value={r.retailPrice} className="text-ink" />
          )}
        </div>
      ),
    },
    {
      key: 'auditStatus',
      title: '状态',
      render: () => <StatusTag tone="warn">待审核</StatusTag>,
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <ActionLink onClick={() => openAudit(r, 'approved')}>通过</ActionLink>
          <ActionLink onClick={() => openAudit(r, 'rejected')} tone="danger">
            拒绝
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell title="商品改价审核" subtitle="商品价格变更提交后需审核通过，才写入正式成本价与零售价">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="待审核商品" value={pagination.count} unit="个" tone="accent" />
        <MetricCard label="本页合计标价" value={data.reduce((s, r) => s + Number(r.retailPrice || 0), 0)} unit="元" />
        <MetricCard label="本页合计成本" value={data.reduce((s, r) => s + Number(r.costPrice || 0), 0)} unit="元" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="没有待审核的商品" description="所有商品均已通过审核" />
          ) : (
            <DataTable
              columns={columns}
              data={data}
              rowKey={(r) => r._id}
              loading={loading}
              onRowClick={(r) => openAudit(r, 'approved')}
              stickyFirstColumn
              pagination={pagination}
              onPageChange={(p) => {
                setPagination((prev) => ({ ...prev, page: p }));
                load(p);
              }}
            />
          )}
        </SectionCard>
      </div>

      <Drawer
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="价格变动核对"
        description={target ? `${target.name} · ${action === 'approved' ? '准备通过' : '准备拒绝'}` : undefined}
        width={560}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTarget(null)}>
              取消
            </Button>
            <Button onClick={submitAudit} disabled={auditing} variant={action === 'rejected' ? 'destructive' : 'default'}>
              {auditing ? '提交中…' : action === 'approved' ? '确认通过' : '确认拒绝'}
            </Button>
          </div>
        }
      >
        <FormGroup title="价格变动">
          <div className="mb-3 text-cn-xs text-ink-3">左边为当前生效价，右边为本次申请价。</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PriceMoveCard label="成本价" oldValue={Number(target?.costPrice || 0)} pendingValue={Number(target?.pendingCostPrice || 0)} />
            <PriceMoveCard label="零售价" oldValue={Number(target?.retailPrice || 0)} pendingValue={Number(target?.pendingRetailPrice || 0)} />
          </div>

          <div className="mt-3 rounded-card border border-line bg-page px-4 py-3">
            <p className="text-cn-xs text-ink-3">调价影响</p>
            <div className="mt-1.5 grid grid-cols-3 gap-3">
              <div>
                <p className="text-[10px] text-ink-3">单件毛利</p>
                <p className="num mt-0.5 text-cn-sm text-ink">
                  ¥{(retailMove.oldValue - costMove.oldValue).toFixed(2)}
                  <ArrowRight className="mx-1 inline h-3 w-3 text-ink-3" strokeWidth={1.5} />
                  <span className="font-semibold">¥{(retailMove.next - costMove.next).toFixed(2)}</span>
                </p>
              </div>
              <div>
                <p className="text-[10px] text-ink-3">毛利率</p>
                <p className="num mt-0.5 text-cn-sm text-ink">
                  {marginOld === null ? '—' : `${marginOld.toFixed(1)}%`}
                  <ArrowRight className="mx-1 inline h-3 w-3 text-ink-3" strokeWidth={1.5} />
                  <span className={'font-semibold ' + (marginDelta !== null && marginDelta < 0 ? 'text-bad' : 'text-ok')}>
                    {marginNew === null ? '—' : `${marginNew.toFixed(1)}%`}
                  </span>
                </p>
                {marginDelta !== null && (
                  <p className={'num mt-0.5 text-[10px] ' + (marginDelta < 0 ? 'text-bad' : 'text-ok')}>
                    {marginDelta > 0 ? '+' : ''}
                    {marginDelta.toFixed(1)} 个百分点
                  </p>
                )}
              </div>
              <div>
                <p className="text-[10px] text-ink-3">售价空间</p>
                <p className="num mt-0.5 text-cn-sm text-ink">
                  ¥{(retailMove.next - costMove.next).toFixed(2)}
                </p>
                <p className="mt-0.5 text-[10px] text-ink-3">按申请价计算</p>
              </div>
            </div>
          </div>

          {belowCost && (
            <p className="mt-3 flex items-start gap-2 rounded-control border border-bad/30 bg-bad-bg/60 px-3 py-2 text-cn-xs leading-relaxed text-bad">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
              调价后零售价低于成本价，通过后每卖出一件都会产生亏损，请确认是否仍需通过。
            </p>
          )}
        </FormGroup>

        <FormGroup title="商品信息">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">商品条码</p>
              <p className="num mt-0.5 text-cn-sm text-ink">{target?.barcode || '—'}</p>
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">分类</p>
              <p className="mt-0.5 text-cn-sm text-ink">{target?.category || '—'}</p>
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">当前库存</p>
              <p className="num mt-0.5 text-cn-sm text-ink">{Number(target?.stock || 0)}</p>
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">商品单位</p>
              <p className="mt-0.5 text-cn-sm text-ink">{target?.unit || '件'}</p>
            </div>
          </div>
        </FormGroup>
        <FormGroup title="审核意见">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={action === 'rejected' ? '拒绝原因（必填）' : '备注（可选）'}
            className="min-h-24 text-cn-sm"
          />
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
