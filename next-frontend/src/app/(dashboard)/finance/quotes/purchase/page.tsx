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

export default function PurchaseAuditPage() {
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
      const res = await http.get('purchase/list', { params: { page, items: 10, auditStatus: 'pending' } });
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

  const submitAudit = async () => {
    if (!target) return;
    if (action === 'rejected' && !note.trim()) return toast.warning('拒绝请填写原因');
    setAuditing(true);
    try {
      await http.patch(`purchase/audit/${target._id}`, { status: action, note });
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
      key: 'number',
      title: '采购单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => <span className="text-cn-sm text-ink-2">{r.supplier?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '下单日',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'totalAmount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-ink" />,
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
        <div className="flex justify-end gap-1">
          <ActionLink onClick={() => openAudit(r, 'approved')}>通过</ActionLink>
          <ActionLink onClick={() => openAudit(r, 'rejected')} tone="danger">
            拒绝
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell title="采购报价审核" subtitle="采购单需财务审核价格，通过后方可收货入库">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="待审核" value={pagination.count} unit="张" tone="accent" />
        <MetricCard label="本页金额" value={data.reduce((s, r) => s + Number(r.totalAmount || 0), 0)} unit="元" />
        <MetricCard label="本页供应商数" value={new Set(data.map((r) => r.supplier?.name).filter(Boolean)).size} unit="家" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="没有待审核的采购单" description="采购单提交后会进入这里" />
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
        title={action === 'approved' ? '通过审核' : '拒绝审核'}
        description={`采购单 #${target?.number || ''}`}
        width={480}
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
        <FormGroup title="采购信息">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">供应商</p>
              <p className="text-cn-sm text-ink">{target?.supplier?.name || '—'}</p>
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">采购金额</p>
              <Money value={target?.totalAmount} className="text-ink" />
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
