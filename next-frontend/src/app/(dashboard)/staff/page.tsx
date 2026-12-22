'use client';

import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { MODULES, ACTIONS } from '@/store/auth';
import { DataTable, type Column } from '@/components/data-table';
import { PageShell, SectionCard, MetricCard } from '@/components/kit';
import { StatusTag, ActionLink } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Plus, Pencil, Trash2, KeyRound } from 'lucide-react';

const ROLE_LABELS: Record<string, string> = {
  business: '业务员',
  finance: '财务',
  warehouse: '仓库',
};

const MODULE_LABELS: Record<string, string> = {
  dashboard: '仪表盘',
  customer: '客户',
  invoice: '发票',
  sale: '销售',
  finance: '财务',
  product: '商品',
  inventory: '库存',
  purchase: '采购',
  settings: '设置',
  staff: '员工',
  approve: '单据审核',
};

const schema = z.object({
  name: z.string().min(1, '请输入姓名'),
  password: z.string().optional(),
  role: z.enum(['business', 'finance', 'warehouse']),
  enabled: z.boolean(),
  permissionMode: z.enum(['role', 'all', 'custom']),
  permissions: z.array(z.string()),
});

type FormValues = z.infer<typeof schema>;

const DEFAULT_VALUES: FormValues = {
  name: '',
  password: '',
  role: 'business',
  enabled: true,
  permissionMode: 'role',
  permissions: [],
};

