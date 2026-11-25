'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, StatusAxis, Drawer, FormGroup, KeyValue } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, Printer, Lock, Receipt } from 'lucide-react';

const PAY_STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  paid: { text: '已收款', tone: 'ok' },
  partially: { text: '部分收款', tone: 'warn' },
  unpaid: { text: '未收款', tone: 'neutral' },
};

const AUDIT_STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' }> = {
  approved: { text: '已审核', tone: 'ok' },
  pending: { text: '待审核', tone: 'warn' },
  rejected: { text: '已驳回', tone: 'bad' },
};

export default function SaleDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [record, setRecord] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMode, setPayMode] = useState('现金');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);

  const load = () => {
    if (!id) return;
    setLoading(true);
    http
      .get(`sale/read/${id}`)
      .then((res) => {
        if (res.data?.success) setRecord(res.data.result);
        else toast.error(res.data?.message || '加载失败');
      })
      .catch((e: any) => toast.error(e?.message || '加载失败'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const items = record?.items || [];
  const auditStatus = record?.priceAuditStatus || 'pending';
  const canPrint = auditStatus === 'approved';

  const outstanding = useMemo(
    () => Math.max(0, Number(record?.totalAmount || 0) - Number(record?.paidAmount || 0) - Number(record?.returnDeducted || 0)),
    [record]
  );

  const stepIndex = useMemo(() => {
    if (!record) return 0;
    if (outstanding <= 0 && Number(record.paidAmount || 0) > 0) return 3;
    if (record.deliveryStatus === 'delivered') return 2;
    if (auditStatus === 'approved') return 1;
    return 0;
  }, [record, outstanding, auditStatus]);

  const openPay = () => {
    if (outstanding <= 0) return toast.warning('该单已收清');
    if ((record?.receivableStatus || 'confirmed') !== 'confirmed')
      return toast.warning('该单应收尚未经财务确认，请先确认后再收款');
    setPayAmount(Number(outstanding.toFixed(2)));
    setPayMode('现金');
    setPayNote('');
    setPayOpen(true);
  };

  const submitPay = async () => {
    if (!payAmount || payAmount <= 0) return toast.warning('收款金额必须大于 0');
    if (payAmount > outstanding + 0.005) return toast.warning(`本单最多可收款 ¥${outstanding.toFixed(2)}`);
    setPaying(true);
    try {
      await http.post('payment/create', {
        sale: record._id,
        client: record.client?._id,
        amount: Number(payAmount),
        paymentMode: payMode,
        description: payNote || undefined,
      });
      toast.success('收款登记成功');
      setPayOpen(false);
      load();
    } catch (e: any) {
      toast.error(e?.message || '收款失败');
    } finally {
      setPaying(false);
    }
  };

  if (loading) return <div className="py-16 text-center text-cn-sm text-ink-3">加载中…</div>;
  if (!record) return <div className="py-16 text-center text-cn-sm text-ink-3">未找到该销售单</div>;

  return (
    <PageShell
      title={`销售单 #${record.number}`}
      subtitle={`${record.client?.name || '客户'} · ${record.date ? dayjs(record.date).format('YYYY-MM-DD') : '—'}`}
      actions={
        <div className="flex gap-2 no-print">
          <Button variant="outline" asChild>
            <Link href="/sale">
              <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回列表
            </Link>
          </Button>
          <Button variant="outline" onClick={openPay}>
            <Receipt className="mr-1 h-4 w-4" strokeWidth={1.5} /> 登记收款
          </Button>
          <Button onClick={() => window.print()}>
            <Printer className="mr-1 h-4 w-4" strokeWidth={1.5} /> 打印
          </Button>
        </div>
      }
    >
      {/* 状态轴 */}
      <SectionCard title="单据进度" hint="下单 → 财务审核 → 出库 → 收款" extra={<StatusTag tone={AUDIT_STATUS[auditStatus]?.tone || 'warn'}>{AUDIT_STATUS[auditStatus]?.text || '待审核'}</StatusTag>}>
        <div className="py-1">
          <StatusAxis steps={['下单', '财务审核', '出库', '收款']} current={stepIndex} />
        </div>
      </SectionCard>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="单据金额"
          tone="accent"
          value={`¥ ${Number(record.totalAmount || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          hint={`毛利 ¥${Number(record.grossProfit || 0).toFixed(2)}`}
        />
        <MetricCard label="已收款" value={`¥ ${Number(record.paidAmount || 0).toFixed(2)}`} delta={PAY_STATUS[record.paymentStatus || 'unpaid'] ? { text: PAY_STATUS[record.paymentStatus || 'unpaid'].text, tone: PAY_STATUS[record.paymentStatus || 'unpaid'].tone } : undefined} />
        <MetricCard label="未收金额" value={`¥ ${outstanding.toFixed(2)}`} delta={outstanding > 0 ? { text: '待催收', tone: 'bad' } : { text: '已结清', tone: 'ok' }} />
      </div>

      {!canPrint && (
        <div className="mt-4 rounded-card border border-warn/30 bg-warn-bg px-5 py-3">
          <p className="flex items-center gap-2 text-cn-sm text-warn">
            <Lock className="h-3.5 w-3.5" strokeWidth={1.5} />
            该单尚未通过财务审核（当前：{AUDIT_STATUS[auditStatus]?.text || '待审核'}），暂不可打印正式单据。
            <Link href="/finance/sale-audit" className="underline">
              前往财务审核
            </Link>
          </p>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 明细 */}
        <div className="lg:col-span-8">
          <SectionCard title="商品明细" hint={`${items.length} 行`} padding={false}>
            {items.length === 0 ? (
              <EmptyState title="没有明细行" description="该单可能尚未录入商品" />
            ) : (
              <table className="w-full text-cn-sm">
                <thead>
                  <tr className="bg-raised text-cn-xs text-ink-2">
                    <th className="px-4 py-2.5 text-left font-medium">商品</th>
                    <th className="w-20 px-3 py-2.5 text-right font-medium">数量</th>
                    <th className="w-28 px-3 py-2.5 text-right font-medium">单价</th>
                    <th className="w-28 px-3 py-2.5 text-right font-medium">小计</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it: any, i: number) => (
                    <tr key={i} className="border-t border-line-subtle">
                      <td className="px-4 py-2.5 text-ink">
                        {it.product?.name || it.name || it.product || '—'}
                        {it.barcode && <p className="num text-cn-xs text-ink-3">{it.barcode}</p>}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="text-ink-2">{Number(it.quantity || 0)}</Num>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="text-ink-2">{Number(it.price || 0).toFixed(2)}</Num>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="text-ink">{Number(it.amount || 0).toFixed(2)}</Num>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line-strong bg-raised">
                    <td colSpan={3} className="px-4 py-2.5 text-right text-cn-sm text-ink-2">
                      合计
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Money value={record.totalAmount} className="text-cn-lg font-semibold text-ink" />
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </SectionCard>

          {(record.payments || []).length > 0 && (
            <div className="mt-4">
              <SectionCard title="收款记录" padding={false}>
                <ul className="divide-y divide-line-subtle">
                  {(record.payments || []).map((p: any, i: number) => {
                    const pid = typeof p === 'string' ? p : p?._id;
                    return (
                      <li key={pid || i} className="flex items-center justify-between gap-3 px-5 py-2.5">
                        <span className="num text-cn-xs text-ink-2">收款单 {pid ? `#${String(pid).slice(-6)}` : '—'}</span>
                        <ActionLink onClick={() => setPayOpen(false)}>
                          查看收款台账
                        </ActionLink>
                      </li>
                    );
                  })}
                </ul>
              </SectionCard>
            </div>
          )}
        </div>

        {/* 交易信息 */}
        <div className="lg:col-span-4">
          <SectionCard title="单据信息">
            <div className="divide-y divide-line-subtle">
              <KeyValue label="客户">{record.client?.name || '—'}</KeyValue>
              <KeyValue label="联系电话">{record.client?.phone || '—'}</KeyValue>
              <KeyValue label="下单时间">
                <span className="num">{record.date ? dayjs(record.date).format('YYYY-MM-DD HH:mm') : '—'}</span>
              </KeyValue>
              <KeyValue label="财务审核">
                <StatusTag tone={AUDIT_STATUS[auditStatus]?.tone || 'warn'}>{AUDIT_STATUS[auditStatus]?.text || '待审核'}</StatusTag>
              </KeyValue>
              <KeyValue label="应收确认">
                <StatusTag tone={record.receivableStatus === 'confirmed' ? 'ok' : 'warn'}>
                  {record.receivableStatus === 'confirmed' ? '已确认' : '待确认'}
                </StatusTag>
              </KeyValue>
              <KeyValue label="出库">
                <StatusTag tone={record.deliveryStatus === 'delivered' ? 'ok' : 'warn'}>
                  {record.deliveryStatus === 'delivered' ? '已出库' : '待出库'}
                </StatusTag>
              </KeyValue>
              <KeyValue label="退货冲减">
                <span className={Number(record.returnDeducted || 0) > 0 ? 'text-warn' : 'text-ink-3'}>
                  <Money value={record.returnDeducted || 0} />
                </span>
              </KeyValue>
              <KeyValue label="状态">
                <StatusTag tone={record.status === 'cancelled' ? 'bad' : 'ok'}>
                  {record.status === 'cancelled' ? '已取消' : '已确认'}
                </StatusTag>
              </KeyValue>
            </div>
            {record.note && <p className="mt-3 rounded-control bg-raised px-3 py-2 text-cn-sm text-ink-2">{record.note}</p>}
          </SectionCard>
        </div>
      </div>

      <Drawer
        open={payOpen}
        onOpenChange={setPayOpen}
        title="登记收款"
        description={`销售单 #${record.number}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPayOpen(false)}>
              取消
            </Button>
            <Button onClick={submitPay} disabled={paying}>
              {paying ? '提交中…' : '确认收款'}
            </Button>
          </div>
        }
      >
        <div className="divide-y divide-line-subtle">
          <KeyValue label="客户">{record.client?.name || '—'}</KeyValue>
          <KeyValue label="单据金额">
            <Money value={record.totalAmount} />
          </KeyValue>
          <KeyValue label="已收款">
            <Money value={record.paidAmount} />
          </KeyValue>
          <KeyValue label="未收金额">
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
              {['现金', '微信', '支付宝', '银行转账', '刷卡', '赊账'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <Textarea
              value={payNote}
              onChange={(e) => setPayNote(e.target.value)}
              placeholder="收款说明 / 凭证号（可选）"
              className="min-h-20 text-cn-sm"
            />
          </FormGroup>
        </div>
      </Drawer>
    </PageShell>
  );
}
