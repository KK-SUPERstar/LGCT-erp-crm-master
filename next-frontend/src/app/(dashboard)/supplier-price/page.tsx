'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, FormGroup } from '@/components/kit';
import { StatusTag, Money, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus } from 'lucide-react';

const REVIEW: Record<string, { tone: 'ok' | 'bad' | 'warn'; text: string }> = {
  approved: { tone: 'ok', text: '已通过' },
  rejected: { tone: 'bad', text: '已驳回' },
  pending: { tone: 'warn', text: '待审核' },
};

type ChipKey = 'all' | 'pending' | 'approved' | 'rejected';

export default function SupplierPricePage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [chip, setChip] = useState<ChipKey>('all');

  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [supplier, setSupplier] = useState<string>('');
  const [product, setProduct] = useState<string>('');
  const [costPrice, setCostPrice] = useState(0);
  const [retailPrice, setRetailPrice] = useState(0);
  const [saving, setSaving] = useState(false);

  const [reviewTarget, setReviewTarget] = useState<any | null>(null);
  const [reviewStatus, setReviewStatus] = useState<'approved' | 'rejected'>('approved');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('supplierprice/list', { params: { page, items: 10 } });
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

  useEffect(() => {
    http.get('supplier/listAll').then((r) => setSuppliers(r.data?.result || [])).catch(() => {});
    http.get('product/listAll').then((r) => setProducts(r.data?.result || [])).catch(() => {});
  }, []);

  const counts = useMemo(
    () => ({
      pending: data.filter((r) => (r.status || 'pending') === 'pending').length,
      approved: data.filter((r) => r.status === 'approved').length,
      rejected: data.filter((r) => r.status === 'rejected').length,
    }),
    [data]
  );

  const rows = useMemo(() => {
    if (chip === 'all') return data;
    if (chip === 'pending') return data.filter((r) => (r.status || 'pending') === 'pending');
    return data.filter((r) => r.status === chip);
  }, [data, chip]);

  const openCreate = () => {
    setSupplier('');
    setProduct('');
    setCostPrice(0);
    setRetailPrice(0);
    setFormOpen(true);
  };

  const submitCreate = async () => {
    if (!supplier) return toast.warning('请选择供应商');
    if (!product) return toast.warning('请选择商品');
    setSaving(true);
    try {
      await http.post('supplierprice/create', {
        supplier,
        product,
        costPrice: Number(costPrice),
        retailPrice: Number(retailPrice),
      });
      toast.success('报价创建成功，等待财务审核');
      setFormOpen(false);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const openReview = (record: any) => {
    setReviewTarget(record);
    setReviewStatus('approved');
    setReviewNote('');
  };

  const submitReview = async () => {
    if (!reviewTarget) return;
    if (reviewStatus === 'rejected' && !reviewNote.trim()) return toast.warning('驳回请填写原因');
    setReviewing(true);
    try {
      await http.patch(`supplierprice/review/${reviewTarget._id}`, { status: reviewStatus, note: reviewNote });
      toast.success('审核完成');
      setReviewTarget(null);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '审核失败');
    } finally {
      setReviewing(false);
    }
  };

  const margin = useMemo(() => {
    if (!retailPrice || !costPrice) return null;
    return ((retailPrice - costPrice) / retailPrice) * 100;
  }, [costPrice, retailPrice]);

  const columns: Column[] = [
    {
      key: 'supplier',
      title: '供应商',
      render: (r) => <span className="text-cn-sm text-ink">{r.supplier?.name || '—'}</span>,
    },
    {
      key: 'product',
      title: '商品',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-cn-sm text-ink-2">{r.product?.name || '—'}</p>
          <p className="num truncate text-cn-xs text-ink-3">{r.product?.barcode || ''}</p>
        </div>
      ),
    },
    {
      key: 'costPrice',
      title: '进价',
      className: 'text-right',
      render: (r) => <Money value={r.costPrice} className="text-ink-2" />,
    },
    {
      key: 'retailPrice',
      title: '零售价',
      className: 'text-right',
      render: (r) => <Money value={r.retailPrice} className="text-ink" />,
    },
    {
      key: 'margin',
      title: '毛利率',
      className: 'text-right',
      render: (r) => {
        const c = Number(r.costPrice || 0);
        const p = Number(r.retailPrice || 0);
        if (!p) return <span className="text-cn-xs text-ink-3">—</span>;
        const m = ((p - c) / p) * 100;
        return <span className={`num text-cn-xs ${m < 10 ? 'text-warn' : 'text-ok'}`}>{m.toFixed(1)}%</span>;
      },
    },
    {
      key: 'status',
      title: '状态',
      render: (r) => {
        const s = REVIEW[r.status] || REVIEW.pending;
        return <StatusTag tone={s.tone}>{s.text}</StatusTag>;
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) =>
        r.status !== 'approved' ? <ActionLink onClick={() => openReview(r)}>审核</ActionLink> : <span className="text-cn-xs text-ink-3">已生效</span>,
    },
  ];

  return (
    <PageShell
      title="供应商报价"
      subtitle="供应商进价与建议零售价，审核通过后进入采购选价"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建报价
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="待审核" value={counts.pending} unit="条" tone="accent" />
        <MetricCard label="已通过" value={counts.approved} unit="条" />
        <MetricCard label="已驳回" value={counts.rejected} unit="条" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')} count={data.length}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'pending'} onClick={() => setChip('pending')} count={counts.pending}>
            待审核
          </FilterChip>
          <FilterChip active={chip === 'approved'} onClick={() => setChip('approved')} count={counts.approved}>
            已通过
          </FilterChip>
          <FilterChip active={chip === 'rejected'} onClick={() => setChip('rejected')} count={counts.rejected}>
            已驳回
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="没有匹配的报价" description="调整筛选，或新建一条供应商报价" />
        ) : (
          <DataTable
            columns={columns}
            data={rows}
            rowKey={(r) => r._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
          />
        )}
      </SectionCard>

      <Drawer
        open={formOpen}
        onOpenChange={setFormOpen}
        title="新建供应商报价"
        description="审核通过后，采购下单可直接取用该价"
        width={480}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button onClick={submitCreate} disabled={saving}>
              {saving ? '提交中…' : '创建'}
            </Button>
          </div>
        }
      >
        <FormGroup title="对象">
          <div className="space-y-1.5">
            <p className="text-cn-xs text-ink-2">供应商 *</p>
            <Select value={supplier} onValueChange={setSupplier}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="选择供应商" />
              </SelectTrigger>
              <SelectContent>
                {suppliers.map((c) => (
                  <SelectItem key={c._id} value={c._id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <p className="text-cn-xs text-ink-2">商品 *</p>
            <Select value={product} onValueChange={setProduct}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="选择商品" />
              </SelectTrigger>
              <SelectContent>
                {products.map((p) => (
                  <SelectItem key={p._id} value={p._id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </FormGroup>

        <FormGroup title="价格">
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="number"
              step="0.01"
              value={costPrice || ''}
              onChange={(e) => setCostPrice(Number(e.target.value))}
              placeholder="进价"
              className="num h-9 text-cn-sm"
            />
            <Input
              type="number"
              step="0.01"
              value={retailPrice || ''}
              onChange={(e) => setRetailPrice(Number(e.target.value))}
              placeholder="零售价"
              className="num h-9 text-cn-sm"
            />
          </div>
          {margin !== null && (
            <p className="text-cn-xs text-ink-3">
              毛利率 {margin.toFixed(1)}% · 单件毛利 ¥{(retailPrice - costPrice).toFixed(2)}
              {margin < 10 && <span className="ml-1 text-warn">· 低于 10% 会被重点审核</span>}
            </p>
          )}
        </FormGroup>
      </Drawer>

      <Drawer
        open={!!reviewTarget}
        onOpenChange={(o) => !o && setReviewTarget(null)}
        title="审核报价"
        description={reviewTarget ? `${reviewTarget.supplier?.name || '—'} / ${reviewTarget.product?.name || '—'}` : ''}
        width={480}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReviewTarget(null)}>
              取消
            </Button>
            <Button onClick={submitReview} disabled={reviewing} variant={reviewStatus === 'rejected' ? 'destructive' : 'default'}>
              {reviewing ? '提交中…' : reviewStatus === 'rejected' ? '确认驳回' : '确认通过'}
            </Button>
          </div>
        }
      >
        <FormGroup title="报价对照">
          <div className="grid grid-cols-2 gap-3 text-cn-sm">
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">进价</p>
              <Money value={reviewTarget?.costPrice} className="text-ink" />
            </div>
            <div className="rounded-control bg-raised px-3 py-2">
              <p className="text-cn-xs text-ink-3">零售价</p>
              <Money value={reviewTarget?.retailPrice} className="text-ink" />
            </div>
          </div>
        </FormGroup>

        <FormGroup title="审核结论">
          <div className="space-y-1.5">
            <p className="text-cn-xs text-ink-2">结果</p>
            <Select value={reviewStatus} onValueChange={(v) => setReviewStatus(v as 'approved' | 'rejected')}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="approved">通过</SelectItem>
                <SelectItem value="rejected">驳回</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Textarea
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
            placeholder={reviewStatus === 'rejected' ? '驳回原因（必填）' : '备注（可选）'}
            className="min-h-24 text-cn-sm"
          />
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
