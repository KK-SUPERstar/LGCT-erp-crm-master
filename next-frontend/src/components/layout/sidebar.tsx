'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { NAV_ITEMS, isHiddenRoute, type NavItem } from '@/lib/navigation';
import { useAuthStore, useCan } from '@/store/auth';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { LogOut, Menu, X, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/** 判断某个导航项（含子树）是否包含当前路径 */
function containsPath(item: NavItem, pathname: string): boolean {
  if (item.href === pathname) return true;
  if (item.href && pathname.startsWith(item.href + '/')) return true;
  return (item.children || []).some((c) => containsPath(c, pathname));
}

/** 根据当前路径定位所属顶层模块 */
function locateModule(pathname: string, visible: NavItem[]): string {
  for (const item of visible) {
    if (containsPath(item, pathname)) return item.title;
  }
  return visible[0]?.title || '';
}

/** 收集一棵导航树里所有链接，用于计算「最长前缀匹配」 */
function collectHrefs(items: NavItem[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.href) out.push(item.href);
    if (item.children?.length) out.push(...collectHrefs(item.children));
  }
  return out;
}

/** 当前路径命中的最具体链接：/pos/transactions 只应激活 /pos/transactions，而不是 /pos */
function bestMatch(pathname: string, hrefs: string[]): string {
  let best = '';
  for (const href of hrefs) {
    if (pathname === href || pathname.startsWith(href + '/')) {
      if (href.length > best.length) best = href;
    }
  }
  return best;
}

/** Panel 里的叶子链接 */
function LeafLink({
  item,
  activeHref,
  onNavigate,
  nested,
}: {
  item: NavItem;
  activeHref: string;
  onNavigate?: () => void;
  nested?: boolean;
}) {
  if (!item.href) return null;
  const active = item.href === activeHref;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        'flex items-center gap-2 rounded-control text-cn-base transition-colors',
        nested ? 'py-2 pl-4 pr-2' : 'px-3 py-2',
        active
          ? 'bg-brand text-brand-on font-medium'
          : 'text-rail-ink-2 hover:bg-panel hover:text-rail-ink'
      )}
    >
      <span className={cn('w-3 shrink-0 flex justify-center', !active && 'invisible')}>
        <ChevronRight className="h-3 w-3" strokeWidth={1.5} />
      </span>
      <span className="truncate">{item.title}</span>
    </Link>
  );
}

