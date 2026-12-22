'use client';
import { useRequireAction } from '@/components/auth/action-guard';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, KeyValue, FormGroup } from '@/components/kit';
import { Money, Num } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { History } from 'lucide-react';

export default function PriceAdjustPage() {
  const auditAllowed = useRequireAction('approve');
  if (!auditAllowed) return null;

  const router = useRouter();
  const [products, setProducts] = useState<any[]>([]);
  const [product, setProduct] = useState('');
  const [newPrice, setNewPrice] = useState(0);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    http.get('product/listAll').then((r) => setProducts(r.data?.result || [])).catch(() => {});
  }, []);

  const selected = products.find((p) => p._id === product);
  const oldPrice = Number(selected?.retailPrice || 0);
  const delta = Number(newPrice || 0) - oldPrice;
  const pct = oldPrice > 0 && newPrice > 0 ? (delta / oldPrice) * 100 : null;
  const newMargin =
    newPrice > 0 ? ((Number(newPrice) - Number(selected?.costPrice || 0)) / Number(newPrice)) * 100 : null;

  const submit = async () => {
    if (!product) return toast.warning('请选择商品');
    if (Number(newPrice) <= 0) return toast.warning('请输入有效的新价格');
    setSaving(true);
    try {
      await http.post('pricing/adjust', { product, newPrice: Number(newPrice), reason });
      toast.success('调价成功');
      router.push('/finance/price-adjust/history');
    } catch (e: any) {
      toast.error(e?.message || '调价失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell
      title="调价管理"
      subtitle="调整商品零售价，提交后写入调价历史"
      actions={
        <Button variant="outline" onClick={() => router.push('/finance/price-adjust/history')}>
          <History className="mr-1 h-4 w-4" strokeWidth={1.5} /> 历史调价
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <SectionCard title="调价对象" hint="选择商品后显示当前价格与成本">
            <FormGroup title="商品">
              <Select value={product} onValueChange={setProduct}>
                <SelectTrigger className="h-9">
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
              {selected && (
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <div className="rounded-control bg-raised px-3 py-2">
                    <p className="text-cn-xs text-ink-3">当前售价</p>
                    <Money value={selected.retailPrice} className="text-ink" />
                  </div>
                  <div className="rounded-control bg-raised px-3 py-2">
                    <p className="text-cn-xs text-ink-3">成本价</p>
                    <Money value={selected.costPrice} className="text-ink-2" />
                  </div>
                  <div className="rounded-control bg-raised px-3 py-2">
                    <p className="text-cn-xs text-ink-3">当前库存</p>
                    <Num className="text-ink-2">{Number(selected.stock || 0)}</Num>
                  </div>
                </div>
              )}
            </FormGroup>
          </SectionCard>

          <SectionCard title="新价格" hint="改价会立即影响销售下单的默认单价">
            <FormGroup title="价格与原因">
              <Input
                type="number"
                step="0.01"
                value={newPrice || ''}
                onChange={(e) => setNewPrice(Number(e.target.value))}
                placeholder="输入新零售价"
                className="num h-9 text-cn-sm"
              />
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="调价原因（原材料上涨 / 促销 / 竞品调价等）"
                className="min-h-24 text-cn-sm"
              />
            </FormGroup>
          </SectionCard>
        </div>

        <div>
          <SectionCard title="调价预览" className="sticky top-6">
            <div className="divide-y divide-line-subtle">
              <KeyValue label="商品">{selected?.name || '未选择'}</KeyValue>
              <KeyValue label="原价">
                <Money value={oldPrice} className="text-ink-3" />
              </KeyValue>
              <KeyValue label="新价">
                <Money value={newPrice} className="text-cn-lg font-semibold text-ink" />
              </KeyValue>
              <KeyValue label="变动">
                {newPrice > 0 && oldPrice > 0 ? (
                  <span className={`num text-cn-sm ${delta > 0 ? 'text-warn' : delta < 0 ? 'text-ok' : 'text-ink-3'}`}>
                    {delta > 0 ? '+' : ''}
                    {delta.toFixed(2)}
                    {pct !== null ? `（${pct > 0 ? '+' : ''}${pct.toFixed(1)}%）` : ''}
                  </span>
                ) : (
                  '—'
                )}
              </KeyValue>
              <KeyValue label="新毛利率">
                {newMargin !== null ? (
                  <span className={newMargin < 10 ? 'text-bad' : 'text-ok'}>{newMargin.toFixed(1)}%</span>
                ) : (
                  '—'
                )}
              </KeyValue>
            </div>
            {newMargin !== null && newMargin < 10 && (
              <p className="mt-3 rounded-control bg-bad-bg px-3 py-2 text-cn-xs text-bad">
                新价毛利率低于 10%，确认后需财务复核。
              </p>
            )}
            <div className="mt-4 flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => router.push('/finance/pricing')}>
                取消
              </Button>
              <Button className="flex-1" onClick={submit} disabled={saving}>
                {saving ? '提交中…' : '确认调价'}
              </Button>
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}
