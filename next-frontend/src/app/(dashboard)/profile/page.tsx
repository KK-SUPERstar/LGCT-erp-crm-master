'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { http } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { PageShell, SectionCard, FormGroup, KeyValue } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const ROLE_LABELS: Record<string, string> = {
  owner: '管理员',
  business: '业务员',
  finance: '财务',
  warehouse: '仓库',
};

export default function ProfilePage() {
  const current = useAuthStore((s) => s.current);
  const setCurrent = useAuthStore((s) => s.setCurrent);

  const [name, setName] = useState(current?.name || '');
  const [email, setEmail] = useState(current?.email || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  if (!current) return null;

  const initials = (current.name || current.email || '?').slice(0, 1).toUpperCase();

  const saveProfile = async () => {
    if (!name.trim()) return toast.warning('请输入姓名');
    setSavingProfile(true);
    try {
      const res = await http.patch('admin/profile/update', { name: name.trim(), email: email.trim() });
      const updated = res.data?.result;
      setCurrent({
        ...current,
        ...(updated && typeof updated === 'object'
          ? { name: updated.name ?? name.trim(), email: updated.email ?? email.trim() }
          : { name: name.trim(), email: email.trim() }),
      });
      toast.success('资料已更新');
    } catch (e: any) {
      toast.error(e?.message || '更新失败');
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async () => {
    if (!currentPassword) return toast.warning('请输入当前密码');
    if (!password || password.length < 6) return toast.warning('新密码至少 6 位');
    if (password !== confirm) return toast.warning('两次输入的密码不一致');
    setSavingPwd(true);
    try {
      await http.patch('admin/profile/password', { currentPassword, password });
      toast.success('密码已修改');
      setCurrentPassword('');
      setPassword('');
      setConfirm('');
    } catch (e: any) {
      toast.error(e?.message || '修改失败');
    } finally {
      setSavingPwd(false);
    }
  };

  return (
    <PageShell title="个人资料" subtitle="管理你的账号信息与密码">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div>
          <SectionCard title="当前账号">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-cn-base font-medium text-brand-on">
                {initials}
              </span>
              <div className="space-y-1">
                <p className="text-cn-base font-medium text-ink">{current.name}</p>
                <p className="text-cn-xs text-ink-3">{current.email}</p>
                <StatusTagInline role={current.role} />
              </div>
            </div>
            <div className="mt-4 divide-y divide-line-subtle">
              <KeyValue label="角色">{ROLE_LABELS[current.role] || current.role}</KeyValue>
              <KeyValue label="登录邮箱">{current.email || '—'}</KeyValue>
            </div>
            <p className="mt-3 text-cn-xs leading-relaxed text-ink-3">
              姓名会出现在单据的开单人、审核人字段；如需调整权限请联系管理员在员工管理中修改。
            </p>
          </SectionCard>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <SectionCard title="编辑资料" hint="修改姓名与邮箱">
            <FormGroup title="基本资料">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-cn-xs text-ink-2">姓名</p>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="姓名" className="h-9 text-cn-sm" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-cn-xs text-ink-2">邮箱</p>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="邮箱"
                    className="h-9 text-cn-sm"
                  />
                </div>
              </div>
            </FormGroup>
            <div className="mt-4 flex justify-end">
              <Button onClick={saveProfile} disabled={savingProfile}>
                {savingProfile ? '保存中…' : '保存资料'}
              </Button>
            </div>
          </SectionCard>

          <SectionCard title="修改密码" hint="输入当前密码与新密码，至少 6 位">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <p className="text-cn-xs text-ink-2">当前密码</p>
                <Input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="当前密码"
                  className="h-9 text-cn-sm"
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-cn-xs text-ink-2">新密码</p>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少 6 位"
                  className="h-9 text-cn-sm"
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-cn-xs text-ink-2">确认新密码</p>
                <Input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="再次输入"
                  className="h-9 text-cn-sm"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <Button onClick={savePassword} disabled={savingPwd}>
                {savingPwd ? '提交中…' : '修改密码'}
              </Button>
            </div>
          </SectionCard>
        </div>
      </div>
    </PageShell>
  );
}

function StatusTagInline({ role }: { role?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-tag border border-line px-1.5 py-0.5 text-cn-xs text-ink-2">
      {ROLE_LABELS[role || ''] || role || '成员'}
    </span>
  );
}
