'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Money } from '@/components/unslop/primitives';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { http, post } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { PageShell, SectionCard } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Plus, Trash2, Search, Package, Users, AlertTriangle, ArrowLeft, RotateCcw } from 'lucide-react';

const num = (v: any) => Number(v || 0);

interface Row {
  key: number;
  product?: string;
  productName?: string;
  barcode?: string;
  stock?: number;
  reserved?: number;
  minStock?: number;
  retailPrice?: number;
  quantity: number;
  price: number;
}

/** 可搜索选择器：输入关键字 → 服务端搜索 → 点选 */
function SearchSelect({
  entity, value, onSelect, placeholder, renderItem, renderValue,
}: {
  entity: 'product' | 'client';
  value?: string;
  onSelect: (item: any) => void;
  placeholder: string;
  renderItem: (item: any) => React.ReactNode;
  renderValue: (item: any) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<any | null>(null);
  const timer = useRef<any>(null);

  const search = useCallback((keyword: string) => {
    setLoading(true);
    http.get(`${entity}/search`, { params: { q: keyword } })
      .then((r) => setItems(r.data?.result || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [entity]);

  useEffect(() => {
    if (open) { setQ(''); search(''); }
  }, [open, search]);

  const onInput = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => search(v), 300);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="h-9 w-full justify-start font-normal rounded-control">
          {selected || value ? renderValue(selected) : (
            <span className="flex items-center gap-2 text-ink-3">
              {entity === 'product' ? <Package className="h-4 w-4" /> : <Users className="h-4 w-4" />}
              {placeholder}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-ink-3" />
          <Input autoFocus value={q} onChange={(e) => onInput(e.target.value)}
            placeholder={entity === 'product' ? '输入商品名/条码搜索' : '输入客户名/电话搜索'}
            className="h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
        </div>
        <div className="max-h-64 overflow-y-auto p-1">
          {loading ? <div className="py-6 text-center text-cn-sm text-ink-3">搜索中…</div>
            : items.length === 0 ? <div className="py-6 text-center text-cn-sm text-ink-3">未找到匹配记录</div>
            : items.map((it) => (
              <button type="button" key={it._id}
                className="w-full rounded-control px-2 py-2 text-left text-cn-sm hover:bg-raised"
                onClick={() => { setSelected(it); onSelect(it); setOpen(false); }}>
                {renderItem(it)}
              </button>
            ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default function SaleCreatePage() {
  const router = useRouter();
  const [client, setClient] = useState<string>('');
  const [clientName, setClientName] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([{ key: 1, quantity: 1, price: 0 }]);
  const [warehouse, setWarehouse] = useState('default');
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [reserveStock, setReserveStock] = useState(false);
  const [asDraft, setAsDraft] = useState(false);
  const [creditApproved, setCreditApproved] = useState(false);
  const [creditApprovalReason, setCreditApprovalReason] = useState('');
  const [priority, setPriority] = useState('0');
  const [saving, setSaving] = useState(false);
  const operator = useAuthStore((s) => s.current?.name) || '当前账号';

  // 从商机看板「转订单」带入：客户、备注
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const preNote = sp.get('note') || '';
    const preClient = sp.get('client') || '';
    const preQuote = sp.get('quote') || '';
    if (preNote) setNote((v) => v || preNote);
    if (preClient) {
      setClient(preClient);
      http.get(`client/read/${preClient}`)
        .then((r) => {
          const c = r.data?.result;
          if (c?.name) setClientName(c.name);
        })
        .catch(() => {});
    }
    // 从报价单「转销售单」带入：明细、单价、客户
    if (preQuote) {
      http.get(`quote/read/${preQuote}`)
        .then(async (r) => {
          const q = r.data?.result;
          if (!q) return;
          const items = (q.items || []).filter((it: any) => it.product);
          if (!items.length) return;
          setRows(
            items.map((it: any, i: number) => ({
              key: i + 1,
              product: it.product,
              productName: it.name || '',
              barcode: it.barcode || '',
              quantity: Number(it.quantity) || 1,
              price: Number(it.price) || 0,
            }))
          );
          const cid = typeof q.client === 'string' ? q.client : q.client?._id || '';
          if (cid) {
            setClient(cid);
            setClientName((typeof q.client === 'object' && q.client?.name) || '');
          }
          // 补齐库存，供提交时做库存校验
          await Promise.all(
            items.map(async (it: any) => {
              try {
                const pr = await http.get(`product/read/${it.product}`);
                const p = pr.data?.result;
                if (!p) return;
                setRows((prev) =>
                  prev.map((row) =>
                    row.product === it.product
                      ? {
                          ...row,
                          stock: num(p.stock),
                          reserved: num(p.reserved),
                          minStock: num(p.minStock),
                          retailPrice: num(p.retailPrice),
                        }
                      : row
                  )
                );
              } catch {
                /* 库存读取失败不阻断录入 */
              }
            })
          );
        })
        .catch(() => toast.error('报价单读取失败，请手动添加明细'));
    }
  }, []);

  useEffect(() => {
    http.get('warehouse/list', { params: { page: 1, items: 100 } })
      .then((r) => setWarehouses(r.data?.result || []))
      .catch(() => {});
  }, []);

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => setRows((prev) => [...prev, { key: Date.now(), quantity: 1, price: 0 }]);

  const onProductSelect = (key: number, p: any) => {
    setRow(key, {
      product: p._id, productName: p.name, barcode: p.barcode,
      stock: num(p.stock), reserved: num(p.reserved), minStock: num(p.minStock),
      retailPrice: num(p.retailPrice),
      price: num(p.retailPrice), quantity: 1,
    });
  };

  const refreshProduct = async (key: number, productId?: string) => {
    if (!productId) return;
    try {
      const res = await http.get(`product/read/${productId}`);
      const p = res.data?.result;
      if (!p) return;
      setRow(key, { stock: num(p.stock), reserved: num(p.reserved), minStock: num(p.minStock), retailPrice: num(p.retailPrice) });
      toast.success(`已刷新：库存 ${num(p.stock)}，定价 ${num(p.retailPrice)}`);
    } catch (e: any) {
      toast.error(e?.message || '刷新失败');
    }
  };

  const total = useMemo(() => rows.reduce((s, r) => s + num(r.quantity) * num(r.price), 0), [rows]);
  const totalQty = useMemo(() => rows.reduce((s, r) => s + num(r.quantity), 0), [rows]);

  const submit = async () => {
    if (!client) { toast.warning('请选择客户'); return; }
    const items = rows.filter((r) => r.product && num(r.quantity) > 0).map((r) => ({
      product: r.product, quantity: num(r.quantity), price: num(r.price),
    }));
    if (!items.length) { toast.warning('请至少添加一条明细'); return; }
    for (const it of items) {
      const r = rows.find((x) => x.product === it.product);
      // 仓维度：默认仓沿用商品 stock 旧口径；其他仓由后端按仓聚合校验
      if (warehouse === 'default' && num(r?.stock) < it.quantity) {
        toast.error(`「${r?.productName}」库存不足（可用 ${num(r?.stock)}，需要 ${it.quantity}）`);
        return;
      }
    }
    setSaving(true);
    try {
      await post('sale/create', {
        client, items, note, warehouse, reserveStock: reserveStock || undefined,
        creditApproved: creditApproved || undefined,
        creditApprovalReason: creditApprovalReason.trim() || undefined,
        priority: Number(priority) || 0,
        asDraft: asDraft || undefined,
        date: date ? new Date(date).toISOString() : new Date().toISOString(),
      });
      toast.success(asDraft ? '销售草稿已创建，价格审核通过后即可确认' : '销售单创建成功，提交财务审核');
      router.push('/sale');
    } catch (e: any) {
      // 用封装后的错误对象，显示后端真实原因（如库存不足的具体商品），而非 "Request failed with status code 500"
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell
      title="新建销售订单"
      subtitle="选择商品后行内展示可用、预占与安全库存；库存不足仍可提交，审核后按实际库存发货"
      actions={
        <div className="flex items-center gap-3">
          <span className="text-cn-sm text-ink-3">
            开单人 <span className="num font-medium text-ink-2">{operator}</span>
          </span>
          <Button variant="outline" asChild className="rounded-control">
            <Link href="/sale">
              <ArrowLeft className="mr-1 h-4 w-4" strokeWidth={1.5} /> 返回订单列表
            </Link>
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* 左：表单主体 */}
        <div className="space-y-6 xl:col-span-2">
          {/* 客户与交付 */}
          <SectionCard title="客户与交付">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-cn-sm text-ink-2">客户 *</Label>
                <SearchSelect entity="client" value={client || undefined}
                  onSelect={(c) => { setClient(c._id); setClientName(c.name); }}
                  placeholder="请选择客户"
                  renderItem={(c) => <div className="flex justify-between gap-2"><span className="font-medium">{c.name}</span>{c.phone && <span className="text-cn-xs text-ink-3 num">{c.phone}</span>}</div>}
                  renderValue={() => <span>{clientName || '已选择客户'}</span>} />
              </div>
              <div className="space-y-2">
                <Label className="text-cn-sm text-ink-2">预计交付日期</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 rounded-control num" />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label className="text-cn-sm text-ink-2">出库仓库</Label>
                <select
                  value={warehouse}
                  onChange={(e) => setWarehouse(e.target.value)}
                  className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
                >
                  {warehouses.map((w) => (
                    <option key={w._id} value={w._id}>{w.name}{w.isDefault ? '（默认仓）' : ''}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  id="reserve-stock"
                  checked={reserveStock}
                  onChange={(e) => setReserveStock(e.target.checked)}
                  className="h-4 w-4 rounded border-line accent-ink"
                />
                <Label htmlFor="reserve-stock" className="text-cn-sm text-ink-2">
                  库存预留（ATP）：建单仅承诺预留、不扣库存，出库确认时扣减
                </Label>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  id="credit-approval"
                  checked={creditApproved}
                  onChange={(e) => setCreditApproved(e.target.checked)}
                  className="h-4 w-4 rounded border-line accent-ink"
                />
                <Label htmlFor="credit-approval" className="text-cn-sm text-ink-2">
                  信用特批：超客户信用额度下单（需填写理由，留痕审批）
                </Label>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  id="as-draft"
                  checked={asDraft}
                  onChange={(e) => setAsDraft(e.target.checked)}
                  className="h-4 w-4 rounded border-line accent-ink"
                />
                <Label htmlFor="as-draft" className="text-cn-sm text-ink-2">
                  创建为草稿：价格审核通过后，在订单列表点「确认」转正式销售单
                </Label>
              </div>
              {creditApproved && (
                <div className="space-y-2 sm:col-span-2">
                  <Label className="mb-1.5 block text-cn-xs text-ink-2">信用特批理由</Label>
                  <Textarea
                    value={creditApprovalReason}
                    onChange={(e) => setCreditApprovalReason(e.target.value)}
                    rows={2}
                    placeholder="说明超限原因（如客户回款记录良好、担保等）"
                    className="rounded-control"
                  />
                </div>
              )}
              <div className="space-y-2 sm:col-span-2">
                <Label className="mb-1.5 block text-cn-xs text-ink-2">需求优先级（数值大优先分配）</Label>
                <Input
                  type="number"
                  min={0}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="h-9 num"
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label className="text-cn-sm text-ink-2">客户联系人</Label>
                <div className="flex h-9 items-center rounded-control border border-line bg-raised px-3 text-cn-sm text-ink-3">
                  {clientName ? `${clientName} · 选择客户后显示归属信息` : '暂无联系人'}
                </div>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label className="text-cn-sm text-ink-2">订单备注</Label>
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
                  placeholder="补充说明（可选）" className="rounded-control" />
              </div>
            </div>
          </SectionCard>

          {/* 商品明细 */}
          <SectionCard
            title="商品明细"
            hint="金额 = 数量 × 单价"
            padding={false}
            extra={
              <Button type="button" variant="outline" size="sm" onClick={addRow} className="rounded-control">
                <Plus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} /> 添加商品
              </Button>
            }
          >
            <div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-raised hover:bg-raised">
                      <TableHead className="min-w-[240px] pl-5 text-cn-xs text-ink-3">商品规格</TableHead>
                      <TableHead className="w-24 text-cn-xs text-ink-3">数量</TableHead>
                      <TableHead className="w-28 text-cn-xs text-ink-3">单价</TableHead>
                      <TableHead className="w-28 text-right text-cn-xs text-ink-3">行金额</TableHead>
                      <TableHead className="w-12" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => {
                      const insufficient = r.product && num(r.quantity) > num(r.stock);
                      return (
                        <TableRow key={r.key} className={insufficient ? 'bg-bad-bg/40' : ''}>
                          <TableCell className="pl-5">
                            <SearchSelect entity="product" value={r.product}
                              onSelect={(p) => onProductSelect(r.key, p)}
                              placeholder="搜索商品名称或条码"
                              renderItem={(p) => (
                                <div className="flex justify-between gap-3 items-center">
                                  <div className="min-w-0"><div className="font-medium truncate">{p.name}</div>{p.barcode && <div className="num text-cn-xs text-ink-3">{p.barcode}</div>}</div>
                                  <div className="num text-cn-xs text-ink-3 shrink-0">库存 {num(p.stock)} · ¥{num(p.retailPrice).toFixed(2)}</div>
                                </div>
                              )}
                              renderValue={() => <span>{r.productName || '搜索并选择商品'}</span>} />
                            {r.product && (
                              <div className="mt-1.5 flex items-center gap-2">
                                <span className="num text-cn-xs text-ink-3">
                                  可用 {num(r.stock)} · 已预占 {num(r.reserved)} · 安全库存 {num(r.minStock)}
                                </span>
                                <button type="button" title="刷新库存与定价" onClick={() => refreshProduct(r.key, r.product)}
                                  className="text-ink-3 hover:text-ink"><RotateCcw className="h-3.5 w-3.5" /></button>
                              </div>
                            )}
                            {insufficient && <div className="mt-1 flex items-center gap-1 text-cn-xs text-bad"><AlertTriangle className="h-3 w-3" />库存不足，可提交后按实际发货</div>}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <Input type="number" min={1} className="h-9 w-20 rounded-control num" value={r.quantity}
                                onChange={(e) => setRow(r.key, { quantity: Number(e.target.value) })} />
                              {r.product && (
                                <>
                                  <span className={`num text-cn-xs whitespace-nowrap ${insufficient ? 'font-medium text-bad' : 'text-ink-2'}`}
                                    title="当前可用库存">
                                    可用 {num(r.stock)}
                                  </span>
                                  <button type="button" title="刷新库存与定价" onClick={() => refreshProduct(r.key, r.product)}
                                    className="text-ink-3 hover:text-ink"><RotateCcw className="h-3.5 w-3.5" /></button>
                                </>
                              )}
                            </div>
                            {insufficient && <div className="mt-1 flex items-center gap-1 text-cn-xs text-bad"><AlertTriangle className="h-3 w-3" />库存不足，可提交后按实际发货</div>}
                          </TableCell>
                          <TableCell>
                            <Input type="number" step="0.01" className="h-9 rounded-control num" value={r.price}
                              onChange={(e) => setRow(r.key, { price: Number(e.target.value) })} />
                          </TableCell>
                          <TableCell className="pr-5 text-right"><Money value={num(r.quantity) * num(r.price)} /></TableCell>
                          <TableCell>
                            <Button variant="ghost" size="icon" className="rounded-control"
                              onClick={() => setRows((prev) => prev.length > 1 ? prev.filter((x) => x.key !== r.key) : prev)}>
                              <Trash2 className="h-4 w-4 text-bad" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          </SectionCard>
        </div>

        {/* 右：订单汇总 sticky */}
        <div>
          <SectionCard title="订单汇总" className="sticky top-6">
            <div>
              <dl className="space-y-3 text-cn-sm">
                <div className="flex justify-between"><dt className="text-ink-3">客户</dt><dd className="font-medium text-ink">{clientName || '未选择'}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-3">商品行数</dt><dd className="num font-medium text-ink">{rows.filter((r) => r.product).length}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-3">总数量</dt><dd className="num font-medium text-ink">{totalQty}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-3">预计交付</dt><dd className="num font-medium text-ink">{date || '-'}</dd></div>
                <div className="flex justify-between border-t border-line pt-3">
                  <dt className="text-ink-2">订单合计</dt>
                  <dd className="text-cn-lg font-medium text-ink"><Money value={total} /></dd>
                </div>
              </dl>
              <div className="mt-5 space-y-2">
                <Button className="w-full rounded-control bg-brand text-brand-on hover:bg-brand-strong" onClick={submit} disabled={saving}>
                  {saving ? '提交中…' : '提交审核'}
                </Button>
                <Button variant="outline" className="w-full rounded-control" onClick={() => router.push('/sale')}>保存为草稿</Button>
              </div>
              <p className="mt-4 text-cn-xs leading-relaxed text-ink-3">
                提交后进入财务审核；审核通过方可由仓库出库并生成应收。
              </p>
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
