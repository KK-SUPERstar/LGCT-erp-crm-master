'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useCanAction } from '@/store/auth';

/**
 * 页面级守卫 hook：无动作权限时跳走并返回 false。
 * 用法：const allowed = useRequireAction('approve'); if (!allowed) return null;
 */
export function useRequireAction(action = 'approve'): boolean {
  const canAction = useCanAction();
  const router = useRouter();
  const allowed = canAction(action);

  useEffect(() => {
    if (!allowed) {
      toast.error('当前角色没有审核权限');
      router.replace('/');
    }
  }, [allowed, router]);

  return allowed;
}

/**
 * 动作级权限守卫：审核类页面用它包一层。
 * 没有 approve 动作权限时（如销售角色），直接跳走，不渲染页面内容。
 * 这是前端体验层；真正的安全边界在后端路由的 requireAction。
 */
export function ActionGuard({
  action = 'approve',
  children,
}: {
  action?: string;
  children: React.ReactNode;
}) {
  const canAction = useCanAction();
  const router = useRouter();
  const allowed = canAction(action);

  useEffect(() => {
    if (!allowed) {
      toast.error('当前角色没有审核权限');
      router.replace('/');
    }
  }, [allowed, router]);

  if (!allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-cn-sm text-ink-3">
        正在返回…
      </div>
    );
  }
  return <>{children}</>;
}
