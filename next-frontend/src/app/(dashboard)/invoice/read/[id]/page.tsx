'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Drawer, FormGroup, KeyValue } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowLeft, Receipt } from 'lucide-react';

const PAY_STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  paid: { text: '已收清', tone: 'ok' },
  partially: { text: '部分收款', tone: 'warn' },
  unpaid: { text: '未收款', tone: 'neutral' },
};

export default function InvoiceReadPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [invoice, setInvoice] = useState<any>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMode, setPayMode] = useState('银行转账');
  const [paying, setPaying] = useState(false);

  const load = () => {
    http
      .get(`invoice/read/${id}`)
      .then((r) => {
        const inv = r.data?.result;
        setInvoice(inv);
        const due = Math.max(0, (inv?.total || 0) - (inv?.credit || 0));
        setPayAmount(Number(due.toFixed(2)));
      })
      .catch(() => {});
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 与后端 payment/create 口径一致：应收 = 总额 − 折扣 − 已收
  const outstanding = useMemo(
    () =>
      Math.max(
        0,
        Number(invoice?.total || 0) - Number(invoice?.discount || 0) - Number(invoice?.credit || 0)
      ),
    [invoice]
  );

  const submitPay = async () => {
    if (!invoice) return;
    if (!payAmount || payAmount <= 0) return toast.warning('收款金额必须大于 0');
    if (payAmount > outstanding + 0.005) return toast.warning(`本张发票最多可收 ¥${outstanding.toFixed(2)}`);
    setPaying(true);
    try {
      await http.post('payment/create', {
        invoice: invoice._id,
        client: invoice.client?._id || invoice.client,
        amount: Number(payAmount),
        paymentMode: payMode,
        date: new Date().toISOString(),
      });
      toast.success('收款成功');
      setPayOpen(false);
      load();
    } catch (e: any) {
      toast.error(e?.message || '收款失败');
    } finally {
      setPaying(false);
    }
  };

  if (!invoice) return <div className="py-16 text-center text-cn-sm text-ink-3">加载中…</div>;

  const status = PAY_STATUS[invoice.paymentStatus] || PAY_STATUS.unpaid;
  const items = invoice.items || [];

  return (
    <PageShell
      title={`发票 #${invoice.number || ''}`}
      subtitle={`${invoice.client?.name || '客户'} · ${invoice.date ? dayjs(invoice.date).format('YYYY-MM-DD') : '—'}`}
      actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => router.push('/invoice')}>
            <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回
          </Button>
          {outstanding > 0 && (
            <Button onClick={() => setPayOpen(true)}>
              <Receipt className="mr-1 h-4 w-4" strokeWidth={1.5} /> 登记收款
            </Button>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="开票金额"
          tone="accent"
          value={`¥ ${Number(invoice.total || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        />
        <MetricCard label="已收" value={`¥ ${Number(invoice.credit || 0).toFixed(2)}`} />
        <MetricCard
          label="未收"
          value={`¥ ${outstanding.toFixed(2)}`}
          delta={status.tone === 'ok' ? { text: '已收清', tone: 'ok' } : { text: status.text, tone: 'warn' }}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <SectionCard title="开票明细" hint={`${items.length} 行`} padding={false}>
            {items.length === 0 ? (
              <EmptyState title="没有明细" description="该发票未录入明细行" />
            ) : (
              <table className="w-full text-cn-sm">
                <thead>
                  <tr className="bg-raised text-cn-xs text-ink-2">
                    <th className="px-4 py-2.5 text-left font-medium">项目</th>
                    <th className="w-20 px-3 py-2.5 text-right font-medium">数量</th>
                    <th className="w-28 px-3 py-2.5 text-right font-medium">单价</th>
                    <th className="w-28 px-3 py-2.5 text-right font-medium">小计</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it: any, i: number) => (
                    <tr key={i} className="border-t border-line-subtle">
                      <td className="px-4 py-2.5 text-ink">{it.itemName || it.name || '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="text-ink-2">{Number(it.quantity || 0)}</Num>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="text-ink-2">{Number(it.price || 0).toFixed(2)}</Num>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="text-ink">
                          {(Number(it.quantity || 0) * Number(it.price || 0)).toFixed(2)}
                        </Num>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line-strong bg-raised">
                    <td colSpan={3} className="px-4 py-2.5 text-right text-cn-sm text-ink-2">
                      合计（含税扣折）
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Money value={invoice.total} className="text-cn-lg font-semibold text-ink" />
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-4">
          <SectionCard title="发票信息">
            <div className="divide-y divide-line-subtle">
              <KeyValue label="客户">{invoice.client?.name || '—'}</KeyValue>
              <KeyValue label="开票日期">
                <span className="num">{invoice.date ? dayjs(invoice.date).format('YYYY-MM-DD') : '—'}</span>
              </KeyValue>
              <KeyValue label="到期日期">
                <span className="num">{invoice.expiredDate ? dayjs(invoice.expiredDate).format('YYYY-MM-DD') : '—'}</span>
              </KeyValue>
              <KeyValue label="税率">{Number(invoice.taxRate || 0)}%</KeyValue>
              <KeyValue label="折扣">{Number(invoice.discount || 0)}%</KeyValue>
              <KeyValue label="收款状态">
                <StatusTag tone={status.tone}>{status.text}</StatusTag>
              </KeyValue>
            </div>
          </SectionCard>
        </div>
      </div>

      <Drawer
        open={payOpen}
        onOpenChange={setPayOpen}
        title="登记收款"
        description={`发票 #${invoice.number || ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPayOpen(false)}>
              取消
            </Button>
            <Button onClick={submitPay} disabled={paying}>
              {paying ? '收款中…' : '确认收款'}
            </Button>
          </div>
        }
      >
        <div className="divide-y divide-line-subtle">
          <KeyValue label="客户">{invoice.client?.name || '—'}</KeyValue>
          <KeyValue label="开票金额">
            <Money value={invoice.total} />
          </KeyValue>
          <KeyValue label="已收">
            <Money value={invoice.credit} />
          </KeyValue>
          <KeyValue label="未收">
            <span className="font-semibold text-bad">
              <Money value={outstanding} />
            </span>
          </KeyValue>
        </div>
        <div className="mt-5">
          <FormGroup title="本次收款">
            <Input
              type="number"
              step="0.01"
              value={payAmount}
              onChange={(e) => setPayAmount(Number(e.target.value))}
              className="num h-11 text-cn-lg font-semibold"
            />
            <p className="text-cn-xs text-ink-3">不得超过未收金额 ¥{outstanding.toFixed(2)}</p>
            <select
              value={payMode}
              onChange={(e) => setPayMode(e.target.value)}
              className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
            >
              {['银行转账', '现金', '微信', '支付宝', '承兑汇票'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </FormGroup>
          <p className="text-cn-xs text-ink-3">
            收款记录会写入
            <Link href="/payment" className="mx-1 text-brand-strong hover:underline">
              收款台账
            </Link>
            并自动更新发票状态。
          </p>
        </div>
      </Drawer>
    </PageShell>
  );
}
