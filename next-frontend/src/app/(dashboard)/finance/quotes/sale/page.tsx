'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export default function SaleQuoteAuditPage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const router = useRouter();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [target, setTarget] = useState<any | null>(null);
  const [action, setAction] = useState<'approved' | 'rejected'>('approved');
  const [note, setNote] = useState('');
  const [auditing, setAuditing] = useState(false);
  const [converting, setConverting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('quote/list');
      const body = res.data;
      if (body.success) setData(body.result || []);
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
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
      await http.patch(`quote/review/${target._id}`, { status: action, note });
      toast.success(action === 'approved' ? '已通过' : '已拒绝');
      setTarget(null);
      load();
    } catch (e: any) {
      toast.error(e?.message || '审核失败');
    } finally {
      setAuditing(false);
    }
  };

  const pending = data.filter((r) => (r.status || 'pending') === 'pending').length;
  const approved = data.filter((r) => r.status === 'approved').length;

  const toSale = (row: any) => {
    const qs = new URLSearchParams();
    qs.set('quote', row._id);
    const cid = typeof row.client === 'string' ? row.client : row.client?._id || '';
    if (cid) qs.set('client', cid);
    qs.set('note', `由报价单 #${row.number || ''} 转入`);
    router.push(`/sale/create?${qs.toString()}`);
  };

  const toInvoice = async (row: any) => {
    setConverting(row._id);
    try {
      const res = await http.post(`quote/convert/${row._id}`);
      const body = res.data;
      if (!body?.success) throw new Error(body?.message || '转换失败');
      const inv = body.result;
      toast.success(`已生成发票 #${inv?.number || ''}`);
      router.push(`/invoice/read/${inv._id}`);
    } catch (e: any) {
      toast.error(e?.message || '转发票失败');
    } finally {
      setConverting(null);
    }
  };

  const columns: Column[] = [
    {
      key: 'number',
      title: '报价单号',
      render: (r) => <span className="num text-cn-sm text-ink">{r.number || r._id?.slice(-8)}</span>,
    },
    { key: 'client', title: '客户', render: (r) => <span className="text-cn-sm text-ink-2">{r.client?.name || '—'}</span> },
    {
      key: 'date',
      title: '报价日',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'totalAmount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-ink" />,
    },
    {
      key: 'status',
      title: '状态',
      render: (r) =>
        r.status === 'approved' ? (
          <StatusTag tone="ok">已通过</StatusTag>
        ) : r.status === 'rejected' ? (
          <StatusTag tone="bad">已拒绝</StatusTag>
        ) : (
          <StatusTag tone="warn">待审核</StatusTag>
        ),
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          {r.status === 'approved' ? (
            <>
              <ActionLink tone="primary" onClick={() => toSale(r)}>
                转销售单
              </ActionLink>
              <ActionLink onClick={() => toInvoice(r)}>
                {converting === r._id ? '转换中…' : '转发票'}
              </ActionLink>
            </>
          ) : r.status === 'rejected' ? (
            <ActionLink onClick={() => openAudit(r, 'approved')}>撤销驳回</ActionLink>
          ) : (
            <>
              <ActionLink onClick={() => openAudit(r, 'approved')}>通过</ActionLink>
              <ActionLink onClick={() => openAudit(r, 'rejected')} tone="danger">
                拒绝
              </ActionLink>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <PageShell title="客户报价审核" subtitle="报价金额与折扣需审核，通过后可转为销售单">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="待审核" value={pending} unit="份" tone="accent" />
        <MetricCard label="已通过" value={approved} unit="份" />
        <MetricCard label="报价总额" value={data.reduce((s, r) => s + Number(r.totalAmount || 0), 0)} unit="元" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="暂无报价单" description="销售人提交报价后会出现在这里" />
          ) : (
            <DataTable columns={columns} data={data} rowKey={(r) => r._id} loading={loading} />
          )}
        </SectionCard>
      </div>

      <Drawer
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title={action === 'approved' ? '通过审核' : '拒绝审核'}
        description={`报价单 #${target?.number || ''}`}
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
        <FormGroup title="报价信息">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">客户</p>
              <p className="text-cn-sm text-ink">{target?.client?.name || '—'}</p>
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">报价金额</p>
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