/** 二级面板 */
function NavPanel({
  module,
  pathname,
  onNavigate,
}: {
  module?: NavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  if (!module) return null;

  const activeHref = bestMatch(pathname, collectHrefs([module]));

  if (!module.children?.length) {
    return (
      <div className="p-3">
        <LeafLink item={module} activeHref={activeHref} onNavigate={onNavigate} />
      </div>
    );
  }

  return (
    <div className="space-y-4 p-3">
      {module.children.map((group) => {
        if (group.href) {
          return <LeafLink key={group.title} item={group} activeHref={activeHref} onNavigate={onNavigate} />;
        }
        if (group.children?.length) {
          return (
            <div key={group.title} className="space-y-1">
              <div className="px-3 pb-0.5 pt-1 text-cn-xs text-rail-muted">{group.title}</div>
              {group.children.map((leaf) => (
                <LeafLink
                  key={leaf.title}
                  item={leaf}
                  activeHref={activeHref}
                  onNavigate={onNavigate}
                  nested
                />
              ))}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

/** 72px 图标轨 */
function NavRail({
  visible,
  activeKey,
  onSwitch,
  onLogout,
}: {
  visible: NavItem[];
  activeKey: string;
  onSwitch: (item: NavItem) => void;
  onLogout: () => void;
}) {
  return (
    <div className="rail-grid flex h-full w-[88px] shrink-0 flex-col items-center border-r border-rail-line bg-rail">
      <div className="flex h-14 w-full items-center justify-center border-b border-rail-line">
        <span className="flex h-9 w-9 items-center justify-center rounded-control bg-brand text-cn-base font-semibold text-brand-on">
          E
        </span>
      </div>
      <div className="w-full flex-1 space-y-1 overflow-y-auto py-2">
        {visible.map((item) => {
          const Icon = item.icon;
          const active = item.title === activeKey;
          return (
            <button
              key={item.title}
              type="button"
              title={item.title}
              onClick={() => onSwitch(item)}
              className={cn(
                'group relative mx-auto flex h-12 w-full flex-col items-center justify-center gap-0.5 rounded-control text-[11px] transition-colors',
                active
                  ? 'bg-panel text-rail-ink font-medium'
                  : 'text-rail-muted hover:bg-panel hover:text-rail-ink'
              )}
            >
              {active && (
                <span className="absolute left-0 top-2 h-8 w-[3px] rounded-r-tag bg-brand-rail" />
              )}
              {Icon && <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} />}
              <span className="max-w-[82px] truncate px-0.5">{item.title}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        title="退出登录"
        onClick={onLogout}
        className="mb-2 flex h-11 w-11 items-center justify-center rounded-control text-rail-muted transition-colors hover:bg-bad-bg hover:text-bad"
      >
        <LogOut className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** 按账号权限 + 租户隐藏路由递归过滤导航树 */
function filterNavItems(
  items: NavItem[],
  can: (mod: string) => boolean,
  hiddenRoutes: string[]
): NavItem[] {
  const out: NavItem[] = [];
  for (const item of items) {
    if (item.module && !can(item.module)) continue;
    if (item.href && isHiddenRoute(item.href, hiddenRoutes)) continue;
    if (item.children) {
      const children = filterNavItems(item.children, can, hiddenRoutes);
      if (!children.length && !item.href) continue;
      out.push({ ...item, children });
    } else {
      out.push(item);
    }
  }
  return out;
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const can = useCan();
  const pathname = usePathname();
  const router = useRouter();
  const current = useAuthStore((s) => s.current);
  const logout = useAuthStore((s) => s.logout);
  const hiddenRoutes = current?.tenantRuntime?.hiddenRoutes || [];

  const visible = useMemo(
    () => filterNavItems(NAV_ITEMS, can, hiddenRoutes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [can, hiddenRoutes.join('|')]
  );

  const [activeKey, setActiveKey] = useState<string>(() => locateModule(pathname, visible));

  useEffect(() => {
    setActiveKey(locateModule(pathname, visible));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, visible]);

  const activeModule = visible.find((i) => i.title === activeKey) || visible[0];

  const handleSwitch = (item: NavItem) => {
    setActiveKey(item.title);
    if (!item.children?.length && item.href) {
      router.push(item.href);
      onNavigate?.();
    }
  };

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <div className="flex h-full">
      <NavRail visible={visible} activeKey={activeKey} onSwitch={handleSwitch} onLogout={handleLogout} />
      <div className="flex w-[240px] shrink-0 flex-col border-r border-rail-line bg-panel">
        <div className="flex h-14 items-center border-b border-rail-line px-4">
          <span className="mr-2 h-1.5 w-1.5 shrink-0 bg-brand-rail" aria-hidden />
          <span className="truncate text-cn-lg font-medium text-rail-ink">{activeKey}</span>
        </div>
        <ScrollArea className="flex-1">
          <NavPanel module={activeModule} pathname={pathname} onNavigate={onNavigate} />
        </ScrollArea>
        {current && (
          <div className="border-t border-rail-line px-4 py-3">
            <div className="truncate text-cn-sm font-medium text-rail-ink">{current.name}</div>
            <div className="truncate text-cn-xs text-rail-muted">{current.role}</div>
          </div>
        )}
      </div>
    </div>
  );
}

/** 移动端抽屉：同样提供 Rail + Panel */
export function MobileSidebar() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setOpen(true)}>
        <Menu className="h-4 w-4" strokeWidth={1.5} />
      </Button>
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-ink/60" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-0 h-full w-full max-w-[312px] bg-panel shadow-lg">
            <div className="absolute right-2 top-2 z-10">
              <Button variant="ghost" size="icon" className="text-rail-ink-2 hover:bg-panel" onClick={() => setOpen(false)}>
                <X className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            </div>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
