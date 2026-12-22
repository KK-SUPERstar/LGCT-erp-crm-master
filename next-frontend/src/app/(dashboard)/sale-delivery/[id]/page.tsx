'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, KeyValue } from '@/components/kit';
import { StatusTag, Money, Num, EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ArrowLeft, Truck } from 'lucide-react';

const num = (v: any) => Number(v || 0);

export default function SaleDeliveryDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();

  const [detail, setDetail] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await http.get(`sale/deliveryDetail/${id}`);
      if (res.data?.success) setDetail(res.data.result);
      else toast.error(res.data?.message || '加载失败');
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const confirmDelivery = async () => {
    if (!detail) return;
    setConfirming(true);
    try {
      await http.patch(`sale/delivery/${detail._id}`);
      toast.success('已确认出库');
      setShowConfirm(false);
      router.push('/sale-delivery');
    } catch (e: any) {
      toast.error(e?.message || '出库失败');
    } finally {
      setConfirming(false);
    }
  };

  if (loading) return <div className="py-16 text-center text-cn-sm text-ink-3">加载出库单…</div>;
  if (!detail) return <div className="py-16 text-center text-cn-sm text-ink-3">未找到该销售单</div>;

  const items = detail.detailItems || [];
  const auditApproved = (detail.priceAuditStatus || 'pending') === 'approved';
  const delivered = detail.deliveryStatus === 'confirmed';
  const hasShortage = items.some((it: any) => !it.enough);
  const totalQty = items.reduce((s: number, it: any) => s + num(it.quantity), 0);

  return (
    <PageShell
      title={`出库审查 #${detail.number}`}
      subtitle="核对商品明细、库存与财务审核后确认出库"
      actions={
        <Button variant="outline" onClick={() => router.push('/sale-delivery')}>
          <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回出库列表
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="客户" value={detail.client?.name || '—'} hint={detail.date ? dayjs(detail.date).format('YYYY-MM-DD') : ''} />
        <MetricCard label="单据金额" tone="accent" value={`¥ ${num(detail.totalAmount).toFixed(2)}`} hint={`${items.length} 条明细 · 共 ${totalQty} 件`} />
        <MetricCard
          label="财务审核"
          value={auditApproved ? '已通过' : '未通过'}
          delta={auditApproved ? { text: '可出库', tone: 'ok' } : { text: '需先审核', tone: 'bad' }}
          hint={detail.priceAuditAt ? dayjs(detail.priceAuditAt).format('MM-DD HH:mm') : ''}
        />
        <MetricCard
          label="出库状态"
          value={delivered ? '已出库' : '待出库'}
          delta={delivered ? { text: '完成', tone: 'ok' } : { text: '待处理', tone: 'warn' }}
          hint={detail.deliveryAt ? dayjs(detail.deliveryAt).format('MM-DD HH:mm') : ''}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-9">
          <SectionCard
            title="商品明细核对"
            hint="可用库存 = 账面库存 + 本单预占（开单已占、尚未出库）"
            padding={false}
          >
            {items.length === 0 ? (
              <EmptyState title="暂无明细" />
            ) : (
              <table className="w-full text-cn-sm">
                <thead>
                  <tr className="bg-raised text-cn-xs text-ink-2">
                    <th className="px-4 py-2.5 text-left font-medium">商品</th>
                    <th className="w-20 px-3 py-2.5 text-left font-medium">单位</th>
                    <th className="w-24 px-3 py-2.5 text-right font-medium">出库数量</th>
                    <th className="w-36 px-3 py-2.5 text-right font-medium">可用库存</th>
                    <th className="w-24 px-3 py-2.5 text-right font-medium">单价</th>
                    <th className="w-28 px-3 py-2.5 text-right font-medium">小计</th>
                    <th className="w-24 px-3 py-2.5 text-right font-medium">核对</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it: any, idx: number) => (
                    <tr key={idx} className={!it.enough ? 'border-t border-line-subtle bg-bad-bg/40' : 'border-t border-line-subtle'}>
                      <td className="px-4 py-2.5">
                        <p className="text-ink">{it.productName || it.name || '—'}</p>
                        {it.barcode && <p className="num text-cn-xs text-ink-3">{it.barcode}</p>}
                      </td>
                      <td className="px-3 py-2.5 text-cn-xs text-ink-3">{it.unit || '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className="font-semibold text-ink">{num(it.quantity)}</Num>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Num className={it.enough ? 'text-ink-2' : 'font-semibold text-bad'}>{num(it.currentStock)}</Num>
                        <p className="num text-cn-xs text-ink-3">
                          账面 {num(it.rawStock)} + 占 {num(it.occupied)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Money value={it.price} className="text-ink-2" />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Money value={num(it.quantity) * num(it.price)} className="text-ink" />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {it.enough ? <StatusTag tone="ok">充足</StatusTag> : <StatusTag tone="bad">库存不足</StatusTag>}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line-strong bg-raised">
                    <td colSpan={5} className="px-4 py-2.5 text-right text-cn-sm text-ink-2">
                      合计
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Money value={detail.totalAmount} className="text-cn-lg font-semibold text-ink" />
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-3 space-y-4">
          <SectionCard title="单据信息">
            <div className="divide-y divide-line-subtle">
              <KeyValue label="客户">{detail.client?.name || '—'}</KeyValue>
              <KeyValue label="联系电话">{detail.client?.phone || '—'}</KeyValue>
              <KeyValue label="明细条数">{items.length}</KeyValue>
              <KeyValue label="合计数量">{totalQty}</KeyValue>
              {detail.note && <KeyValue label="备注">{detail.note}</KeyValue>}
            </div>
          </SectionCard>

          <SectionCard title="出库操作">
            <p className="text-cn-xs text-ink-3">
              {delivered
                ? '该单据已确认出库。'
                : !auditApproved
                  ? '财务尚未审核通过，无法确认出库。'
                  : hasShortage
                    ? '存在库存不足的明细，请先补货或调整数量。'
                    : '核对无误后可确认出库，确认后库存自动扣减。'}
            </p>
            <Button
              className="mt-3 w-full"
              size="lg"
              disabled={delivered || !auditApproved || hasShortage || confirming}
              onClick={() => setShowConfirm(true)}
            >
              <Truck className="mr-1 h-4 w-4" strokeWidth={1.5} />
              {delivered ? '已出库' : '确认出库'}
            </Button>
          </SectionCard>
        </div>
      </div>

      <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>确认出库？</AlertDialogTitle>
            <AlertDialogDescription>
              销售单 #{detail.number} 的 {items.length} 条明细、共 {totalQty} 件商品将标记为已出库，库存同步扣减，操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelivery} disabled={confirming}>
              {confirming ? '处理中…' : '确认出库'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
