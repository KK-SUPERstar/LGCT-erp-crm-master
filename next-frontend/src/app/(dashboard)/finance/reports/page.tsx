'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Money, EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';

const fmtMoney = (x: any) => Number(x || 0).toFixed(2);

function isNumericKey(k: string) {
  return /amount|total|price|cost|balance|profit|payable|receivable|value|income|expense/i.test(k);
}

function Value({ k, v }: { k: string; v: any }) {
  if (v === null || v === undefined || v === '') return <span className="text-ink-3">—</span>;
  if (typeof v === 'number') return <span className="num text-ink">{fmtMoney(v)}</span>;
  if (typeof v === 'boolean') return <span className={v ? 'text-ok' : 'text-ink-3'}>{v ? '是' : '否'}</span>;
  if (typeof v === 'string' && isNumericKey(k) && !Number.isNaN(Number(v)) && v.trim() !== '')
    return <span className="num text-ink">{fmtMoney(v)}</span>;
  return <span className="text-ink">{String(v)}</span>;
}

function KeyValueRows({ data }: { data: any }) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return <EmptyState title="暂无数据" description="该维度尚未产生记录" />;
  }
  const entries = Object.entries(data).filter(([k]) => !k.startsWith('_'));
  if (entries.length === 0) return <EmptyState title="暂无数据" description="该维度尚未产生记录" />;
  return (
    <div className="divide-y divide-line-subtle">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between py-2 text-cn-sm">
          <span className="text-ink-3">{k}</span>
          <Value k={k} v={v} />
        </div>
      ))}
    </div>
  );
}

function SimpleTable({ data }: { data: any }) {
  if (!Array.isArray(data) || data.length === 0) {
    return <EmptyState title="暂无明细" description="该维度尚未产生记录" />;
  }
  const keys = Object.keys(data[0]).filter((k) => !k.startsWith('_'));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-cn-sm">
        <thead>
          <tr className="bg-raised text-cn-xs text-ink-2">
            {keys.map((k) => (
              <th key={k} className="whitespace-nowrap px-3 py-2 text-left font-medium">
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr key={row._id || i} className="border-t border-line-subtle">
              {keys.map((k) => (
                <td key={k} className="whitespace-nowrap px-3 py-2">
                  <Value k={k} v={row[k]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function FinanceReportsPage() {
  const [data, setData] = useState<any>({});
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('finance/analytics');
      const body = res.data;
      if (body.success) setData(body.result || {});
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const { receivablePayable, cashFlow, profit, balance } = data || {};

  return (
    <PageShell
      title="财务报表"
      subtitle="应收应付 / 现金流 / 利润 / 资产负债"
      actions={
        <Button variant="outline" onClick={load} disabled={loading}>
          <RefreshCw className="mr-1 h-4 w-4" strokeWidth={1.5} /> {loading ? '刷新中…' : '刷新'}
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SectionCard title="应收应付" hint="按客户与供应商归集">
          {Array.isArray(receivablePayable) ? <SimpleTable data={receivablePayable} /> : <KeyValueRows data={receivablePayable} />}
        </SectionCard>

        <SectionCard title="现金流" hint="近 90 天进出">
          <SimpleTable data={cashFlow} />
        </SectionCard>

        <SectionCard title="利润" hint="收入 - 成本 - 费用">
          <KeyValueRows data={profit} />
        </SectionCard>

        <SectionCard title="资产负债表" hint="资产、负债与所有者权益">
          <KeyValueRows data={balance} />
        </SectionCard>
      </div>
    </PageShell>
  );
}
