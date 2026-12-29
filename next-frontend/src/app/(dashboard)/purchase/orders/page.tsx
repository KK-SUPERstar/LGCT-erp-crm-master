'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Plus, Search } from 'lucide-react';

const STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'neutral' | 'bad' }> = {
  received: { text: '已收货', tone: 'ok' },
  pending: { text: '待收货', tone: 'warn' },
  cancelled: { text: '已作废', tone: 'neutral' },
};

const AUDIT: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' }> = {
  approved: { text: '已审核', tone: 'ok' },
  pending: { text: '待审核', tone: 'warn' },
  rejected: { text: '已驳回', tone: 'bad' },
};

type ChipKey = 'all' | 'pending' | 'received' | 'audit';

export default function PurchaseOrdersPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [chip, setChip] = useState<ChipKey>('all');
  const [q, setQ] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('q') || '';
  });
  const [kw, setKw] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('q') || '';
  });
  const [serverQ, setServerQ] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('q') || '';
  });
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('purchase/list', {
        params: { page, items: 10, q: serverQ.trim() || undefined },
      });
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
  }, [serverQ]);

  useEffect(() => {
    load(1);
  }, [load]);

  // 命令面板 ?q=53 直达：等客户端路由落定后再把关键词填进搜索框
  useEffect(() => {
    const search = new URLSearchParams(window.location.search).get('q');
    if (search) {
      setQ(search);
      setKw(search);
      setServerQ(search);
    }
  }, []);

  const summary = useMemo(() => {
    const total = data.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
    const pending = data.filter((r) => r.status === 'pending' && (r.auditStatus || 'pending') === 'approved').length;
    const audit = data.filter((r) => (r.auditStatus || 'pending') === 'pending' && r.status !== 'cancelled').length;
    return { total, pending, audit };
  }, [data]);

  const rows = useMemo(() => {
    let list = data;
    if (chip === 'pending') list = list.filter((r) => r.status === 'pending' && (r.auditStatus || 'pending') === 'approved');
    if (chip === 'received') list = list.filter((r) => r.status === 'received');
    if (chip === 'audit') list = list.filter((r) => (r.auditStatus || 'pending') === 'pending' && r.status !== 'cancelled');
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.supplier?.name || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const handleReceive = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await http.patch(`purchase/receive/${id}`);
      toast.success('已确认收货，库存与应付已生效');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setBusy(null);
    }
  };

  const handleAudit = async (id: string, status: 'approved' | 'rejected') => {
    if (busy) return;
    setBusy(id);
    try {
      await http.patch(`purchase/audit/${id}`, { status });
      toast.success(status === 'approved' ? '审核通过，待收货入库' : '已驳回，单据作废');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '审核失败');
    } finally {
      setBusy(null);
    }
  };

  const handlePlace = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await http.patch(`purchase/place/${id}`);
      toast.success('采购订单已下达，可执行收货入库');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '下达失败');
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (busy) return;
    if (!window.confirm('删除该采购单？收货与库存记录会一并受影响。')) return;
    setBusy(id);
    try {
      await http.delete(`purchase/delete/${id}`);
      toast.success('已删除');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    } finally {
      setBusy(null);
    }
  };

  const columns: Column[] = [
    { key: 'number', title: '单号', render: (r) => <span className="num text-cn-sm text-ink">#{String(r.number ?? '').replace(/\.0+$/, '')}</span> },
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => <span className="text-cn-sm text-ink">{r.supplier?.name || '—'}</span>,
    },
    {
      key: 'date',
      title: '下单时间',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'items',
      title: '商品行',
      className: 'text-right',
      render: (r) => <Num className="text-ink-2">{(r.items || []).length}</Num>,
    },
    {
      key: 'totalAmount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.totalAmount} className="text-cn-base font-semibold text-ink" />,
    },
    {
      key: 'status',
      title: '收货',
      render: (r) => {
        const m = STATUS[r.status || 'pending'] || STATUS.pending;
        return <StatusTag tone={m.tone}>{m.text}</StatusTag>;
      },
    },
    {
      key: 'auditStatus',
      title: '审核',
      render: (r) => {
        const m = AUDIT[r.auditStatus || 'pending'] || AUDIT.pending;
        return <StatusTag tone={m.tone}>{m.text}</StatusTag>;
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          {(r.auditStatus || 'pending') === 'pending' && ['pending', 'requisition'].includes(r.status || 'pending') && (
            <>
              <ActionLink tone="primary" disabled={busy === r._id} onClick={() => handleAudit(r._id, 'approved')}>
                审核通过
              </ActionLink>
              <ActionLink tone="danger" disabled={busy === r._id} onClick={() => handleAudit(r._id, 'rejected')}>
                驳回
              </ActionLink>
            </>
          )}
          {(r.auditStatus || 'pending') === 'approved' && ['pending', 'requisition'].includes(r.status || 'pending') && (
            <ActionLink tone="primary" disabled={busy === r._id} onClick={() => handlePlace(r._id)}>
              下达订单
            </ActionLink>
          )}
          {(r.auditStatus || 'pending') === 'approved' && ['pending', 'ordered'].includes(r.status || 'pending') && (
            <ActionLink tone="primary" disabled={busy === r._id} onClick={() => handleReceive(r._id)}>
              确认收货
            </ActionLink>
          )}
          <ActionLink tone="danger" disabled={busy === r._id} onClick={() => handleDelete(r._id)}>
            删除
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="采购单"
      subtitle="下单 → 审核 → 收货入库，应付在收货后生效"
      actions={
        <Button asChild>
          <Link href="/purchase/create">
            <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新增采购单
          </Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="本页采购金额"
          tone="accent"
          value={`¥ ${summary.total.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        />
        <MetricCard label="待收货" value={summary.pending} unit="单" delta={summary.pending > 0 ? { text: '待入库', tone: 'warn' } : undefined} />
        <MetricCard label="待审核" value={summary.audit} unit="单" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setKw(q);
                  setServerQ(q);
                }
              }}
              placeholder="单号 / 供应商，回车搜索"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'pending'} onClick={() => setChip('pending')} count={summary.pending}>
            待收货
          </FilterChip>
          <FilterChip active={chip === 'received'} onClick={() => setChip('received')}>
            已收货
          </FilterChip>
          <FilterChip active={chip === 'audit'} onClick={() => setChip('audit')} count={summary.audit}>
            待审核
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="暂无采购单" description="点击右上角新增采购入库单，收货后库存自动增加" />
        ) : (
          <DataTable
            columns={columns}
            data={rows}
            rowKey={(r) => r._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => {
              setPagination((prev) => ({ ...prev, page: p }));
              load(p);
            }}
          />
        )}
      </SectionCard>
    </PageShell>
  );
}
