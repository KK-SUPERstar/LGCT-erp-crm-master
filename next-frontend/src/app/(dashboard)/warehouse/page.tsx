'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { PageShell, SectionCard, Toolbar, Drawer, FormGroup } from '@/components/kit';
import { EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Plus, Search, Warehouse } from 'lucide-react';

const emptyForm = {
  name: '',
  code: '',
  isDefault: false,
};

export default function WarehousePage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [kw, setKw] = useState('');

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('warehouse/list', { params: { page, items: 10 } });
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
  }, [load]);

  const set = (key: keyof typeof emptyForm, value: any) => setForm((f) => ({ ...f, [key]: value }));

  const openCreate = () => {
    setForm({ ...emptyForm });
    setFormOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim()) return toast.error('请输入仓库名称');
    setSaving(true);
    try {
      await http.post('warehouse/create', {
        name: form.name.trim(),
        code: form.code.trim() || undefined,
        isDefault: form.isDefault,
      });
      toast.success('仓库创建成功');
      setFormOpen(false);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string, name: string) => {
    if (!window.confirm(`确定删除仓库「${name}」？删除后库存流水保留但不再展示该仓。`)) return;
    try {
      await http.post(`warehouse/delete/${id}`);
      toast.success('仓库已删除');
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const filtered = data.filter((w) =>
    [w.name, w.code].some((v) => String(v || '').toLowerCase().includes(kw.toLowerCase()))
  );

  const columns: Column[] = [
    {
      key: 'name',
      title: '仓库名称',
      render: (w) => (
        <div className="flex items-center gap-2">
          <Warehouse className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
          <span className="font-medium text-ink">{w.name}</span>
          {w.isDefault && <span className="rounded-control bg-primary/10 px-1.5 py-0.5 text-cn-xs text-primary">默认仓</span>}
        </div>
      ),
    },
    { key: 'code', title: '编码', render: (w) => <span className="text-cn-sm text-ink-2">{w.code || '—'}</span> },
    {
      key: 'actions',
      title: '操作',
      render: (w) => (
        <Button variant="ghost" size="sm" onClick={() => remove(w._id, w.name)}>
          删除
        </Button>
      ),
    },
  ];

  return (
    <PageShell title="仓库管理" subtitle="多仓地基：按仓聚合可用库存，默认仓兼容旧报表口径">
      <SectionCard
        title="仓库管理"
        hint="多仓地基：按仓聚合可用库存；默认仓与商品库存字段兼容旧报表口径"
        extra={
          <Button size="sm" onClick={openCreate}>
            <Plus className="mr-1 h-3.5 w-3.5" /> 新建仓库
          </Button>
        }
      >
        <Toolbar>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
            <Input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="搜索名称或编码"
              className="h-9 w-56 pl-8 text-cn-sm"
            />
          </div>
        </Toolbar>
        {filtered.length ? (
          <DataTable
            columns={columns}
            data={filtered}
            rowKey={(w) => w._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => load(p)}
          />
        ) : (
          <EmptyState title="暂无仓库" description="点击右上角「新建仓库」创建第一个仓库" />
        )}
      </SectionCard>

      <Drawer
        open={formOpen}
        onOpenChange={(o) => !o && setFormOpen(false)}
        title="新建仓库"
        description="仓库用于按仓聚合可用库存；默认仓与商品 stock 字段保持兼容"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? '创建中…' : '创建仓库'}
            </Button>
          </div>
        }
      >
        <FormGroup title="仓库信息">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>仓库名称 *</Label>
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="如：华东一号仓" />
            </div>
            <div className="space-y-1.5">
              <Label>仓库编码</Label>
              <Input value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="如：WH-EAST-01（可选）" />
            </div>
            <div className="flex items-center justify-between rounded-control border p-3">
              <div>
                <Label>设为默认仓</Label>
                <p className="text-cn-xs text-ink-3">默认仓库存与商品 stock 字段双向同步，兼容旧报表</p>
              </div>
              <Switch checked={form.isDefault} onCheckedChange={(c) => set('isDefault', c)} />
            </div>
          </div>
        </FormGroup>
      </Drawer>
    </PageShell>
  );
}
