'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuthStore } from '@/store/auth';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { LogOut, User, Settings, Search, Bell, ChevronRight } from 'lucide-react';
import { MobileSidebar } from './sidebar';
import { CommandPalette } from './command-palette';
import { findBreadcrumb } from '@/lib/navigation';
import { http } from '@/lib/api';

/** 顶部工具条：面包屑 + 全局命令面板 + 审批待办铃 + 账号菜单 */
export function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const current = useAuthStore((s) => s.current);
  const logout = useAuthStore((s) => s.logout);

  const [pending, setPending] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const crumbs = findBreadcrumb(pathname);

  // Ctrl/Cmd + K：随时唤起全局命令面板
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 审批待办数：进入页面时刷新一次，失败静默（不打扰主流程）
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await http.get('approval/list', { params: { tab: 'todo' } });
        const n = res.data?.summary?.pending;
        if (alive && typeof n === 'number') setPending(n);
      } catch {
        /* 未登录或无权限时忽略 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [pathname]);

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <>
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface px-4 sm:px-6">
      <MobileSidebar />

      {/* 面包屑：管理后台 / 销售 / 客户 / 客户管理 */}
      <div className="hidden min-w-0 items-center gap-1.5 text-cn-xs text-ink-2 sm:flex">
        <span className="num text-[10px] uppercase tracking-[0.14em] text-ink-3">ADMIN</span>
        {crumbs.map((c, i) => (
          <span key={`${c}-${i}`} className="flex min-w-0 items-center gap-1.5">
            <ChevronRight className="h-3 w-3 text-ink-3" strokeWidth={1.5} />
            <span className={i === crumbs.length - 1 ? 'truncate font-medium text-ink' : 'truncate'}>{c}</span>
          </span>
        ))}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {/* 全局命令面板入口：保留搜索框外观，点击或 Ctrl/Cmd+K 唤起 */}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="hidden h-9 w-[240px] items-center gap-2 rounded-control border border-line bg-page px-2.5 text-left text-cn-xs text-ink-3 transition-colors hover:border-line-strong hover:bg-surface hover:text-ink md:flex xl:w-[300px]"
          aria-label="打开全局命令面板"
        >
          <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
          <span className="min-w-0 flex-1 truncate">搜索或跳转…</span>
          <kbd className="num shrink-0 rounded-tag border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-3">
            Ctrl K
          </kbd>
        </button>

        {/* 审批待办铃 */}
        <Link
          href="/approvals"
          aria-label="审批待办"
          className="relative rounded-control border border-line p-2 text-ink-2 transition-colors hover:border-line-strong hover:bg-raised hover:text-ink"
        >
          <Bell className="h-4 w-4" strokeWidth={1.5} />
          {pending > 0 && (
            <span className="num absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-[10px] font-semibold text-surface">
              {pending > 99 ? '99+' : pending}
            </span>
          )}
        </Link>

        {current && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-2">
                <Avatar className="h-7 w-7">
                  <AvatarFallback className="bg-brand-bg text-cn-sm font-semibold text-brand-strong">
                    {current.name?.charAt(0) || 'U'}
                  </AvatarFallback>
                </Avatar>
                <span className="hidden text-cn-sm sm:inline">{current.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                <div className="text-cn-base text-ink">{current.name}</div>
                <div className="text-cn-xs font-normal text-ink-3">
                  {current.role} · {current.email}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push('/profile')}>
                <User className="mr-2 h-4 w-4" strokeWidth={1.5} /> 个人资料
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => router.push('/settings')}>
                <Settings className="mr-2 h-4 w-4" strokeWidth={1.5} /> 设置
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleLogout} className="text-bad focus:text-bad">
                <LogOut className="mr-2 h-4 w-4" strokeWidth={1.5} /> 退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
    <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </>
  );
}
