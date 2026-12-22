'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, KeyValue } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Trash2, ArrowLeft } from 'lucide-react';

interface EligibleItem {
  product: string;
  name: string;
  barcode: string;
  purchasedQty: number;
  returnedQty: number;
  remaining: number;
  costPrice: number;
}

interface Row {
  key: number;
  product?: string;
  quantity: number;
  costPrice: number;
  remaining: number;
}

export default function PurchaseReturnCreatePage() {
  const router = useRouter();
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [supplier, setSupplier] = useState<string>('');
  const [purchase, setPurchase] = useState<string>('');
  const [date, setDate] = useState<string>(dayjs().format('YYYY-MM-DD'));
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [eligible, setEligible] = useState<EligibleItem[]>([]);
  const [loadingEligible, setLoadingEligible] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    http.get('supplier/listAll').then((r) => setSuppliers(r.data?.result || [])).catch(() => {});
    http.get('purchase/listAll').then((r) => setPurchases(r.data?.result || [])).catch(() => {});
  }, []);

  const supplierIdOf = (p: any) => (typeof p?.supplier === 'object' ? p.supplier?._id : p?.supplier);
  const availablePurchases = useMemo(
    () => purchases.filter((p) => p.status === 'received' && (!supplier || String(supplierIdOf(p)) === String(supplier))),
    [purchases, supplier]
  );
  const selectedPurchase = purchases.find((p) => p._id === purchase);
  const supplierName = suppliers.find((s) => s._id === supplier)?.name || selectedPurchase?.supplier?.name || '未选择';
  const returnable = eligible.filter((e) => e.remaining > 0);
  const total = useMemo(
    () => rows.reduce((s, r) => s + (r.product ? (Number(r.quantity) || 0) * (Number(r.costPrice) || 0) : 0), 0),
    [rows]
  );
  const totalQty = useMemo(
    () => rows.reduce((s, r) => s + (r.product ? Number(r.quantity) || 0 : 0), 0),
    [rows]
  );

  const resetRows = (items: EligibleItem[]) => {
    const first = items.find((e) => e.remaining > 0);
    setRows(first ? [{ key: Date.now(), product: first.product, quantity: 1, costPrice: first.costPrice, remaining: first.remaining }] : []);
  };

  const applyPurchase = async (purchaseId: string) => {
    setPurchase(purchaseId);
    setRows([]);
    setEligible([]);
    const target = purchases.find((p) => p._id === purchaseId);
    const supId = supplierIdOf(target);
    if (supId) setSupplier(String(supId));
    setLoadingEligible(true);
    try {
      const res = await http.get('purchasereturn/eligible', { params: { purchase: purchaseId } });
      const items: EligibleItem[] = res.data?.result?.items || [];
      setEligible(items);
      resetRows(items);
      if (!items.some((e) => e.remaining > 0)) toast.warning('该采购单的商品已全部退回');
    } catch (e: any) {
      toast.error(e?.message || '读取可退明细失败');
    } finally {
      setLoadingEligible(false);
    }
  };

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const onProductSelect = (key: number, productId: string) => {
    const item = eligible.find((x) => x.product === productId);
    setRow(key, {
      product: productId,
      costPrice: item?.costPrice || 0,
      remaining: item?.remaining || 0,
      quantity: 1,
    });
  };

  const addRow = () => {
    const used = new Set(rows.map((r) => r.product).filter(Boolean));
    const next = returnable.find((e) => !used.has(e.product)) || returnable[0];
    if (!next) return toast.warning('没有可退商品');
    setRows((prev) => [
      ...prev,
      { key: Date.now() + prev.length, product: next.product, quantity: 1, costPrice: next.costPrice, remaining: next.remaining },
    ]);
  };

  const submit = async () => {
    if (!purchase) return toast.warning('请选择关联的已入库采购单');
    if (!supplier) return toast.warning('未识别到供应商');
    const items = rows.filter((r) => r.product && Number(r.quantity) > 0);
    if (!items.length) return toast.warning('请至少添加一条明细');
    const dup = items.map((r) => r.product).filter((id, idx, arr) => arr.indexOf(id) !== idx);
    if (dup.length) {
      const name = eligible.find((e) => e.product === dup[0])?.name || '同一商品';
      return toast.warning(`「${name}」重复出现，请合并为一行`);
    }
    for (const r of items) {
      const left = eligible.find((e) => e.product === r.product)?.remaining ?? 0;
      if (Number(r.quantity) > left + 0.005) {
        const name = eligible.find((e) => e.product === r.product)?.name || '商品';
        return toast.warning(`「${name}」可退数量仅 ${left}，本次 ${r.quantity}`);
      }
    }
    setSaving(true);
    try {
      const res = await http.post('purchasereturn/create', {
        supplier,
        purchase,
        date: dayjs(date).toISOString(),
        items: items.map((r) => ({ product: r.product, quantity: Number(r.quantity) })),
        note,
      });
      toast.success(res.data?.message || '采购退货单创建成功');
      router.push('/purchase-return');
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell
      title="采购退货"
      subtitle="必须关联已入库采购单；进价由采购单反算，库存与应付同步冲减"
      actions={
        <Button variant="outline" onClick={() => router.push('/purchase-return')}>
          <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回退货单
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <SectionCard
            title="退货明细"
            hint={purchase ? '商品与数量受采购单已入库数量约束' : '请先在右侧选择关联采购单'}
            padding={false}
            extra={
              <Button type="button" variant="outline" size="sm" onClick={addRow} disabled={!purchase || returnable.length === 0}>
                <Plus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 添加明细
              </Button>
            }
          >
            {!purchase ? (
              <EmptyState title="尚未选择采购单" description="选择一张已收货的采购单后，这里会列出可退商品与可退数量" />
            ) : loadingEligible ? (
              <div className="px-4 py-10 text-center text-cn-sm text-ink-3">正在读取可退明细…</div>
            ) : rows.length === 0 ? (
              <EmptyState title="没有可退商品" description="该采购单的商品已全部退回，或明细缺少商品信息" />
            ) : (
              <table className="w-full text-cn-sm">
                <thead>
                  <tr className="bg-raised text-cn-xs text-ink-2">
                    <th className="min-w-[230px] px-4 py-2.5 text-left font-medium">商品</th>
                    <th className="w-32 px-3 py-2.5 text-left font-medium">可退</th>
                    <th className="w-28 px-3 py-2.5 text-left font-medium">退货数量</th>
                    <th className="w-24 px-3 py-2.5 text-right font-medium">进价</th>
                    <th className="w-28 px-3 py-2.5 text-right font-medium">小计</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-t border-line-subtle">
                      <td className="px-4 py-2">
                        <Select value={r.product} onValueChange={(v) => onProductSelect(r.key, v)}>
                          <SelectTrigger className="h-8 text-cn-xs">
                            <SelectValue placeholder="选择可退商品" />
                          </SelectTrigger>
                          <SelectContent>
                            {returnable.map((p) => (
                              <SelectItem key={p.product} value={p.product}>
                                {p.name}
                                {p.barcode ? ` / ${p.barcode}` : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {r.product && (
                          <p className="num mt-1 text-cn-xs text-ink-3">
                            已入库 {eligible.find((e) => e.product === r.product)?.purchasedQty ?? 0} · 已退{' '}
                            {eligible.find((e) => e.product === r.product)?.returnedQty ?? 0}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <Num className="text-cn-xs text-ink-2">{r.remaining}</Num>
                          {r.product && r.remaining > 0 && (
                            <button
                              type="button"
                              className="text-cn-xs text-brand-strong hover:underline"
                              onClick={() => setRow(r.key, { quantity: r.remaining })}
                            >
                              全退
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          max={r.remaining}
                          step="any"
                          value={r.quantity}
                          onChange={(e) => setRow(r.key, { quantity: Number(e.target.value) })}
                          className={`num h-8 text-cn-xs ${Number(r.quantity) > r.remaining + 0.005 ? 'border-bad' : ''}`}
                        />
                        {Number(r.quantity) > r.remaining + 0.005 && (
                          <p className="mt-1 text-cn-xs text-bad">超过可退数量 {r.remaining}</p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span className="num text-cn-xs text-ink-2">¥ {Number(r.costPrice || 0).toFixed(2)}</span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Money value={(Number(r.quantity) || 0) * (Number(r.costPrice) || 0)} className="text-warn" />
                      </td>
                      <td className="px-2 py-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SectionCard>

          <SectionCard title="退货原因" hint="会写入单据备注，便于供应商对账">
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="质量问题 / 规格不符 / 超量退回等"
              className="min-h-24 text-cn-sm"
            />
          </SectionCard>
        </div>

        <div>
          <SectionCard title="退货汇总" className="sticky top-6">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <p className="text-cn-xs text-ink-2">供应商</p>
                <Select
                  value={supplier}
                  onValueChange={(v) => {
                    setSupplier(v);
                    setPurchase('');
                    setRows([]);
                    setEligible([]);
                  }}
                >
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
                <p className="text-cn-xs text-ink-2">关联采购单 *</p>
                <Select value={purchase} onValueChange={applyPurchase}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder={supplier ? '选择已收货的采购单' : '请先选择供应商'} />
                  </SelectTrigger>
                  <SelectContent>
                    {availablePurchases.map((p) => (
                      <SelectItem key={p._id} value={p._id}>
                        {p.number ? `#${String(p.number).replace(/\.0+$/, '')}` : p._id}
                        {p.date ? ` · ${dayjs(p.date).format('MM-DD')}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <p className="text-cn-xs text-ink-2">退货日期</p>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
              </div>

              <div className="divide-y divide-line-subtle pt-1">
                <KeyValue label="供应商">{supplierName}</KeyValue>
                <KeyValue label="关联采购单">
                  {selectedPurchase ? `#${String(selectedPurchase.number).replace(/\.0+$/, '')}` : '未选择'}
                </KeyValue>
                <KeyValue label="明细行数">{rows.filter((r) => r.product).length}</KeyValue>
                <KeyValue label="退货数量">
                  <Num>{totalQty}</Num>
                </KeyValue>
                <KeyValue label="退货金额">
                  <Money value={total} className="text-cn-lg font-semibold text-warn" />
                </KeyValue>
              </div>

              <Button className="mt-1 w-full" size="lg" onClick={submit} disabled={saving || !purchase}>
                {saving ? '提交中…' : '确认创建'}
              </Button>
              <p className="text-cn-xs leading-relaxed text-ink-3">
                创建后按退货明细扣减库存并回滚加权成本；金额同步冲减该采购单应付。
              </p>
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
