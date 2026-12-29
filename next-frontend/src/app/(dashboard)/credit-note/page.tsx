'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { FileText, Ban } from 'lucide-react';

interface CnItem { product: string; name: string; quantity: number; unitPrice: number; amount: number; taxRate: number; taxAmount: number; costAmount: number }
interface CnRow {
  _id: string; number: string; saleNumber: string; returnNumber: string; clientName: string;
  items: CnItem[]; totalAmount: number; taxAmount: number; costAmount: number; status: string;
}

export default function CreditNotePage() {
  const [notes, setNotes] = useState<CnRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    load();
  }, []);

  const load = async () => {
    try {
      const res = await http.get('creditnote/list');
      setNotes(res.data?.result || []);
    } catch { /* ignore */ }
  };

  const voidNote = async (id: string, number: string) => {
    if (!window.confirm(`确定作废贷项凭证「${number}」？作废后不可恢复。`)) return;
    setLoading(true);
    try {
      const res = await http.post(`creditnote/void/${id}`, {});
      const body = res.data;
      if (body.success) {
        toast.success(body.message || '贷项凭证已作废');
        load();
      } else {
        toast.error(body.message || '作废失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '作废失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageShell title="贷项凭证" subtitle="销售退货财务确认时按原销售行项目精确反冲收入、销项税与成本（负数凭证）">
      <SectionCard title="贷项凭证列表" hint="退货确认自动生成；金额为负表示反冲收入/销项税/成本，供财务冲销与审计">
        <div className="space-y-3">
          {notes.map((n) => (
            <div key={n._id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="num text-cn-sm font-semibold text-ink">{n.number}</span>
                {n.status === 'issued'
                  ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-cn-xs font-medium text-emerald-700">已开出</span>
                  : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-cn-xs font-medium text-slate-600">已作废</span>}
                <span className="text-cn-xs text-ink-3">销售单 {n.saleNumber || '—'} · 退货单 {n.returnNumber || '—'} · 客户 {n.clientName || '—'}</span>
                {n.status === 'issued' && (
                  <Button variant="ghost" size="sm" onClick={() => voidNote(n._id, n.number)}><Ban className="mr-1 h-3.5 w-3.5" />作废</Button>
                )}
              </div>
              <div className="mt-2 grid gap-1 border-t border-border pt-2 text-cn-xs">
                {(n.items || []).map((it, i) => (
                  <div key={i} className="text-ink-2">
                    {it.name} ×{it.quantity}：收入 <span className="num text-red-600">{it.amount.toFixed(2)}</span>，
                    销项税({it.taxRate}%) <span className="num text-red-600">{it.taxAmount.toFixed(2)}</span>，
                    成本 <span className="num text-red-600">{it.costAmount.toFixed(2)}</span>
                  </div>
                ))}
                <div className="mt-1 flex gap-4 border-t border-border pt-1 font-medium">
                  <span className="text-ink">收入合计 <span className="num text-red-600">{n.totalAmount.toFixed(2)}</span></span>
                  <span className="text-ink">销项税合计 <span className="num text-red-600">{n.taxAmount.toFixed(2)}</span></span>
                  <span className="text-ink">成本合计 <span className="num text-red-600">{n.costAmount.toFixed(2)}</span></span>
                </div>
              </div>
            </div>
          ))}
          {!notes.length && <p className="py-6 text-center text-cn-sm text-ink-3">暂无贷项凭证（销售退货确认时自动生成）</p>}
        </div>
      </SectionCard>
    </PageShell>
  );
}
