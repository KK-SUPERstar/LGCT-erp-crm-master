/**
 * 销售大盘的数据契约。
 *
 * 从 (dashboard)/page.tsx 抽出：页面组件只关心渲染，数据形状集中在此，
 * 后续接入 OpenAPI 生成类型时直接替换本文件即可。
 */

export interface FinanceAnalytics {
  balance: {
    assets: { cash: number; inventory: number; receivable: number; total: number };
    liabilities: { payable: number };
  };
  profit: { salesRevenue: number; salesCost: number; grossProfit: number; netProfit: number };
}

export interface SaleAnalytics {
  count: number;
  revenue: number;
  cost: number;
  grossProfit: number;
  sales: any[];
}

export interface ApprovalRow {
  id: string;
  kind: string;
  label: string;
  stage: string;
  number: string;
  party: string;
  amount: number;
  submittedBy: string;
  submittedAt: string;
}

export interface DashboardData {
  finance: FinanceAnalytics | null;
  sales: SaleAnalytics | null;
  approvals: ApprovalRow[];
  pendingCount: number;
  deliveries: any[];
  alerts: any[];
  receivables: any[];
  recent: any[];
}

export const EMPTY_DASHBOARD: DashboardData = {
  finance: null,
  sales: null,
  approvals: [],
  pendingCount: 0,
  deliveries: [],
  alerts: [],
  receivables: [],
  recent: [],
};