'use client';

import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useRouter } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { NAV_ITEMS, type NavItem } from '@/lib/navigation';
import { useCan } from '@/store/auth';
import { http } from '@/lib/api';
import {
  ArrowRight,
  Boxes,
  Building2,
  ClipboardCheck,
  ClipboardList,
  CornerDownLeft,
  FilePlus2,
  Package,
  Plus,
  ReceiptText,
  Search,
  ShoppingCart,
  Truck,
  User,
  Wallet,
} from 'lucide-react';

type CommandItem = {
  id: string;
  title: string;
  hint?: string;
  category: string;
  href: string;
  keywords?: string;
  module?: string;
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
};

function cleanNumber(value: unknown) {
  return String(value ?? '').replace(/\.0+$/, '');
}

function flattenNav(items: NavItem[], can: (m: string) => boolean, trail: string[] = []): CommandItem[] {
  const out: CommandItem[] = [];
  for (const item of items) {
    if (item.module && !can(item.module)) continue;
    if (item.href) {
      out.push({
        id: `page:${item.href}`,
        title: item.title,
        hint: trail.join(' / '),
        category: '页面',
        href: item.href,
        keywords: `${item.title} ${trail.join(' ')}`,
      });
    }
    if (item.children?.length) {
      out.push(...flattenNav(item.children, can, [...trail, item.title]));
    }
  }
  return out;
}

const ACTIONS: CommandItem[] = [
  {
    id: 'action:sale-create',
    title: '新建销售订单',
    hint: '开单并提交财务审核',
    category: '快捷动作',
    href: '/sale/create',
    keywords: '新建 销售 开单 订单 sale create',
    module: 'sale',
    icon: Plus,
  },
  {
    id: 'action:purchase-create',
    title: '新增采购入库单',
    hint: '向供应商下单，收货后入库',
    category: '快捷动作',
    href: '/purchase/create',
    keywords: '采购 入库 新建 新建采购 新增采购 采购入库单 purchase create',
    module: 'purchase',
    icon: FilePlus2,
  },
  {
    id: 'action:product-create',
    title: '新建商品',
    hint: '录入条码、成本价与零售价',
    category: '快捷动作',
    href: '/product?create=1',
    keywords: '商品 新建 product create',
    module: 'purchase',
    icon: Package,
  },
  {
    id: 'action:inventory-sheet',
    title: '库存盘点 / 批量导入',
    hint: '扫码批量入出库',
    category: '快捷动作',
    href: '/inventory/sheet',
    keywords: '库存 盘点 扫码 导入 inventory sheet',
    module: 'inventory',
    icon: Boxes,
  },
  {
    id: 'action:approvals',
    title: '处理待审批单据',
    hint: '集中审批价格、采购与退货',
    category: '快捷动作',
    href: '/approvals',
    keywords: '审批 待办 approval',
    module: 'dashboard',
    icon: ClipboardCheck,
  },
  {
    id: 'action:delivery',
    title: '待发货销售单',
    hint: '核对库存并确认出库',
    category: '快捷动作',
    href: '/sale-delivery?tab=todo',
    keywords: '发货 出库 销售 delivery',
    module: 'inventory',
    icon: Truck,
  },
  {
    id: 'action:receivable',
    title: '应收台账',
    hint: '查看未收余额与逾期',
    category: '快捷动作',
    href: '/receivable',
    keywords: '应收 收款 逾期 receivable',
    module: 'finance',
    icon: Wallet,
  },
  {
    id: 'action:audit',
    title: '商品改价审核',
    hint: '核对原价与新价差额',
    category: '快捷动作',
    href: '/finance/product-audit',
    keywords: '改价 审核 价格 audit',
    module: 'finance',
    icon: ReceiptText,
  },
];

