'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useCallback, useEffect, useState } from 'react';
import { Money } from '@/components/unslop/primitives';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ArrowLeft,
  Check,
  X,
  ClipboardCheck,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  RotateCcw,
  Package,
  Wallet,
} from 'lucide-react';

const money = (v: any) => <Money value={v} />;
const num = (v: any) => Number(v || 0);

interface AuditItem {
  product: string;
  productName?: string;
  name?: string;
  barcode?: string;
  quantity: number;
  price: number;
  retailPrice?: number;
  unitPrice?: number;
  costPrice?: number;
  stock?: number;
  rawStock?: number;
  occupied?: number;
  diffRetail?: number;
  diffRetailPct?: number;
  amount?: number;
}

export default function SaleAuditDetailPage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();

  const [detail, setDetail] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [editItems, setEditItems] = useState<AuditItem[]>([]);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'approved' | 'rejected' | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await http.get(`sale/auditDetail/${id}`);
      const body = res.data;
      if (body.success) {
        setDetail(body.result);
        setEditItems(
          (body.result?.auditItems || []).map((it: AuditItem) => ({
            ...it,
            price: num(it.price),
            quantity: num(it.quantity),
          }))
        );
      } else {
        toast.error(body.message || '加载审核详情失败');
      }
    } catch (e: any) {
      toast.error(e?.message || '加载审核详情失败');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const editRow = (idx: number, key: 'price' | 'quantity', value: number) => {
    setEditItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [key]: value } : it)));
  };

  const resetPrice = (idx: number) => {
    setEditItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, price: num(it.retailPrice) } : it))
    );
  };

  const newTotal = editItems.reduce((s, it) => s + num(it.quantity) * num(it.price), 0);
  const originalTotal = num(detail?.totalAmount);
  const hasChanges = Math.abs(newTotal - originalTotal) > 0.005;
  const hasInvalid = editItems.some((it) => num(it.quantity) <= 0 || num(it.quantity) > num(it.stock));
  const approved = detail?.priceAuditStatus === 'approved';

  const submit = async () => {
    if (!detail || !confirmAction) return;
    setSubmitting(true);
    try {
      const payload: any = { status: confirmAction, note };
      if (confirmAction === 'approved') {
        payload.items = editItems.map((it) => ({
          product: it.product,
          quantity: num(it.quantity),
          price: num(it.price),
          barcode: it.barcode,
          costPrice: it.costPrice,
        }));
      }
      await http.patch(`sale/priceAudit/${detail._id}`, payload);
      toast.success(confirmAction === 'approved' ? '审核通过，销售单现在可以打印' : '已驳回');
      setConfirmAction(null);
      router.push('/finance/sale-audit');
    } catch (e: any) {
      toast.error(e?.message || '审核失败');
    } finally {
      setSubmitting(false);
    }
  };

  const DiffBadge = ({ diff, pct }: { diff: number; pct: number }) => {
    if (Math.abs(diff) < 0.005) {
      return <Badge variant="secondary" className="gap-1"><Minus className="h-3 w-3" /> 一致</Badge>;
    }
    const lower = diff < 0;
    return (
      <Badge className={`gap-1 ${lower ? 'bg-warn-bg text-warn' : 'bg-brand-bg text-brand-strong'}`}>
        {lower ? <TrendingDown className="h-3 w-3" /> : <TrendingUp className="h-3 w-3" />}
        {lower ? '低于定价' : '高于定价'} <Money value={Math.abs(diff)} /> ({Math.abs(pct).toFixed(1)}%)
      </Badge>
    );
  };

  if (loading) {
    return <div className="py-24 text-center text-ink-3">加载审核详情…</div>;
  }

  if (!detail) {
    return (
      <PageShell title="销售单审核">
        <div className="py-24 text-center text-ink-3">未找到该销售单</div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={`审核销售单 #${detail.number}`}
      subtitle="逐条核对商品价格与数量，通过后销售单方可打印"
      actions={
        <Button variant="outline" asChild>
          <Link href="/finance/sale-audit">
            <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回审核列表
          </Link>
        </Button>
      }
    >

      {/* 概要：横向四卡 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center gap-2 text-cn-sm text-ink-3">
              <ClipboardCheck className="h-4 w-4" /> 客户
            </div>
            <div className="mt-2 text-cn-base font-medium">{detail.client?.name || '-'}</div>
            <div className="text-cn-xs text-ink-3">
              {detail.date ? new Date(detail.date).toLocaleDateString() : ''}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center gap-2 text-cn-sm text-ink-3">
              <Wallet className="h-4 w-4" /> 原单据金额
            </div>
            <div className="mt-2 text-cn-base font-medium"><Money value={originalTotal} /></div>
            <div className="text-cn-xs text-ink-3">{editItems.length} 条明细</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center gap-2 text-cn-sm text-ink-3">
              <Package className="h-4 w-4" /> 审核后金额
            </div>
            <div className="mt-2 text-cn-base font-medium text-ok"><Money value={newTotal} /></div>
            <div className="text-cn-xs text-ink-3">
              {hasChanges
                ? `较原单${newTotal > originalTotal ? '增加' : '减少'} ${Math.abs(newTotal - originalTotal).toFixed(2)} 元`
                : '未调整'}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-cn-sm text-ink-3">审核状态</div>
            <div className="mt-2">
              {approved ? (
                <Badge className="bg-ok-bg text-ok">已通过 · 可打印</Badge>
              ) : detail.priceAuditStatus === 'rejected' ? (
                <Badge variant="destructive">已驳回</Badge>
              ) : (
                <Badge className="bg-warn-bg text-warn">待审核</Badge>
              )}
            </div>
            {detail.priceAuditAt && (
              <div className="text-cn-xs text-ink-3 mt-1">
                {new Date(detail.priceAuditAt).toLocaleString()}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 明细大表 */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">逐条审核明细</CardTitle>
          <p className="text-cn-xs text-ink-3">
            可修改「数量」与「单据单价」；零售定价/批发价/成本价为商品当前定价，仅供比对。
            <span className="text-brand-strong">可用库存 = 账面库存 + 本单预占（开单已占但未出库，审核阶段放行）</span>
          </p>
        </CardHeader>
        <CardContent>
          <div className="rounded-control border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[220px]">商品</TableHead>
                  <TableHead className="w-28 text-right">可用库存</TableHead>
                  <TableHead className="w-36">数量（可改）</TableHead>
                  <TableHead className="w-32 text-right">零售定价</TableHead>
                  <TableHead className="w-32 text-right">批发价</TableHead>
                  <TableHead className="w-32 text-right">成本价</TableHead>
                  <TableHead className="w-48">单据单价（可改）</TableHead>
                  <TableHead className="min-w-[200px]">与零售定价差异</TableHead>
                  <TableHead className="w-32 text-right">小计</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {editItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="h-24 text-center text-ink-3">
                      暂无明细
                    </TableCell>
                  </TableRow>
                ) : (
                  editItems.map((it, idx) => {
                    const diff = num(it.price) - num(it.retailPrice);
                    const pct = num(it.retailPrice) ? (diff / num(it.retailPrice)) * 100 : 0;
                    const belowCost = num(it.price) < num(it.costPrice) && num(it.costPrice) > 0;
                    const insufficient = num(it.quantity) > num(it.stock);
                    return (
                      <TableRow key={idx} className={belowCost || insufficient ? 'bg-bad-bg' : ''}>
                        <TableCell>
                          <div className="font-medium">{it.productName || it.name || '-'}</div>
                          {it.barcode && (
                            <div className="text-cn-xs text-ink-3 font-mono">{it.barcode}</div>
                          )}
                          {belowCost && (
                            <div className="text-cn-xs text-bad flex items-center gap-1 mt-1">
                              <AlertTriangle className="h-3 w-3" /> 低于成本价
                            </div>
                          )}
                        </TableCell>
                        <TableCell className={`text-right ${insufficient ? 'text-bad font-medium' : ''}`}>
                          <div>{num(it.stock)}</div>
                          <div className="text-[10px] text-ink-3 whitespace-nowrap">
                            账面 {num(it.rawStock)} + 本单占 {num(it.occupied)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min={1}
                            className="h-9"
                            value={it.quantity}
                            onChange={(e) => editRow(idx, 'quantity', Number(e.target.value))}
                          />
                          {insufficient && (
                            <div className="text-cn-xs text-bad mt-1">超过可用库存</div>
                          )}
                        </TableCell>
                        <TableCell className="text-right text-ink-3"><Money value={it.retailPrice} /></TableCell>
                        <TableCell className="text-right text-ink-3"><Money value={it.unitPrice} /></TableCell>
                        <TableCell className="text-right text-ink-3"><Money value={it.costPrice} /></TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="number"
                              step="0.01"
                              className="h-9"
                              value={it.price}
                              onChange={(e) => editRow(idx, 'price', Number(e.target.value))}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-9 w-9 shrink-0"
                              title="重置为零售定价"
                              onClick={() => resetPrice(idx)}
                            >
                              <RotateCcw className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell>
                          <DiffBadge diff={diff} pct={pct} />
                          <div className="text-cn-xs text-ink-3 mt-1">
                            单据 <Money value={it.price} /> / 定价 <Money value={it.retailPrice} />
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          <Money value={num(it.quantity) * num(it.price)} />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex justify-end items-center gap-4 mt-4 pt-4 border-t">
            <span className="text-cn-sm text-ink-3">
              {hasChanges && (
                <>较原单据 {newTotal > originalTotal ? '增加' : '减少'} <span className="font-medium"><Money value={Math.abs(newTotal - originalTotal)} /></span></>
              )}
            </span>
            <span className="text-cn-lg font-medium">审核后合计：<Money value={newTotal} /></span>
          </div>
        </CardContent>
      </Card>

      {/* 审核操作区 */}
      {!approved && (
        <Card>
          <CardContent className="space-y-4 pt-5">
            <div className="flex gap-6">
              <div className="flex-1 space-y-2">
                <label className="text-cn-sm font-medium">审核备注</label>
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="填写审核意见，例如：按促销价核定 / 数量按实际出库调整 / 价格高于定价需说明"
                  rows={3}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" asChild>
                <Link href="/finance/sale-audit">取消</Link>
              </Button>
              <Button variant="destructive" onClick={() => setConfirmAction('rejected')} disabled={submitting}>
                <X className="mr-1 h-4 w-4" /> 驳回
              </Button>
              <Button
                className="bg-ok hover:brightness-95"
                onClick={() => setConfirmAction('approved')}
                disabled={submitting || hasInvalid}
                title={hasInvalid ? '存在数量无效或超过库存的明细' : ''}
              >
                <Check className="mr-1 h-4 w-4" /> 通过并保存调整
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {approved && (
        <div className="rounded-control bg-ok-bg p-4 text-cn-sm text-ok flex items-center gap-2">
          <Check className="h-4 w-4" /> 该单已审核通过，销售单页面现在可以打印。
        </div>
      )}

      {/* 二次确认 */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setConfirmAction(null)}>
          <div className="bg-background rounded-card p-6 w-full max-w-md " onClick={(e) => e.stopPropagation()}>
            <h3 className="text-cn-base font-medium mb-2">
              {confirmAction === 'approved' ? '确认通过审核？' : '确认驳回？'}
            </h3>
            <p className="text-cn-sm text-ink-3">
              {confirmAction === 'approved'
                ? `通过后销售单 #${detail.number} 的金额将更新为 ${newTotal.toFixed(2)}，并可在销售单页面打印。`
                : `驳回后销售单 #${detail.number} 将无法打印，需重新审核。`}
            </p>
            <div className="flex justify-end gap-2 mt-6">
              <Button variant="outline" onClick={() => setConfirmAction(null)}>取消</Button>
              <Button onClick={submit} disabled={submitting}>
                {submitting ? '提交中…' : '确认'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}