export default function StaffPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, count: 0, size: 10 });
  const [editing, setEditing] = useState<any | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [resetting, setResetting] = useState<any | null>(null);
  const [resetPwd, setResetPwd] = useState('');
  const [saving, setSaving] = useState(false);
  const [resettingPwd, setResettingPwd] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const res = await http.get('admin/staff/list', { params: { page, items: 10 } });
      const body = res.data;
      if (body.success) {
        setData(body.result || []);
        if (body.pagination) {
          setPagination((p) => ({ ...p, count: body.pagination.count }));
        }
      }
    } catch (e: any) {
      toast.error(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(pagination.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagination.page]);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: DEFAULT_VALUES,
  });
  const watchedMode = form.watch('permissionMode');

  const openCreate = () => {
    setEditing(null);
    form.reset(DEFAULT_VALUES);
    setFormOpen(true);
  };

  const openEdit = (row: any) => {
    setEditing(row);
    form.reset({
      name: row.name || '',
      password: '',
      role: ['business', 'finance', 'warehouse'].includes(row.role)
        ? row.role
        : 'business',
      enabled: row.enabled !== false,
      permissionMode: ['role', 'all', 'custom'].includes(row.permissionMode) ? row.permissionMode : 'role',
      permissions: Array.isArray(row.permissions) ? row.permissions : [],
    });
    setFormOpen(true);
  };

  const onSubmit = async (values: FormValues) => {
    if (!editing && !values.password) {
      toast.warning('请输入密码');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: values.name,
        role: values.role,
        enabled: values.enabled,
        permissionMode: values.permissionMode,
        permissions: values.permissions,
        ...(values.password ? { password: values.password } : {}),
      };
      if (editing) {
        await http.patch(`admin/staff/update/${editing._id}`, payload);
        toast.success('已保存，该员工需重新登录权限才会生效');
      } else {
        await http.post('admin/staff/create', payload);
        toast.success('创建成功，员工登录后按新权限生效');
      }
      setFormOpen(false);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '提交失败');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await http.delete(`admin/staff/remove/${deleting._id}`);
      toast.success('删除成功');
      setDeleting(null);
      load(pagination.page);
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    }
  };

  const submitResetPwd = async () => {
    if (!resetting) return;
    if (!resetPwd || resetPwd.length < 6) {
      toast.warning('密码至少 6 位');
      return;
    }
    setResettingPwd(true);
    try {
      await http.patch(`admin/staff/password/${resetting._id}`, { password: resetPwd });
      toast.success('密码已重置');
      setResetting(null);
      setResetPwd('');
    } catch (e: any) {
      toast.error(e?.message || '重置失败');
    } finally {
      setResettingPwd(false);
    }
  };

  const columns: Column[] = [
    { key: 'name', title: '姓名' },
    {
      key: 'role',
      title: '角色',
      render: (r) => ROLE_LABELS[r.role] || r.role || '-',
    },
    {
      key: 'enabled',
      title: '启用状态',
      render: (r) =>
        r.enabled === false ? <StatusTag tone="neutral">已停用</StatusTag> : <StatusTag tone="ok">启用</StatusTag>,
    },
    {
      key: 'permissions',
      title: '模块权限',
      render: (r) => {
        const list = Array.isArray(r.permissions) ? r.permissions : [];
        const mode = r.permissionMode || 'role';
        if (mode === 'all') return <span className="text-ink-3">全部模块</span>;
        if (mode === 'role' || !list.length) {
          return <span className="text-ink-3">按角色（{ROLE_LABELS[r.role] || r.role}）</span>;
        }
        return (
          <span className="text-ink-3">
            {list.map((m: string) => MODULE_LABELS[m] || m).join('、')}
          </span>
        );
      },
    },
    {
      key: '_actions',
      title: '操作',
      className: 'text-right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <ActionLink onClick={() => openEdit(r)}>编辑</ActionLink>
          <ActionLink
            onClick={() => {
              setResetting(r);
              setResetPwd('');
            }}
          >
            重置密码
          </ActionLink>
          <ActionLink onClick={() => setDeleting(r)} tone="danger">
            删除
          </ActionLink>
        </div>
      ),
    },
  ];

  const enabledCount = data.filter((r) => r.enabled !== false).length;
  const disabledCount = data.length - enabledCount;

  return (
    <PageShell
      title="员工管理"
      subtitle="账号、角色与模块权限；停用后即刻失去登录能力"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" strokeWidth={1.5} /> 新建员工
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="员工总数" value={pagination.count} unit="人" tone="accent" />
        <MetricCard label="启用中" value={enabledCount} unit="人" />
        <MetricCard label="已停用" value={disabledCount} unit="人" />
      </div>

      <div className="mt-4">
        <SectionCard padding={false}>
          <DataTable
            columns={columns}
            data={data}
            rowKey={(r) => r._id}
            loading={loading}
            pagination={pagination}
            onPageChange={(p) => setPagination((prev) => ({ ...prev, page: p }))}
          />
        </SectionCard>
      </div>

      {/* 新建/编辑弹窗 */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑员工' : '新建员工'}</DialogTitle>
            <DialogDescription />
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>姓名 *</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="请输入姓名" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{editing ? '密码（留空则不修改）' : '密码 *'}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type="password"
                        placeholder={editing ? '留空则不修改' : '请输入密码'}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="role"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>角色</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="business">业务员</SelectItem>
                          <SelectItem value="finance">财务</SelectItem>
                          <SelectItem value="warehouse">仓库</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="permissionMode"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>权限模式</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="role">按角色默认</SelectItem>
                          <SelectItem value="all">全部模块</SelectItem>
                          <SelectItem value="custom">自定义模块</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="enabled"
                render={({ field }) => (
                  <FormItem className="flex items-center justify-between rounded-control border p-3">
                    <FormLabel className="mb-0">启用账号</FormLabel>
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </FormItem>
                )}
              />

              {watchedMode === 'custom' && (
              <FormField
                control={form.control}
                name="permissions"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>模块权限</FormLabel>
                    <div className="grid grid-cols-2 gap-2 rounded-control border p-3">
                      {MODULES.map((m) => (
                        <label key={m} className="flex items-center gap-2 text-cn-sm">
                          <Checkbox
                            checked={field.value.includes(m)}
                            onCheckedChange={(c) => {
                              const next = c
                                ? [...field.value, m]
                                : field.value.filter((x) => x !== m);
                              field.onChange(next);
                            }}
                          />
                          {MODULE_LABELS[m] || m}
                        </label>
                      ))}
                    </div>
                    {/* 动作权限：与模块正交，需显式授予 */}
                    <FormLabel className="mt-3">动作权限</FormLabel>
                    <div className="rounded-control border p-3">
                      {ACTIONS.map((a) => (
                        <label key={a} className="flex items-center gap-2 text-cn-sm">
                          <Checkbox
                            checked={field.value.includes(a)}
                            onCheckedChange={(c) => {
                              const next = c
                                ? [...field.value, a]
                                : field.value.filter((x) => x !== a);
                              field.onChange(next);
                            }}
                          />
                          单据审核
                        </label>
                      ))}
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
              )}
              {watchedMode !== 'custom' && (
                <p className="rounded-control bg-raised px-3 py-2 text-cn-xs text-ink-3">
                  {watchedMode === 'all'
                    ? '该员工可访问全部业务模块（设置与员工管理除外）'
                    : `权限按「${ROLE_LABELS[form.getValues('role')] || form.getValues('role')}」角色默认分配，如需单独指定请选「自定义模块」`}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                  取消
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? '保存中…' : '保存'}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* 重置密码弹窗 */}
      <Dialog open={!!resetting} onOpenChange={(o) => !o && setResetting(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>重置密码</DialogTitle>
            <DialogDescription>为 {resetting?.name} 设置新密码</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>新密码</Label>
              <Input
                type="password"
                value={resetPwd}
                onChange={(e) => setResetPwd(e.target.value)}
                placeholder="至少 6 位"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setResetting(null)}>
                取消
              </Button>
              <Button onClick={submitResetPwd} disabled={resettingPwd}>
                {resettingPwd ? '提交中…' : '确认重置'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 删除确认 */}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除</AlertDialogTitle>
            <AlertDialogDescription>
              确定要删除员工「{deleting?.name}」吗？此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-bad text-ink"
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
