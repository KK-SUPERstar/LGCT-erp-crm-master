'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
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
import { findBreadcrumb } from '@/lib/navigation';
import { http } from '@/lib/api';

interface Hit {
  label: string;
  hint: string;
  href: string;
}

/** 顶部工具条：面包屑 + 全局搜索 + 审批待办铃 + 账号菜单 */
export function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const current = useAuthStore((s) => s.current);
  const logout = useAuthStore((s) => s.logout);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [pending, setPending] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);

  const crumbs = findBreadcrumb(pathname);

  useEffect(() => {
    setQuery('');
    setHits([]);
  }, [pathname]);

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

  // 全局搜索：客户 / 销售单 / 商品，输入 200ms 防抖
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const [clients, sales, products] = await Promise.all([
          http.get('client/list', { params: { q, items: 4 } }).catch(() => null),
          http.get('sale/list', { params: { q, items: 3 } }).catch(() => null),
          http.get('product/list', { params: { q, items: 3 } }).catch(() => null),
        ]);
        const list: Hit[] = [];
        (clients?.data?.result || []).forEach((c: any) =>
          list.push({ label: c.name, hint: '客户', href: `/customer/${c._id}` })
        );
        (sales?.data?.result || []).forEach((s: any) =>
          list.push({ label: `SO-${s.number}`, hint: '销售单', href: `/sale/print/${s._id}` })
        );
        (products?.data?.result || []).forEach((p: any) =>
          list.push({ label: p.name, hint: '商品', href: `/product` })
        );
        if (alive) setHits(list);
      } finally {
        if (alive) setSearching(false);
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) setQuery('');
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur sm:px-6">
      <MobileSidebar />

      {/* 面包屑：管理后台 / 销售 / 客户 / 客户管理 */}
      <div className="hidden min-w-0 items-center gap-1.5 text-cn-xs text-ink-2 sm:flex">
        <span className="text-ink-3">管理后台</span>
        {crumbs.map((c, i) => (
          <span key={`${c}-${i}`} className="flex min-w-0 items-center gap-1.5">
            <ChevronRight className="h-3 w-3 text-ink-3" strokeWidth={1.5} />
            <span className={i === crumbs.length - 1 ? 'truncate font-medium text-ink' : 'truncate'}>{c}</span>
          </span>
        ))}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {/* 全局搜索 */}
        <div className="relative hidden md:block" ref={searchRef}>
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
            strokeWidth={1.5}
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索客户、订单、商品"
            className="h-8 w-[220px] rounded-control border border-line bg-raised pl-8 pr-3 text-cn-xs text-ink placeholder:text-ink-3 focus:border-brand focus:bg-surface focus:outline-none xl:w-[260px]"
          />
          {query.trim() && (
            <div className="absolute right-0 top-10 z-40 w-[320px] overflow-hidden rounded-card border border-line bg-surface shadow-popover">
              {hits.length === 0 ? (
                <p className="px-3 py-4 text-cn-xs text-ink-2">{searching ? '搜索中…' : '没有匹配结果'}</p>
              ) : (
                <ul className="scroll-thin max-h-[320px] overflow-y-auto">
                  {hits.map((h) => (
                    <li key={`${h.hint}-${h.label}-${h.href}`}>
                      <button
                        type="button"
                        onClick={() => {
                          router.push(h.href);
                          setQuery('');
                        }}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-raised"
                      >
                        <span className="truncate text-cn-sm text-ink">{h.label}</span>
                        <span className="shrink-0 text-cn-xs text-ink-3">{h.hint}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* 审批待办铃 */}
        <Link
          href="/approvals"
          aria-label="审批待办"
          className="relative rounded-control border border-line p-1.5 text-ink-2 transition-colors hover:bg-raised hover:text-ink"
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
                  <AvatarFallback className="bg-brand-bg text-cn-sm font-medium text-brand-strong">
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
  );
}