const ICON_BY_CATEGORY: Record<string, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  客户: User,
  销售单: ShoppingCart,
  商品: Package,
  供应商: Building2,
  采购单: ClipboardList,
  发票: ReceiptText,
  页面: ArrowRight,
};

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const can = useCan();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<CommandItem[]>([]);
  const [searching, setSearching] = useState(false);

  const staticItems = useMemo(() => {
    const pages = flattenNav(NAV_ITEMS, can);
    const actions = ACTIONS.filter((item) => !item.module || can(item.module));
    const seen = new Set<string>();
    return [...actions, ...pages].filter((item) => {
      const key = `${item.category}:${item.href}:${item.title}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [can]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setRemote([]);
    setActive(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onOpenChange]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setRemote([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        // 销售单号在库里存的是 331.0000，界面显示 SO-331；带前缀搜索时去掉前缀再查
        const saleQ = q.replace(/^so[\s-]*/i, '').trim() || q;
        const [clients, sales, products, suppliers, purchases, invoices] = await Promise.all([
          http.get('client/list', { params: { q, items: 4 } }).catch(() => null),
          http.get('sale/list', { params: { q: saleQ, items: 4 } }).catch(() => null),
          http.get('product/list', { params: { q, items: 4 } }).catch(() => null),
          http.get('supplier/list', { params: { q, items: 3 } }).catch(() => null),
          http.get('purchase/list', { params: { q, items: 3 } }).catch(() => null),
          http.get('invoice/list', { params: { q, items: 3 } }).catch(() => null),
        ]);
        if (!alive) return;
        const list: CommandItem[] = [];
        (clients?.data?.result || []).forEach((c: any) =>
          list.push({
            id: `client:${c._id}`,
            title: c.name || '未命名客户',
            hint: c.phone || c.email || '客户档案',
            category: '客户',
            href: `/customer/${c._id}`,
            icon: User,
          })
        );
        (sales?.data?.result || []).forEach((s: any) =>
          list.push({
            id: `sale:${s._id}`,
            title: `SO-${cleanNumber(s.number)}`,
            hint: `${s.client?.name || '—'} · ¥${Number(s.totalAmount || 0).toFixed(2)}`,
            category: '销售单',
            href: `/sale/print/${s._id}`,
            icon: ShoppingCart,
          })
        );
        (products?.data?.result || []).forEach((p: any) =>
          list.push({
            id: `product:${p._id}`,
            title: p.name,
            hint: `${p.barcode || '无条码'} · 库存 ${Number(p.stock || 0)}`,
            category: '商品',
            href: `/product?focus=${p._id}`,
            icon: Package,
          })
        );
        (suppliers?.data?.result || []).forEach((s: any) =>
          list.push({
            id: `supplier:${s._id}`,
            title: s.name || '未命名供应商',
            hint: [s.code, s.contact, s.phone].filter(Boolean).join(' · ') || '供应商档案',
            category: '供应商',
            href: `/supplier?focus=${s._id}`,
            icon: Building2,
          })
        );
        (purchases?.data?.result || []).forEach((p: any) =>
          list.push({
            id: `purchase:${p._id}`,
            title: `采购单 #${cleanNumber(p.number)}`,
            hint: `${p.supplier?.name || '—'} · ¥${Number(p.totalAmount || 0).toFixed(2)}`,
            category: '采购单',
            href: `/purchase/orders?q=${encodeURIComponent(cleanNumber(p.number))}`,
            icon: ClipboardList,
          })
        );
        (invoices?.data?.result || []).forEach((i: any) =>
          list.push({
            id: `invoice:${i._id}`,
            title: `发票 ${i.number || ''}`.trim(),
            hint: `${i.client?.name || '—'} · ¥${Number(i.total || 0).toFixed(2)}`,
            category: '发票',
            href: `/invoice/read/${i._id}`,
            icon: ReceiptText,
          })
        );
        setRemote(list);
      } finally {
        if (alive) setSearching(false);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const local = q
      ? staticItems.filter((i) =>
          `${i.title} ${i.hint || ''} ${i.keywords || ''}`.toLowerCase().includes(q)
        )
      : staticItems.filter((i) => i.category === '快捷动作');
    return [...local, ...remote];
  }, [query, staticItems, remote]);

  useEffect(() => {
    setActive(0);
  }, [query, remote.length]);

  useEffect(() => {
    if (!open) return;
    const node = document.getElementById(`command-item-${active}`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const run = (item?: CommandItem) => {
    if (!item) return;
    onOpenChange(false);
    router.push(item.href);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-ink/25 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局命令"
        className="absolute left-1/2 top-[12vh] w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-card border border-line-strong bg-surface shadow-popover"
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 shrink-0 text-ink-3" strokeWidth={1.5} />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((v) => Math.min(items.length - 1, v + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((v) => Math.max(0, v - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(items[active]);
              }
            }}
            placeholder="搜索页面、动作、客户、单号或商品…"
            className="h-14 border-0 bg-transparent px-0 text-cn-base shadow-none focus-visible:ring-0"
          />
          <kbd className="num shrink-0 rounded-tag border border-line bg-raised px-1.5 py-0.5 text-[10px] text-ink-3">
            ESC
          </kbd>
        </div>

        <div className="scroll-thin max-h-[58vh] min-h-[220px] overflow-y-auto py-1">
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-cn-sm text-ink-3">
              {searching ? '搜索中…' : `没有匹配「${query.trim()}」的结果`}
            </div>
          ) : (
            <ul>
              {items.map((item, index) => {
                const Icon = item.icon || ICON_BY_CATEGORY[item.category] || ArrowRight;
                const selected = index === active;
                return (
                  <li key={item.id}>
                    <button
                      id={`command-item-${index}`}
                      type="button"
                      onMouseEnter={() => setActive(index)}
                      onClick={() => run(item)}
                      className={
                        'flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ' +
                        (selected ? 'bg-brand-bg' : 'hover:bg-raised')
                      }
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-ink-2">
                        <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-cn-sm text-ink">{item.title}</span>
                          {item.hint && <span className="truncate text-cn-xs text-ink-3">{item.hint}</span>}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-tag border border-line px-1.5 py-0.5 text-[10px] text-ink-3">
                        {item.category}
                      </span>
                      {selected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-brand" strokeWidth={1.5} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-page px-4 py-2 text-[10px] text-ink-3">
          <span className="flex items-center gap-3">
            <span><kbd className="num rounded-tag border border-line bg-surface px-1">↑↓</kbd> 选择</span>
            <span><kbd className="num rounded-tag border border-line bg-surface px-1">Enter</kbd> 打开</span>
          </span>
          {query.trim().length >= 2 && searching ? <span>正在检索业务数据…</span> : <span>{items.length} 个结果</span>}
        </div>
      </div>
    </div>
  );
}

