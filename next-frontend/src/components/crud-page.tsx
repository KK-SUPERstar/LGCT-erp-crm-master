'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { get, post, patch, del } from '@/lib/api';
import { DataTable, type Column } from './data-table';
import { PageShell, Drawer, FormGroup } from './kit';
import { ActionLink } from './unslop/primitives';
import { Button } from './ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from './ui/form';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Plus, Search } from 'lucide-react';

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'date' | 'email' | 'password';
  required?: boolean;
  placeholder?: string;
  span?: 1 | 2; // 表单占宽（2 = 整行）
}

export interface CrudConfig {
  entity: string; // 后端实体名（小写，如 client/supplier/expense）
  title: string;
  subtitle?: string;
  /** 列表列定义 */
  columns: Column[];
  /** 表单字段 */
  fields: FieldDef[];
  /** 表单分组：字段名 → 分组标题；不填则单组「基本信息」 */
  groups?: { title: string; fields: string[] }[];
  /** 列表额外查询参数 */
  listParams?: (search: string) => Record<string, any>;
  /** 数据在响应里的包装（默认 result 数组） */
  rowKey?: (row: any) => string;
  /** 是否可编辑/删除 */
  canEdit?: boolean;
  canDelete?: boolean;
  /** 删除前二次确认提示用字段 */
  deleteLabelField?: string;
  /** 新建/编辑时对提交数据的处理 */
  transformSubmit?: (values: any, isEdit: boolean) => any;
  /** 行内「查看」跳转（客户列表 → 客户详情等） */
  rowHref?: (row: any) => string;
  /** 页面级主操作（覆盖默认新建按钮） */
  actions?: React.ReactNode;
  /** 抽屉宽度 */
  drawerWidth?: 480 | 560;
}

