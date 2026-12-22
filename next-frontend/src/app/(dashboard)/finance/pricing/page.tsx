'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Save } from 'lucide-react';
import Link from 'next/link';

export default function PricingPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('product/list', { params: { page, items: 10 } });
      const body = res.data;
      if (body.success) {
        const list = body.result || [];
        setData(list);
        setPrices((prev) => {
          const next = { ...prev };
          list.forEach((p: any) => {
            if (!(p._id in next)) next[p._id] = Number(p.retailPrice || 0);
          });
          return next;
        });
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

  const pending = useMemo(
    () => data.filter((p) => prices[p._id] !== undefined && Number(prices[p._id]) !== Number(p.retailPrice || 0)),
    [data, prices]
  );

  const save = async () => {
    if (!pending.length) return toast.warning('没有需要保存的改动');
    setSaving(true);
    try {
      await http.post('pricing/save', { products: pending.map((p) => ({ _id: p._id, retailPrice: Number(prices[p._id]) })) });
      toast.success('定价已保存');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setSaving(false);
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
      title: '成本价',
      className: 'text-right',
      render: (r) => <Money value={r.costPrice} className="text-ink-3" />,
    },
    {
      key: 'retailPrice',
      title: '当前零售价',
      className: 'text-right',
      render: (r) => <Money value={r.retailPrice} className="text-ink-2" />,
    },
    {
      key: 'newPrice',
      title: '新零售价',
      className: 'text-right',
      render: (r) => (
        <Input
          type="number"
          step="0.01"
          className={`num ml-auto h-8 w-28 text-right text-cn-xs ${
            Number(prices[r._id]) !== Number(r.retailPrice || 0) ? 'border-brand text-ink' : ''
          }`}
          value={prices[r._id] ?? ''}
          onChange={(e) => setPrices((prev) => ({ ...prev, [r._id]: Number(e.target.value) }))}
        />
      ),
    },
    {
      key: 'margin',
      title: '新毛利率',
      className: 'text-right',
      render: (r) => {
        const np = Number(prices[r._id] || 0);
        if (!np) return <span className="text-cn-xs text-ink-3">—</span>;
        const m = ((np - Number(r.costPrice || 0)) / np) * 100;
        return <span className={`num text-cn-xs ${m < 10 ? 'text-bad' : 'text-ok'}`}>{m.toFixed(1)}%</span>;
      },
    },
  ];

  return (
    <PageShell
      title="商品定价管理"
      subtitle="集中调整零售价，仅保存有改动的行"
      actions={
        <Button onClick={save} disabled={saving || !pending.length}>
          <Save className="mr-1 h-4 w-4" strokeWidth={1.5} /> {saving ? '保存中…' : `保存定价${pending.length ? `（${pending.length}）` : ''}`}
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="商品总数" value={pagination.count} unit="个" tone="accent" />
        <MetricCard label="待保存改动" value={pending.length} unit="行" />
        <MetricCard
          label="本页调整幅度"
          value={pending.reduce((s, p) => s + Math.abs(Number(prices[p._id]) - Number(p.retailPrice || 0)), 0)}
          unit="元"
        />
      </div>

      <div className="mt-4">
        <Toolbar>
          <Link href="/finance/price-adjust" className="text-cn-xs text-brand-strong hover:underline">
            单商品调价（含原因）
          </Link>
          <Link href="/finance/price-adjust/history" className="ml-4 text-cn-xs text-ink-2 hover:underline">
            历史调价记录
          </Link>
          <span className="ml-auto text-cn-xs text-ink-3">修改后点击右上角保存，整页改动一次性提交</span>
        </Toolbar>
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          {data.length === 0 ? (
            <EmptyState title="暂无商品" description="先在商品管理中创建商品" />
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
    </PageShell>
  );
}
