'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, KeyValue } from '@/components/kit';
import { Num, Money } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Trash2, ArrowLeft, ScanLine, TriangleAlert } from 'lucide-react';

interface Row {
  key: number;
  barcode: string;
  quantity: number;
  name: string;
  costPrice: number;
  retailPrice: number;
}

const DRAFT_KEY = 'idurar:inventory-sheet:draft';
const emptyRow = (barcode = ''): Row => ({
  key: Date.now() + Math.floor(Math.random() * 1000),
  barcode,
  quantity: 1,
  name: '',
  costPrice: 0,
  retailPrice: 0,
});

export default function InventorySheetPage() {
  const router = useRouter();
  const [type, setType] = useState<'in' | 'out'>('in');
  const [rows, setRows] = useState<Row[]>([{ key: 1, barcode: '', quantity: 1, name: '', costPrice: 0, retailPrice: 0 }]);
  const [saving, setSaving] = useState(false);
  const [products, setProducts] = useState<any[]>([]);
  const [scan, setScan] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [draftRestored, setDraftRestored] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const draftReady = useRef(false);

  useEffect(() => {
    http.get('product/listAll').then((r) => setProducts(r.data?.result || [])).catch(() => {});
    setTimeout(() => scanRef.current?.focus(), 100);
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw);
        if (Array.isArray(draft.rows) && draft.rows.length) {
          setRows(draft.rows);
          if (draft.type === 'in' || draft.type === 'out') setType(draft.type);
          setDraftRestored(true);
        }
      }
    } catch {
      /* 草稿损坏时忽略 */
    }
    draftReady.current = true;
  }, []);

  useEffect(() => {
    if (!draftReady.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ type, rows }));
      } catch {
        /* 隐私模式或空间不足时忽略 */
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [type, rows]);

  useEffect(() => {
    setErrors([]);
  }, [type, rows]);

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const filled = rows.filter((r) => r.barcode.trim() && Number(r.quantity) > 0);
  const totalQty = filled.reduce((s, r) => s + Number(r.quantity || 0), 0);
  const totalCost = filled.reduce((s, r) => s + Number(r.quantity || 0) * Number(r.costPrice || 0), 0);

  const addByBarcode = () => {
    const code = scan.trim();
    if (!code) return;
    const p = products.find((x) => String(x.barcode || '') === code);
    setRows((prev) => {
      const existing = prev.find((r) => r.barcode.trim() === code);
      if (existing) {
        return prev.map((r) =>
          r.key === existing.key ? { ...r, quantity: Number(r.quantity || 0) + 1 } : r
        );
      }
      const blank = prev.find((r) => !r.barcode.trim());
      const next: Row = {
        ...emptyRow(code),
        name: p?.name || '',
        costPrice: Number(p?.costPrice ?? 0),
        retailPrice: Number(p?.retailPrice ?? 0),
      };
      if (blank) return prev.map((r) => (r.key === blank.key ? next : r));
      return [...prev, next];
    });
    if (p) toast.success(`已加入「${p.name}」`);
    else toast.warning(`条码 ${code} 未匹配商品，已添加行，请补齐名称与价格`);
    setScan('');
    setTimeout(() => scanRef.current?.focus(), 0);
  };

  const validate = () => {
    const list: string[] = [];
    const items = rows.filter((r) => r.barcode.trim() || Number(r.quantity) > 1 || r.name.trim());
    if (items.length === 0) list.push('请至少扫描或填写一条条码');
    items.forEach((r, idx) => {
      if (!r.barcode.trim()) list.push(`第 ${idx + 1} 行条码为空`);
      if (Number(r.quantity) <= 0) list.push(`第 ${idx + 1} 行数量必须大于 0`);
    });
    const codes = items.map((r) => r.barcode.trim()).filter(Boolean);
    const dup = codes.find((c, i) => codes.indexOf(c) !== i);
    if (dup) list.push(`条码 ${dup} 重复出现，请合并为一行或直接再次扫码累加`);
    setErrors(list);
    return list.length === 0;
  };

  const submit = async () => {
    if (!validate()) {
      toast.warning('请先处理汇总区的校验问题');
      return;
    }
    const items = filled.map((r) => ({
      barcode: r.barcode.trim(),
      quantity: Number(r.quantity),
      name: r.name || undefined,
      costPrice: Number(r.costPrice) || undefined,
      retailPrice: Number(r.retailPrice) || undefined,
    }));
    setSaving(true);
    try {
      const res = await http.post('inventory/bulkCreate', { type, items });
      const result = res.data?.result || {};
      const ok = Number(result.successCount ?? result.success ?? result.createdCount ?? 0);
      const fail = Number(result.failCount ?? result.failedCount ?? result.failed ?? 0);
      if (fail > 0) toast.warning(`导入完成：成功 ${ok} 条，失败 ${fail} 条`);
      else toast.success(`导入成功 ${ok} 条`);
      localStorage.removeItem(DRAFT_KEY);
      router.push('/inventory');
    } catch (e: any) {
      toast.error(e?.message || '导入失败');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        submit();
      } else if (event.key === 'Escape') {
        router.push('/inventory');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const clearDraft = () => {
    localStorage.removeItem(DRAFT_KEY);
    setType('in');
    setRows([emptyRow()]);
    setDraftRestored(false);
    setTimeout(() => scanRef.current?.focus(), 0);
  };

  return (
    <PageShell
      title="库存盘点 / 批量导入"
      subtitle="按条码批量入出库，扫描枪可直接扫入条码列"
      actions={
        <Button variant="outline" onClick={() => router.push('/inventory')}>
          <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回库存
        </Button>
      }
    >
      {draftRestored && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-info/30 bg-info-bg px-3 py-2 text-cn-xs text-info">
          <span>已恢复上次未提交的盘点草稿，修改会继续自动保存。</span>
          <button type="button" onClick={clearDraft} className="font-medium underline underline-offset-2">
            放弃草稿，重新盘点
          </button>
        </div>
      )}

      <div className="mb-3 flex items-center gap-3 rounded-card border border-brand/30 bg-surface px-2.5 py-2 shadow-card">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-brand-bg text-brand">
          <ScanLine className="h-4 w-4" strokeWidth={1.5} />
        </span>
        <Input
          ref={scanRef}
          value={scan}
          onChange={(e) => setScan(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addByBarcode();
            }
          }}
          placeholder="扫码枪待命：扫描条码后回车，自动加入一行并回到此框"
          className="h-10 flex-1 border-0 bg-transparent text-cn-sm shadow-none focus-visible:ring-0"
        />
        <span className="hidden shrink-0 rounded-tag border border-line px-2 py-1 text-[10px] text-ink-3 sm:inline">
          {type === 'in' ? '入库模式' : '出库模式'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="已填明细" value={filled.length} unit="行" tone="accent" />
        <MetricCard label="合计数量" value={totalQty} unit="件" />
        <MetricCard label="合计成本" value={totalCost} unit="元" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <SectionCard
            title="条码明细"
            hint="条码与数量必填，名称与价格为可选覆盖"
            padding={false}
            extra={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setRows((p) => [...p, emptyRow()])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 添加行
              </Button>
            }
          >
            <table className="w-full text-cn-sm">
              <thead>
                <tr className="bg-raised text-cn-xs text-ink-2">
                  <th className="min-w-[180px] px-4 py-2.5 text-left font-medium">条码 *</th>
                  <th className="w-20 px-2 py-2.5 text-left font-medium">数量 *</th>
                  <th className="min-w-[140px] px-2 py-2.5 text-left font-medium">名称</th>
                  <th className="w-24 px-2 py-2.5 text-left font-medium">成本价</th>
                  <th className="w-24 px-2 py-2.5 text-left font-medium">零售价</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-line-subtle">
                    <td className="px-4 py-2">
                      <Input
                        value={r.barcode}
                        onChange={(e) => setRow(r.key, { barcode: e.target.value })}
                        placeholder="扫描或输入条码"
                        className="num h-8 text-cn-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        type="number"
                        min={1}
                        value={r.quantity}
                        onChange={(e) => setRow(r.key, { quantity: Number(e.target.value) })}
                        className="num h-8 text-cn-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        value={r.name}
                        onChange={(e) => setRow(r.key, { name: e.target.value })}
                        placeholder="可选"
                        className="h-8 text-cn-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        type="number"
                        step="0.01"
                        value={r.costPrice}
                        onChange={(e) => setRow(r.key, { costPrice: Number(e.target.value) })}
                        className="num h-8 text-cn-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        type="number"
                        step="0.01"
                        value={r.retailPrice}
                        onChange={(e) => setRow(r.key, { retailPrice: Number(e.target.value) })}
                        className="num h-8 text-cn-xs"
                      />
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
          </SectionCard>
        </div>

        <div>
          <SectionCard title="导入汇总" className="sticky top-6">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <p className="text-cn-xs text-ink-2">类型 *</p>
                <Select value={type} onValueChange={(v) => setType(v as 'in' | 'out')}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="选择类型" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in">入库（增加库存）</SelectItem>
                    <SelectItem value="out">出库（减少库存）</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="divide-y divide-line-subtle pt-1">
                <KeyValue label="方向">{type === 'in' ? '入库' : '出库'}</KeyValue>
                <KeyValue label="有效行数">{filled.length}</KeyValue>
                <KeyValue label="合计数量">
                  <Num>{totalQty}</Num>
                </KeyValue>
                <KeyValue label="成本金额">
                  <Money value={totalCost} className="text-ink" />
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
                {saving ? '提交中…' : '确认导入'}
              </Button>
              <p className="text-center text-[10px] text-ink-3">Ctrl / Cmd + Enter 提交 · Esc 返回</p>
              <p className="text-cn-xs leading-relaxed text-ink-3">
                条码不存在时按名称与价格新建商品；出库不受库存下限限制，超卖会记录为负库存并标红。
              </p>
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
