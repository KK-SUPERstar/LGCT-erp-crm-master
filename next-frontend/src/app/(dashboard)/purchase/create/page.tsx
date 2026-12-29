'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, KeyValue } from '@/components/kit';
import { Money, Num, EmptyState } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Trash2, ArrowLeft, ScanLine, TriangleAlert } from 'lucide-react';

interface Row {
  key: number;
  product?: string;
  quantity: number;
  costPrice: number;
}

const DRAFT_KEY = 'lgct:purchase-create:draft';

const emptyRow = (): Row => ({ key: Date.now() + Math.floor(Math.random() * 1000), quantity: 1, costPrice: 0 });

export default function PurchaseCreatePage() {
  const router = useRouter();
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [supplier, setSupplier] = useState<string>('');
  const [note, setNote] = useState('');
  const [currency, setCurrency] = useState('CNY');
  const [warehouse, setWarehouse] = useState('default');
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [expectedDate, setExpectedDate] = useState('');
  const [leadDays, setLeadDays] = useState('0');
  const [asRequisition, setAsRequisition] = useState(false);
  const [rows, setRows] = useState<Row[]>([{ key: 1, quantity: 1, costPrice: 0 }]);
  const [saving, setSaving] = useState(false);
  const [scan, setScan] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [draftRestored, setDraftRestored] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const draftReady = useRef(false);

  useEffect(() => {
    http.get('supplier/listAll').then((r) => setSuppliers(r.data?.result || [])).catch(() => {});
    http.get('warehouse/list', { params: { page: 1, items: 100 } }).then((r) => setWarehouses(r.data?.result || [])).catch(() => {});
    http.get('product/listAll').then((r) => {
      setProducts(r.data?.result || []);
      setTimeout(() => scanRef.current?.focus(), 100);
    }).catch(() => {});
  }, []);

  // 恢复上次未提交的草稿
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw);
        if (Array.isArray(draft.rows) && draft.rows.length) {
          setRows(draft.rows);
          setSupplier(draft.supplier || '');
          setNote(draft.note || '');
          setWarehouse(draft.warehouse || 'default');
          setDraftRestored(true);
        }
      }
    } catch {
      /* 草稿损坏时忽略 */
    }
    draftReady.current = true;
  }, []);

  // 输入变化自动保存草稿，切页/刷新不丢
  useEffect(() => {
    if (!draftReady.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ supplier, note, rows, warehouse }));
      } catch {
        /* 隐私模式或空间不足时忽略 */
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [supplier, note, rows, warehouse]);

  // 用户修改内容后清掉上一轮校验提示，避免旧错误一直挂着
  useEffect(() => {
    setErrors([]);
  }, [supplier, note, rows]);

  const total = useMemo(() => rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.costPrice) || 0), 0), [rows]);
  const totalQty = useMemo(() => rows.reduce((s, r) => s + (Number(r.quantity) || 0), 0), [rows]);
  const supplierName = suppliers.find((s) => s._id === supplier)?.name || '未选择';

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const onProductSelect = (key: number, productId: string) => {
    const p = products.find((x) => x._id === productId);
    setRow(key, { product: productId, costPrice: Number(p?.costPrice ?? p?.unitPrice ?? 0) });
  };

  const addBarcodeRow = () => {
    const code = scan.trim();
    if (!code) return;
    const p = products.find((x) => String(x.barcode || '') === code || x.name === code);
    if (!p) {
      toast.error(`没有找到条码「${code}」对应的商品`);
      setScan('');
      scanRef.current?.focus();
      return;
    }
    setRows((prev) => {
      const existing = prev.find((r) => r.product === p._id);
      if (existing) {
        return prev.map((r) =>
          r.key === existing.key ? { ...r, quantity: Number(r.quantity || 0) + 1 } : r
        );
      }
      const blank = prev.find(
        (r) => !r.product && Number(r.quantity || 0) === 1 && Number(r.costPrice || 0) === 0
      );
      const next: Row = {
        key: Date.now() + Math.floor(Math.random() * 1000),
        product: p._id,
        quantity: 1,
        costPrice: Number(p.costPrice ?? p.unitPrice ?? 0),
      };
      if (blank) return prev.map((r) => (r.key === blank.key ? next : r));
      return [...prev, next];
    });
    toast.success(`已加入「${p.name}」`);
    setScan('');
    setTimeout(() => scanRef.current?.focus(), 0);
  };

  const validate = () => {
    const list: string[] = [];
    if (!supplier) list.push('请选择供应商');
    const active = rows.filter((r) => r.product || Number(r.quantity) !== 1 || Number(r.costPrice) > 0);
    if (active.length === 0) list.push('请至少添加一条明细');
    active.forEach((r, idx) => {
      if (!r.product) list.push(`第 ${idx + 1} 行还未选择商品`);
      if (Number(r.quantity) <= 0) list.push(`第 ${idx + 1} 行数量必须大于 0`);
      if (Number(r.costPrice) < 0) list.push(`第 ${idx + 1} 行进价不能为负数`);
    });
    const ids = active.map((r) => r.product).filter(Boolean) as string[];
    const dup = ids.find((id, i) => ids.indexOf(id) !== i);
    if (dup) {
      const name = products.find((p) => p._id === dup)?.name || '同一商品';
      list.push(`「${name}」重复出现，请合并为一行`);
    }
    setErrors(list);
    return list.length === 0;
  };

  const submit = async () => {
    if (!validate()) {
      toast.warning('请先处理汇总区的校验问题');
      return;
    }
    const items = rows
      .filter((r) => r.product && Number(r.quantity) > 0)
      .map((r) => ({ product: r.product, quantity: Number(r.quantity), costPrice: Number(r.costPrice) }));
    setSaving(true);
    try {
      await http.post('purchase/create', {
        supplier, items, note, date: new Date().toISOString(), currency, warehouse,
        expectedDate: expectedDate || undefined,
        leadDays: leadDays ? Number(leadDays) : undefined,
        asRequisition: asRequisition || undefined,
      });
      localStorage.removeItem(DRAFT_KEY);
      toast.success(asRequisition ? '采购申请已创建，待审核通过后下达采购订单' : '采购单已创建，待审核通过后收货入库');
      router.push('/purchase/orders');
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  // 键盘流：Ctrl/Cmd+Enter 提交，Esc 返回（草稿已自动保存）
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        submit();
      } else if (event.key === 'Escape') {
        router.push('/purchase/orders');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const clearDraft = () => {
    localStorage.removeItem(DRAFT_KEY);
    setSupplier('');
    setNote('');
    setRows([emptyRow()]);
    setDraftRestored(false);
    setTimeout(() => scanRef.current?.focus(), 0);
  };

  return (
    <PageShell
      title="新增采购单"
      subtitle="向供应商下单，收货后库存与成本自动更新"
      actions={
        <Button variant="outline" onClick={() => router.push('/purchase/orders')}>
          <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回采购单
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {draftRestored && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-info/30 bg-info-bg px-3 py-2 text-cn-xs text-info">
              <span>已恢复上次未提交的采购草稿，内容会继续自动保存。</span>
              <button type="button" onClick={clearDraft} className="font-medium underline underline-offset-2">
                放弃草稿，重新填写
              </button>
            </div>
          )}

          <SectionCard
            title="采购明细"
            hint="扫码或选择商品；进价默认取成本价，可逐行调整"
            padding={false}
            extra={
              <Button type="button" variant="outline" size="sm" onClick={() => setRows((p) => [...p, emptyRow()])}>
                <Plus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 添加明细
              </Button>
            }
          >
            <div className="flex items-center gap-2 border-b border-line-subtle bg-page px-4 py-2.5">
              <ScanLine className="h-4 w-4 shrink-0 text-brand" strokeWidth={1.5} />
              <Input
                ref={scanRef}
                value={scan}
                onChange={(e) => setScan(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addBarcodeRow();
                  }
                }}
                placeholder="扫码枪扫描条码后回车，自动加入一行；也可输入商品名"
                className="h-9 max-w-xl bg-surface"
              />
              <span className="hidden shrink-0 text-cn-xs text-ink-3 sm:inline">扫完自动回焦</span>
            </div>

            {rows.length === 0 ? (
              <EmptyState title="没有明细行" />
            ) : (
              <table className="w-full text-cn-sm">
                <thead>
                  <tr className="bg-raised text-cn-xs text-ink-2">
                    <th className="min-w-[220px] px-4 py-2.5 text-left font-medium">商品</th>
                    <th className="w-24 px-3 py-2.5 text-left font-medium">数量</th>
                    <th className="w-28 px-3 py-2.5 text-left font-medium">进价</th>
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
                            <SelectValue placeholder="选择商品" />
                          </SelectTrigger>
                          <SelectContent>
                            {products.map((p) => (
                              <SelectItem key={p._id} value={p._id}>
                                {p.name}
                                {p.barcode ? ` / ${p.barcode}` : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={1}
                          value={r.quantity}
                          onChange={(e) => setRow(r.key, { quantity: Number(e.target.value) })}
                          className="num h-8 text-cn-xs"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="0.01"
                          value={r.costPrice}
                          onChange={(e) => setRow(r.key, { costPrice: Number(e.target.value) })}
                          className="num h-8 text-cn-xs"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Money value={(Number(r.quantity) || 0) * (Number(r.costPrice) || 0)} className="text-ink" />
                      </td>
                      <td className="px-2 py-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== r.key) : prev))}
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

          <SectionCard title="备注" hint="交期、运输方式、约定条款">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="补充说明（可选）" className="min-h-24 text-cn-sm" />
          </SectionCard>

          <SectionCard title="提前期" hint="期望到货日 = 下单日 + 提前期天数；早于期望到货日的收货将被拒绝并记录审计（可留空）">
            <div className="flex flex-wrap items-center gap-3">
              <div className="grid gap-1.5">
                <Label>期望到货日（可选）</Label>
                <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} className="h-9 w-44 text-cn-sm" />
              </div>
              <div className="grid gap-1.5">
                <Label>提前期（天）</Label>
                <Input type="number" min={0} step={1} value={leadDays} onChange={(e) => setLeadDays(e.target.value)} className="h-9 w-24 text-cn-sm" />
              </div>
            </div>
          </SectionCard>

          <SectionCard title="单据类型" hint="采购申请：建单后走申请→审批→下达流程，审核通过后需下达为采购订单方可收货；普通采购单：审核通过后直接收货">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="as-requisition"
                checked={asRequisition}
                onChange={(e) => setAsRequisition(e.target.checked)}
                className="h-4 w-4 rounded border-line accent-ink"
              />
              <Label htmlFor="as-requisition" className="text-cn-sm text-ink-2">
                创建为采购申请（申请 → 审批 → 下达订单）
              </Label>
            </div>
          </SectionCard>

          <SectionCard title="币种与仓库" hint="外币采购单按建单汇率折算入账；收货目标仓缺省为默认仓（兼容旧库存口径）">
            <div className="flex flex-wrap items-center gap-3">
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger className="h-9 w-40">
                  <SelectValue placeholder="选择币种" />
                </SelectTrigger>
                <SelectContent>
                  {['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP', 'SGD', 'TWD'].map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-cn-xs text-ink-3">
                {currency === 'CNY' ? '本位币，汇率固定 1' : '按设置页汇率表折算为本位币'}
              </p>
              <Select value={warehouse} onValueChange={setWarehouse}>
                <SelectTrigger className="h-9 w-40">
                  <SelectValue placeholder="选择仓库" />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => (
                    <SelectItem key={w._id} value={w._id}>{w.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-cn-xs text-ink-3">收货目标仓（缺省默认仓）</p>
            </div>
          </SectionCard>
        </div>

        <div>
          <SectionCard title="采购汇总" className="sticky top-6">
            <div className="space-y-3">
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

              <div className="divide-y divide-line-subtle pt-1">
                <KeyValue label="供应商">{supplierName}</KeyValue>
                <KeyValue label="明细行数">{rows.filter((r) => r.product).length}</KeyValue>
                <KeyValue label="总数量">
                  <Num>{totalQty}</Num>
                </KeyValue>
                <KeyValue label="采购合计">
                  <Money value={total} className="text-cn-lg font-semibold text-ink" />
                </KeyValue>
              </div>

              {errors.length > 0 && (
                <div className="rounded-control border border-bad/30 bg-bad-bg/60 px-3 py-2.5">
                  <p className="flex items-center gap-1.5 text-cn-xs font-medium text-bad">
                    <TriangleAlert className="h-3.5 w-3.5" strokeWidth={1.5} />
                    请先处理 {errors.length} 项
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-cn-xs leading-relaxed text-bad">
                    {errors.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}

              <Button className="mt-1 w-full" size="lg" onClick={submit} disabled={saving}>
                {saving ? '提交中…' : '确认创建'}
              </Button>
              <p className="text-center text-[10px] text-ink-3">Ctrl / Cmd + Enter 提交 · Esc 返回</p>
              <p className="text-cn-xs leading-relaxed text-ink-3">创建后进入「待审核」；审核通过后由仓库确认收货，按明细数量入库、更新移动加权成本并生成应付。</p>
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
