'use client';

import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/auth';
import { StatusTag } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Lock } from 'lucide-react';

const ROLE_LABEL: Record<string, string> = {
  owner: '管理员',
  finance: '财务',
  warehouse: '仓库',
  business: '业务',
};

/** 无权限提示：解释原因而不是让人以为系统故障 */
export default function ForbiddenPage() {
  const router = useRouter();
  const current = useAuthStore((s) => s.current);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-[480px] text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-card border border-line-strong text-ink-3">
          <Lock className="h-5 w-5" strokeWidth={1.5} />
        </div>
        <h1 className="text-cn-section font-semibold text-ink">没有访问该页面的权限</h1>
        <p className="mt-2 text-cn-sm text-ink-2">
          当前账号未开通此模块，页面本身没有故障。若确需查看，请联系管理员调整角色或单独授权。
        </p>
        <div className="mt-4 flex items-center justify-center gap-2 text-cn-xs text-ink-3">
          <span>当前角色</span>
          <StatusTag tone="neutral">{ROLE_LABEL[current?.role || ''] || current?.role || '未知'}</StatusTag>
        </div>
        <p className="mt-3 text-cn-xs text-ink-3">
          管理员可在「员工管理」中按模块授予权限，权限变更后重新登录即时生效。
        </p>
        <div className="mt-6 flex items-center justify-center gap-2">
          <Button onClick={() => router.push('/')}>返回经营概览</Button>
          <Button variant="outline" onClick={() => router.back()}>
            返回上一页
          </Button>
        </div>
      </div>
    </div>
  );
}
