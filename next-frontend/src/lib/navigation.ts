/**
 * 导航菜单配置（模块权限 + 路由）。
 * 与后端 ENTITY_MODULE / 登录返回的 modules 口径一致。
 */
import {
  BarChart3,
  Container,
  BookOpen,
  CreditCard,
  Wallet,
  ShoppingCart,
  ShoppingBag,
  Inbox,
  Users,
  Settings,
  FileText,
  Receipt,
  Tags,
  Store,
  User,
  ClipboardCheck,
  Target,
  Plug,
  type LucideIcon,
} from 'lucide-react';

export interface TenantRuntimeSummary {
  tenantId: string;
  enforced: boolean;
  status?: string;
  enabledModules: string[] | null;
  hiddenRoutes: string[];
  frontendRoutes: string[];
  jobs: string[];
}

export interface NavChild {
  title: string;
  href: string;
}

export interface NavItem {
  title: string;
  href?: string;
  icon?: LucideIcon;
  module?: string; // 需要的模块权限（缺省不校验）
  children?: NavItem[];
}

export const NAV_ITEMS: NavItem[] = [
  { title: '销售大盘', href: '/', icon: BarChart3, module: 'dashboard' },
  { title: '审批中心', href: '/approvals', icon: ClipboardCheck, module: 'finance' },
  { title: '发票', href: '/invoice', icon: Container, module: 'invoice' },
  {
    title: '财务',
    icon: BookOpen,
    module: 'finance',
    children: [
      {
        title: '财务单据',
        children: [
          { title: '收款', href: '/payment' },
          { title: '应收台账', href: '/receivable' },
          { title: '应付台账', href: '/payable' },
          { title: '付款', href: '/payment-out' },
          { title: '费用', href: '/expense' },
          { title: '其他收入', href: '/other-income' },
          { title: '供应商发票', href: '/supplier-invoice' },
          { title: '贷项凭证', href: '/credit-note' },
          { title: '财务搜索', href: '/finance/search' },
          { title: '业务完整性', href: '/finance/integrity' },
        ],
      },
      {
        title: '报价管理',
        children: [
          { title: '采购报价管理', href: '/finance/quotes/purchase' },
          { title: '商品定价管理', href: '/finance/pricing' },
          { title: '调价管理', href: '/finance/price-adjust' },
          { title: '历史调价', href: '/finance/price-adjust/history' },
        ],
      },
      {
        title: '销售单据',
        children: [
          { title: '销售单审核', href: '/finance/sale-audit' },
          { title: '销售退货审核', href: '/finance/salesreturn-audit' },
        ],
      },
      {
        title: '财务统计',
        children: [{ title: '财务报表', href: '/finance/reports' }],
      },
    ],
  },
  {
    title: '销售',
    icon: ShoppingCart,
    children: [
      {
        title: '销售单',
        module: 'sale',
        children: [
          { title: '销售单', href: '/sale' },
          { title: '销售退货单', href: '/sale-return' },
          { title: '需求优先级分配', href: '/sale/allocate' },
        ],
      },
      {
        title: '零售',
        module: 'sale',
        children: [
          { title: '前台收银', href: '/pos' },
          { title: '前台收银流水', href: '/pos/transactions' },
        ],
      },
      {
        title: '客户',
        module: 'customer',
        children: [
          { title: '客户管理', href: '/customer' },
          { title: '商机看板', href: '/opportunities' },
          { title: '客户报价管理', href: '/quote' },
        ],
      },
    ],
  },
  {
    title: '采购',
    icon: ShoppingBag,
    module: 'purchase',
    children: [
      {
        title: '采购业务',
        children: [
          { title: '产品管理', href: '/product' },
          { title: '补货建议', href: '/product/replenish' },
          { title: '供应商管理', href: '/supplier' },
          { title: '新增采购入库单', href: '/purchase/create' },
          { title: '采购退货', href: '/purchase-return' },
          { title: '不合格品评审', href: '/quality/ncr' },
          { title: '来料检验', href: '/quality/inspect' },
        ],
      },
      {
        title: '补货',
        children: [{ title: '智能补货', href: '/purchase/replenish' }],
      },
      {
        title: '采购统计',
        children: [
          { title: '采购统计', href: '/purchase/stats' },
          { title: '采购明细查询', href: '/purchase/detail' },
        ],
      },
    ],
  },
  {
    title: '仓库',
    icon: Inbox,
    module: 'inventory',
    children: [
      { title: '销售出库单', href: '/sale-delivery' },
      { title: '采购入库单', href: '/purchase/orders' },
      { title: '库存管理', href: '/inventory' },
      { title: '库存盘点', href: '/inventory/sheet' },
      { title: '库存预留', href: '/inventory/reservations' },
      { title: '效期拣货', href: '/inventory/fefo' },
      { title: '批次拣货', href: '/inventory/fifo' },
      { title: '批次优先级拣货', href: '/inventory/batch-pick' },
      { title: '仓库管理', href: '/warehouse' },
    ],
  },
  { title: '员工管理', href: '/staff', icon: Users, module: 'staff' },
  { title: '对接与导入', href: '/integrations', icon: Plug, module: 'settings' },
  { title: '设置', href: '/settings', icon: Settings, module: 'settings' },
];

/**
 * 面包屑：[顶层模块, 分组, 当前页]。用于顶部工具条。
 * 详情页按最长前缀命中，例如 /customer/xxx → 销售 / 客户 / 客户管理。
 */
export function findBreadcrumb(pathname: string): string[] {
  let best: { href: string; trail: string[] } | null = null;

  const walk = (items: NavItem[], trail: string[]) => {
    for (const item of items) {
      if (item.href) {
        const matches = pathname === item.href || pathname.startsWith(item.href + '/');
        if (matches && (!best || item.href.length > best.href.length)) {
          best = { href: item.href, trail: [...trail, item.title] };
        }
      }
      if (item.children) walk(item.children, [...trail, item.title]);
    }
  };
  walk(NAV_ITEMS, []);
  return best ? (best as { trail: string[] }).trail : [];
}

/** 控制平面下发给租户的隐藏路由（如零售租户隐藏 opportunities、服务业隐藏 pos）。 */
export function isHiddenRoute(pathname: string, hiddenRoutes?: string[] | null): boolean {
  if (!hiddenRoutes?.length) return false;
  return hiddenRoutes.some((route) => {
    const base = route.startsWith('/') ? route : `/${route}`;
    return pathname === base || pathname.startsWith(base + '/');
  });
}

/**
 * 根据当前路径找到所属模块（用于页面级权限守卫）。
 * 递归遍历导航树：命中 href 后向上继承最近的 module。
 * 详情页（如 /sale/print/xxx、/invoice/read/xxx）按最长前缀匹配。
 */
export function findModuleForPath(pathname: string): string | null {
  const found: Array<{ href: string; module: string }> = [];

  const walk = (items: NavItem[], inherited?: string) => {
    for (const item of items) {
      const module = item.module || inherited;
      if (item.href) {
        const matches = pathname === item.href || pathname.startsWith(item.href + '/');
        if (matches && module) found.push({ href: item.href, module });
      }
      if (item.children) walk(item.children, module);
    }
  };
  walk(NAV_ITEMS);
  if (!found.length) return null;
  found.sort((a, b) => b.href.length - a.href.length);
  return found[0].module;
}