export function CrudPage({ config }: { config: CrudConfig }) {
  const { entity, title, subtitle, columns, fields, canEdit = true, canDelete = true } = config;
  const rowKey = config.rowKey || ((r: any) => r._id);

  const initialQuery = useMemo(() => {
    if (typeof window === 'undefined') return { q: '', focus: '' };
    const params = new URLSearchParams(window.location.search);
    return { q: params.get('q') || '', focus: params.get('focus') || '' };
  }, []);
  const focusDone = useRef(false);

  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState(initialQuery.q);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [editing, setEditing] = useState<any | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<any | null>(null);

  const load = useCallback(
    async (page = 1, q = search) => {
      setLoading(true);
      try {
        const list = await get<any[]>(`${entity}/list`, {
          page,
          items: pagination.size,
          q: q.trim() || undefined,
          ...(config.listParams ? config.listParams(q) : {}),
        });
        const rows = Array.isArray(list) ? list : [];
        setData(rows);
        setPagination((p) => ({ ...p, page, count: Math.max(p.count, rows.length) }));
      } catch (err: any) {
        toast.error(err?.message || '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [entity, pagination.size, search, config]
  );

  useEffect(() => {
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity]);

  // 命令面板 ?q=xxx 直达：客户端路由完成后按关键词重查一次
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search).get('q');
    if (!q) return;
    setSearch(q);
    load(1, q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity]);

  const schema = useMemo(() => {
    const shape: Record<string, any> = {};
    for (const f of fields) {
      let s: any;
      if (f.type === 'number') {
        s = z.coerce.number();
      } else {
        s = z.string();
      }
      if (f.required) s = f.type === 'number' ? s.min(0, `${f.label}不能为空`) : s.min(1, `${f.label}不能为空`);
      else s = s.optional().or(z.literal(''));
      shape[f.name] = s;
    }
    return z.object(shape);
  }, [fields]);

  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema as any),
    defaultValues: Object.fromEntries(fields.map((f) => [f.name, ''])),
  });

  const openCreate = () => {
    setEditing(null);
    form.reset(Object.fromEntries(fields.map((f) => [f.name, ''])));
    setFormOpen(true);
  };

  const openEdit = (row: any) => {
    setEditing(row);
    form.reset(row);
    setFormOpen(true);
  };

  // 命令面板 ?focus=<id> 直达：读取实体后直接打开编辑抽屉
  useEffect(() => {
    if (typeof window === 'undefined' || focusDone.current) return;
    const focus = new URLSearchParams(window.location.search).get('focus');
    if (!focus) return;
    focusDone.current = true;
    get<any>(`${entity}/read/${focus}`)
      .then((row) => {
        if (row) openEdit(row);
        else toast.error('未找到对应记录');
      })
      .catch((err: any) => toast.error(err?.message || '记录加载失败'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity]);

  const onSubmit = async (values: FormValues) => {
    try {
      const payload = config.transformSubmit ? config.transformSubmit(values, !!editing) : values;
      if (editing) {
        await patch(`${entity}/update/${rowKey(editing)}`, payload);
        toast.success('更新成功');
      } else {
        await post(`${entity}/create`, payload);
        toast.success('创建成功');
      }
      setFormOpen(false);
      load(pagination.page);
    } catch (err: any) {
      toast.error(err?.message || '提交失败');
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await del(`${entity}/delete/${rowKey(deleting)}`);
      toast.success('删除成功');
      setDeleting(null);
      load(pagination.page);
    } catch (err: any) {
      toast.error(err?.message || '删除失败');
    }
  };

  const actionColumn: Column = {
    key: '_actions',
    title: '操作',
    className: 'text-right',
    render: (row) => (
      <div className="flex justify-end gap-1">
        {config.rowHref && (
          <ActionLink tone="primary" onClick={() => (window.location.href = config.rowHref!(row))}>
            查看
          </ActionLink>
        )}
        {canEdit && <ActionLink onClick={() => openEdit(row)}>编辑</ActionLink>}
        {canDelete && (
          <ActionLink tone="danger" onClick={() => setDeleting(row)}>
            删除
          </ActionLink>
        )}
      </div>
    ),
  };

  const groupedFields = config.groups ?? [{ title: '基本信息', fields: fields.map((f) => f.name) }];

  const renderField = (name: string) => {
    const f = fields.find((x) => x.name === name);
    if (!f) return null;
    return (
      <FormField
        key={f.name}
        control={form.control}
        name={f.name}
        render={({ field }) => (
          <FormItem className={f.span === 2 ? 'col-span-2' : ''}>
            <FormLabel className="text-cn-xs text-ink-2">
              {f.label}
              {f.required && <span className="text-bad"> *</span>}
            </FormLabel>
            <FormControl>
              {f.type === 'textarea' ? (
                <Textarea {...field} value={(field.value as any) ?? ''} placeholder={f.placeholder} />
              ) : (
                <Input
                  {...field}
                  value={(field.value as any) ?? ''}
                  type={
                    f.type === 'number'
                      ? 'number'
                      : f.type === 'date'
                        ? 'date'
                        : f.type === 'email'
                          ? 'email'
                          : f.type === 'password'
                            ? 'password'
                            : 'text'
                  }
                  placeholder={f.placeholder}
                />
              )}
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    );
  };

  return (
    <PageShell
      title={title}
      subtitle={subtitle}
      actions={
        config.actions ?? (
          <Button onClick={openCreate}>
            <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建
          </Button>
        )
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72 max-w-full">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
            strokeWidth={1.5}
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') load(1);
            }}
            placeholder="输入名称 / 电话 / 单号搜索，回车确认"
            className="h-9 bg-surface pl-8"
          />
        </div>
        {search && (
          <ActionLink
            onClick={() => {
              setSearch('');
              load(1, '');
            }}
          >
            清空筛选
          </ActionLink>
        )}
      </div>

      <DataTable
        columns={[...columns, actionColumn]}
        data={data}
        rowKey={rowKey}
        loading={loading}
        pagination={pagination}
        onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
      />

      <Drawer
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editing ? `编辑${title}` : `新建${title}`}
        description={subtitle}
        width={config.drawerWidth || 480}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={form.handleSubmit(onSubmit)}>
              {editing ? '保存' : '创建'}
            </Button>
          </div>
        }
      >
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
            {groupedFields.map((g) => (
              <FormGroup key={g.title} title={g.title}>
                <div className="grid grid-cols-2 gap-3">{g.fields.map((n) => renderField(n))}</div>
              </FormGroup>
            ))}
          </form>
        </Form>
      </Drawer>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除</AlertDialogTitle>
            <AlertDialogDescription>
              确定要删除「
              {deleting && (config.deleteLabelField ? deleting[config.deleteLabelField] : rowKey(deleting))}
              」吗？此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-bad text-surface hover:bg-bad">
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
