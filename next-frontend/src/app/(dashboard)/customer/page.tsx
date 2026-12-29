'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { get, post, patch, del } from '@/lib/api';
import { PageShell, Drawer, FormGroup, FilterChip } from '@/components/kit';
import { StatusTag, ActionLink, EmptyState } from '@/components/unslop/primitives';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { Plus, Search } from 'lucide-react';

interface Client {
  _id: string;
  name: string;
  phone?: string;
  email?: string;
  country?: string;
  address?: string;
  enabled?: boolean;
  assigned?: string;
  creditLimit?: number | string;
  creditDays?: number | string;
  created?: string;
}

const STATUS_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '合作中' },
  { key: 'disabled', label: '已停用' },
];

export default function CustomerPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Client[]>([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const size = 10;

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Client | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', country: '', address: '', enabled: true, creditDays: 30 });
  const [deleting, setDeleting] = useState<Client | null>(null);

  const load = useCallback(
    async (p = 1, keyword = q) => {
      setLoading(true);
      try {
        const list = await get<Client[]>('client/list', {
          page: 1,
          items: 200,
          q: keyword.trim() || undefined,
        });
        setRows(list || []);
        setPage(p);
      } catch (e: any) {
        toast.error(e?.message || '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [q]
  );

  useEffect(() => {
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    if (status === 'all') return rows;
    return rows.filter((r) => (status === 'active' ? r.enabled !== false : r.enabled === false));
  }, [rows, status]);

  const openCreate = () => {
    setEditing(null);
    setForm({ name: '', phone: '', email: '', country: '', address: '', enabled: true, creditDays: 30 });
    setOpen(true);
  };

  const openEdit = (row: Client) => {
    setEditing(row);
    setForm({
      name: row.name || '',
      phone: row.phone || '',
      email: row.email || '',
      country: row.country || '',
      address: row.address || '',
      enabled: row.enabled !== false,
      creditDays: Number(row.creditDays) > 0 ? Number(row.creditDays) : 30,
    });
    setOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error('请填写客户名称');
      return;
    }
    try {
      if (editing) {
        await patch(`client/update/${editing._id}`, form);
        toast.success('客户已更新');
      } else {
        await post('client/create', form);
        toast.success('客户已创建');
      }
      setOpen(false);
      load(page);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await del(`client/delete/${deleting._id}`);
      toast.success('已删除');
      setDeleting(null);
      load(page);
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const columns: Column<Client>[] = [
    {
      key: 'name',
      title: '客户名称',
      render: (r) => (
        <button
          type="button"
          onClick={() => router.push(`/customer/${r._id}`)}
          className="truncate text-left text-cn-sm font-medium text-brand-strong hover:underline"
        >
          {r.name}
        </button>
      ),
    },
    { key: 'phone', title: '联系电话', render: (r) => <span className="num text-ink-2">{r.phone || '—'}</span> },
    { key: 'email', title: '邮箱', render: (r) => <span className="text-ink-2">{r.email || '—'}</span> },
    { key: 'country', title: '地区', render: (r) => <span className="text-ink-2">{r.country || '—'}</span> },
    { key: 'assigned', title: '负责人', render: (r) => <span className="text-ink-2">{r.assigned || '未指派'}</span> },
    {
      key: 'creditLimit',
      title: '信用额度',
      render: (r) => <span className="num text-cn-sm text-ink-2">{Number(r.creditLimit) > 0 ? `¥${Number(r.creditLimit).toFixed(2)}` : '不限额'}</span>,
    },
    {
      key: 'creditDays',
      title: '账期',
      render: (r) => <span className="num text-cn-sm text-ink-2">{Number(r.creditDays) > 0 ? `${Number(r.creditDays)} 天` : '—'}</span>,
    },
    {
      key: 'enabled',
      title: '合作状态',
      render: (r) => (
        <StatusTag tone={r.enabled === false ? 'neutral' : 'ok'}>
          {r.enabled === false ? '已停用' : '合作中'}
        </StatusTag>
      ),
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <ActionLink tone="primary" onClick={() => router.push(`/customer/${r._id}`)}>
            详情
          </ActionLink>
          <ActionLink onClick={() => openEdit(r)}>编辑</ActionLink>
          <ActionLink tone="danger" onClick={() => setDeleting(r)}>
            删除
          </ActionLink>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      title="客户管理"
      subtitle="企业客户资料的唯一入口，点客户名进入详情查看全貌"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建客户
        </Button>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72 max-w-full">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
            strokeWidth={1.5}
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load(1)}
            placeholder="客户名称 / 电话 / 邮箱"
            className="h-9 bg-surface pl-8"
          />
        </div>
        <div className="flex items-center gap-1">
          {STATUS_FILTERS.map((s) => (
            <FilterChip key={s.key} active={status === s.key} onClick={() => setStatus(s.key)}>
              {s.label}
            </FilterChip>
          ))}
        </div>
        <span className="ml-auto text-cn-xs text-ink-3">
          当前结果 <span className="num text-ink-2">{filtered.length}</span> 位客户
        </span>
      </div>

      {filtered.length === 0 && !loading ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState title="没有匹配的客户" description="换个关键词，或先新建一位客户" />
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filtered.slice((page - 1) * size, page * size)}
          rowKey={(r) => r._id}
          loading={loading}
          pagination={{ page, count: filtered.length, size }}
          onPageChange={(p) => setPage(p)}
        />
      )}

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={editing ? '编辑客户' : '新建客户'}
        description="字段分「基本信息 / 联系与地址」两组"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button onClick={submit}>{editing ? '保存' : '创建'}</Button>
          </div>
        }
      >
        <FormGroup title="基本信息">
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">客户名称 *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="公司或个人名称" />
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">合作状态</Label>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={form.enabled ? 'default' : 'outline'}
                onClick={() => setForm({ ...form, enabled: true })}
              >
                合作中
              </Button>
              <Button
                size="sm"
                variant={!form.enabled ? 'default' : 'outline'}
                onClick={() => setForm({ ...form, enabled: false })}
              >
                已停用
              </Button>
            </div>
          </div>
        </FormGroup>
        <FormGroup title="联系与地址">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">电话</Label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div>
              <Label className="mb-1.5 block text-cn-xs text-ink-2">邮箱</Label>
              <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">地区</Label>
            <Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">地址</Label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
          <div>
            <Label className="mb-1.5 block text-cn-xs text-ink-2">账期（天数）</Label>
            <Input
              type="number"
              min={0}
              value={form.creditDays}
              onChange={(e) => setForm({ ...form, creditDays: Number(e.target.value) || 0 })}
              className="num"
            />
          </div>
        </FormGroup>
      </Drawer>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>删除客户</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除「{deleting?.name}」？已有销售、发票等业务记录的客户无法删除。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={remove} className="bg-bad text-surface hover:bg-bad">
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
