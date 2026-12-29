'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore, useCan } from '@/store/auth';
import { Sidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';
import { findModuleForPath, isHiddenRoute } from '@/lib/navigation';
import { toast } from 'sonner';

/** 所有角色都可访问的通用页面（个人资料、关于等） */
const PUBLIC_DASHBOARD_PATHS = ['/profile', '/about', '/logout'];

/**
 * 客户端登录 + 页面级模块权限守卫：
 * 挂载后检查登录态与当前路径所属模块，未登录跳登录页，无模块权限跳首页。
 * 防止手输 URL 垂直越权访问其他模块页面。
 */
export function DashboardGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
  const current = useAuthStore((s) => s.current);
  const can = useCan();
  const refreshMe = useAuthStore((s) => s.refreshMe);
  const [ready, setReady] = useState(false);

  // 挂载后先静默刷新权限快照，再用最新权限判断，避免旧快照误判
  useEffect(() => {
    let alive = true;
    (async () => {
      if (useAuthStore.getState().isLoggedIn) {
        await refreshMe();
      }
      if (alive) setReady(true);
    })();
    return () => { alive = false; };
  }, [refreshMe]);

  // 页面级模块权限校验：租户隐藏路由优先拒绝，其次校验「账号权限 ∩ 租户已开通模块」
  const requiredModule = findModuleForPath(pathname);
  const isPublic = PUBLIC_DASHBOARD_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'));
  const hidden = isHiddenRoute(pathname, current?.tenantRuntime?.hiddenRoutes);
  const allowed = isPublic || (!hidden && (!requiredModule || can(requiredModule)));

  useEffect(() => {
    if (!ready) return;
    if (!isLoggedIn) {
      router.replace('/login');
      return;
    }
    if (!allowed) {
      toast.error('当前租户未开通该模块，或当前账号没有访问权限');
      // 统一跳到无权限说明页，解释原因而不是让人以为系统故障
      router.replace('/forbidden');
    }
  }, [ready, isLoggedIn, allowed, router]);

  if (!ready || !isLoggedIn || !allowed) {
    return (
      <div className="flex h-screen items-center justify-center text-muted-foreground">
        加载中…
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden">
      {/* 双层导航：72px 图标轨 + 240px 二级面板 */}
      <aside className="hidden md:flex w-[312px] shrink-0 border-r border-rail-line bg-rail">
        <Sidebar />
      </aside>
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header />
        <main className="flex-1 overflow-auto bg-page">
          <div className="mx-auto w-full max-w-[1600px] px-6 py-6 lg:px-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
