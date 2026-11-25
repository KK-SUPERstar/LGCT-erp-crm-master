'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export default function SalesReturnAuditPage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [target, setTarget] = useState<any | null>(null);
  const [action, setAction] = useState<'confirmed' | 'rejected'>('confirmed');
  const [note, setNote] = useState('');
  const [auditing, setAuditing] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('salesreturn/list', { params: { page, items: 10 } });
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

  const openAudit = (row: any, act: 'confirmed' | 'rejected') => {
    setTarget(row);
    setAction(act);
    setNote('');
  };

  const submitAudit = async () => {
    if (!target) return;
    if (action === 'rejected' && !note.trim()) return toast.warning('拒绝请填写原因');
    setAuditing(true);
    try {
      await http.patch(`salesreturn/finance/${target._id}`, { status: action, note });
      toast.success(action === 'confirmed' ? '已确认' : '已拒绝');
      setTarget(null);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '确认失败');
    } finally {
      setAuditing(false);
    }
  };

  const pendingCount = data.filter((r) => !r.status || r.status === 'pending').length;

  const columns: Column[] = [
    {
      key: 'number',
      title: '退货单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    {
      key: 'client',
      title: '客户',
      render: (r) => <span className="text-cn-sm text-ink-2">{r.client?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '退货日',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'totalAmount',
      title: '退款金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-warn" />,
    },
    {
      key: 'status',
      title: '状态',
      render: (r) =>
        r.status === 'confirmed' ? (
          <StatusTag tone="ok">已确认</StatusTag>
        ) : r.status === 'rejected' ? (
          <StatusTag tone="bad">已拒绝</StatusTag>
        ) : (
          <StatusTag tone="warn">待确认</StatusTag>
        ),
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <ActionLink onClick={() => openAudit(r, 'confirmed')}>确认</ActionLink>
          <ActionLink onClick={() => openAudit(r, 'rejected')} tone="danger">
            拒绝
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell title="销售退货审核" subtitle="财务确认退货单，确认后冲减应收与库存">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="退货单总数" value={pagination.count} unit="张" tone="accent" />
        <MetricCard label="本页待确认" value={pendingCount} unit="张" />
        <MetricCard label="本页退款金额" value={data.reduce((s, r) => s + Number(r.totalAmount || 0), 0)} unit="元" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="暂无退货单" description="销售退货提交后会进入这里等待确认" />
          ) : (
            <DataTable
              columns={columns}
              data={data}
              rowKey={(r) => r._id}
              loading={loading}
              pagination={pagination}
              onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
            />
          )}
        </SectionCard>
      </div>

      <Drawer
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title={action === 'confirmed' ? '确认退货' : '拒绝退货'}
        description={`退货单 #${target?.number || ''}`}
        width={480}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTarget(null)}>
              取消
            </Button>
            <Button onClick={submitAudit} disabled={auditing} variant={action === 'rejected' ? 'destructive' : 'default'}>
              {auditing ? '提交中…' : action === 'confirmed' ? '确认' : '确认拒绝'}
            </Button>
          </div>
        }
      >
        <FormGroup title="退款信息">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">客户</p>
              <p className="text-cn-sm text-ink">{target?.client?.name || '—'}</p>
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">退款金额</p>
              <Money value={target?.totalAmount} className="text-warn" />
            </div>
          </div>
        </FormGroup>
        <FormGroup title="备注">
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
