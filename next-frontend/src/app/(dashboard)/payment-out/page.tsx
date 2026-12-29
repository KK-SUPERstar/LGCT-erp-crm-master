'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, MetricCard, Toolbar, FilterChip, Drawer, FormGroup } from '@/components/kit';
import { Money, Num, EmptyState, ActionLink } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Plus, Search } from 'lucide-react';

const today = () => new Date().toISOString().slice(0, 10);

const emptyForm = {
  supplier: '',
  purchase: '',
  amount: 0,
  date: today(),
  currency: 'CNY',
  payToName: '',
  method: '银行转账',
  ref: '',
  description: '',
};

export default function PaymentOutListPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [kw, setKw] = useState('');
  const [chip, setChip] = useState<'all' | 'month'>('all');
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('paymentout/list', { params: { page, items: 10 } });
      const body = res.data;
      if (body.success) {
        setData(body.result || []);
        if (body.pagination) setPagination((p) => ({ ...p, page, count: body.pagination.count }));
      }
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(1);
    http.get('supplier/list', { params: { page: 1, items: 100 } })
      .then((r) => setSuppliers(r.data?.result || []))
      .catch(() => {});
    http.get('purchase/list', { params: { page: 1, items: 100 } })
      .then((r) => setPurchases(r.data?.result || []))
      .catch(() => {});
  }, [load]);

  const set = (key: keyof typeof emptyForm, value: any) => setForm((f) => ({ ...f, [key]: value }));

  const openCreate = () => {
    setForm({ ...emptyForm, date: today() });
    setFormOpen(true);
  };

  const submit = async () => {
    if (!form.amount || Number(form.amount) <= 0) return toast.error('请输入付款金额');
    setSaving(true);
    try {
      const payload: any = {
        amount: Number(form.amount),
        date: form.date ? new Date(form.date).toISOString() : new Date().toISOString(),
        currency: form.currency || 'CNY',
        method: form.method || undefined,
        ref: form.ref || undefined,
        description: form.description || undefined,
        payToName: form.payToName || undefined,
      };
      if (form.supplier) payload.supplier = form.supplier;
      if (form.purchase) payload.purchase = form.purchase;
      await http.post('paymentout/create', payload);
      toast.success('付款登记成功');
      setFormOpen(false);
      load(1);
    } catch (e: any) {
      toast.error(e?.message || '提交失败');
    } finally {
      setSaving(false);
    }
  };

  /** 冲销付款：后端会同步回冲关联采购单的已付金额，前端提示后刷新 */
  const revoke = async (row: any) => {
    if (!window.confirm(`冲销付款单 #${row.number || ''}？关联采购单的已付金额会同步回冲。`)) return;
    setRevoking(row._id);
    try {
      await http.delete(`paymentout/delete/${row._id}`);
      toast.success('付款已冲销');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '冲销失败');
    } finally {
      setRevoking(null);
    }
  };

  const rows = useMemo(() => {
    let list = data;
    if (chip === 'month') list = list.filter((r) => dayjs(r.date).isSame(dayjs(), 'month'));
    if (kw.trim()) {
      const k = kw.trim();
      list = list.filter((r) => `${r.number || ''}${r.payToName || ''}${r.description || ''}`.includes(k));
    }
    return list;
  }, [data, chip, kw]);

  const monthTotal = useMemo(
    () => data.filter((r) => dayjs(r.date).isSame(dayjs(), 'month')).reduce((s, r) => s + Number(r.amount || 0), 0),
    [data]
  );

  const columns: Column[] = [
    { key: 'number', title: '单号', render: (r) => <span className="num text-cn-sm text-ink">#{r.number}</span> },
    {
      key: 'date',
      title: '付款日期',
      render: (r) => <span className="num text-cn-xs text-ink-2">{r.date ? dayjs(r.date).format('YYYY-MM-DD') : '—'}</span>,
    },
    {
      key: 'payToName',
      title: '收款方',
      render: (r) => <span className="text-cn-sm text-ink">{r.payToName || r.supplier?.name || '—'}</span>,
    },
    {
      key: 'method',
      title: '方式',
      render: (r) => <span className="text-cn-xs text-ink-2">{r.method || '—'}</span>,
    },
    {
      key: 'ref',
      title: '凭证号',
      render: (r) => <span className="num text-cn-xs text-ink-3">{r.ref || '—'}</span>,
    },
    {
      key: 'amount',
      title: '金额',
      className: 'text-right',
      render: (r) => <Money value={r.amount} className="text-cn-base font-semibold text-warn" />,
    },
    {
      key: 'description',
      title: '说明',
      render: (r) => <span className="text-cn-xs text-ink-3">{r.description || '—'}</span>,
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end">
          <ActionLink tone="danger" disabled={revoking === r._id} onClick={() => revoke(r)}>
            {revoking === r._id ? '冲销中…' : '冲销'}
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="付款登记"
      subtitle="采购付款与费用支出，登记后自动冲减应付"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建付款
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label="本月付出"
          tone="accent"
          value={`¥ ${monthTotal.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        />
        <MetricCard label="付款笔数（本页）" value={data.length} unit="笔" />
        <MetricCard label="全部记录" value={pagination.count} unit="笔" />
      </div>

      <div className="mt-4">
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <Input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="单号 / 收款方 / 说明"
              className="h-8 w-56 bg-surface pl-8 text-cn-xs"
            />
          </div>
          <FilterChip active={chip === 'all'} onClick={() => setChip('all')}>
            全部
          </FilterChip>
          <FilterChip active={chip === 'month'} onClick={() => setChip('month')}>
            本月
          </FilterChip>
        </Toolbar>
      </div>

      <SectionCard padding={false}>
        {rows.length === 0 ? (
          <EmptyState title="暂无付款记录" description="在应付台账中点「登记付款」，或在此手动新建" />
        ) : (
          <DataTable
            columns={columns}
            data={rows}
            rowKey={(r) => r._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
          />
        )}
      </SectionCard>

      <Drawer
        open={formOpen}
        onOpenChange={(o) => !o && setFormOpen(false)}
        title="新建付款"
        description="金额与日期必填，关联采购单后会自动冲减应付"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? '提交中…' : '确认付款'}
            </Button>
          </div>
        }
      >
        <FormGroup title="付款内容">
          <Input
            type="number"
            step="0.01"
            value={form.amount || ''}
            onChange={(e) => set('amount', Number(e.target.value))}
            placeholder="付款金额"
            className="num h-11 text-cn-lg font-semibold"
          />
          <Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} className="h-9" />
          <select
            value={form.currency || 'CNY'}
            onChange={(e) => set('currency', e.target.value)}
            className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
          >
            {['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP', 'SGD', 'TWD'].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={form.method}
            onChange={(e) => set('method', e.target.value)}
            className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
          >
            {['银行转账', '现金', '微信', '支付宝', '承兑汇票', '其他'].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </FormGroup>

        <FormGroup title="关联（可选）">
          <select
            value={form.supplier}
            onChange={(e) => {
              const id = e.target.value;
              const sup = suppliers.find((s) => s._id === id);
              set('supplier', id);
              if (sup) set('payToName', sup.name);
            }}
            className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
          >
            <option value="">选择供应商</option>
            {suppliers.map((s) => (
              <option key={s._id} value={s._id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={form.purchase}
            onChange={(e) => set('purchase', e.target.value)}
            className="h-9 w-full rounded-control border border-line bg-surface px-3 text-cn-sm text-ink"
          >
            <option value="">选择采购单</option>
            {purchases.map((p) => (
              <option key={p._id} value={p._id}>
                #{p.number} · ¥{Number(p.totalAmount || 0).toFixed(2)}
              </option>
            ))}
          </select>
          <Input
            value={form.payToName}
            onChange={(e) => set('payToName', e.target.value)}
            placeholder="收款方名称"
            className="h-9 text-cn-sm"
          />
          <Input
            value={form.ref}
            onChange={(e) => set('ref', e.target.value)}
            placeholder="凭证 / 流水号"
            className="h-9 text-cn-sm"
          />
        </FormGroup>

        <FormGroup title="说明">
          <Textarea
            value={form.description}
            onChange={(e) => set('description', e.target.value)}
            placeholder="付款用途、审批单号等"
            className="min-h-24 text-cn-sm"
          />
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
