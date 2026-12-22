'use client';

/**
 * 销售大盘数据加载。
 *
 * 从 (dashboard)/page.tsx 抽出：原页面在一个 effect 里并发打 7 个接口、
 * 混着 12 个 useState，形成 887 行巨石。这里把「取数 + 三态」收敛成 hook，
 * 页面只保留与渲染相关的状态。
 *
 * 说明：setter 一并返回，是因为批量审核/出库后页面会就地更新列表（不整页刷新）。
 *
 * 已知不足：失败接口用 .catch 回退为空值（保留旧行为），无法区分「故障」与
 * 「空数据」——见审计建议 2.3，应改为 error 三态。
 */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { get, http } from '@/lib/api';
import type {
  ApprovalRow,
  FinanceAnalytics,
  SaleAnalytics,
} from './dashboard-types';

export function useDashboardData(range: number) {
  const [finance, setFinance] = useState<FinanceAnalytics | null>(null);
  const [sales, setSales] = useState<SaleAnalytics | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [receivables, setReceivables] = useState<any[]>([]);
  const [recent, setRecent] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      const from = dayjs().subtract(range, 'day').format('YYYY-MM-DD');
      const [fin, saleRes, approvalRes, deliveryRes, alertRes, receiveRes, recentRes] = await Promise.all([
        get<FinanceAnalytics>('finance/analytics').catch(() => null),
        get<SaleAnalytics>('sale/analytics', { from }).catch(() => null),
        http.get('approval/list', { params: { tab: 'todo' } }).catch(() => null),
        get<any[]>('sale/deliveryList').catch(() => []),
        get<any[]>('product/stockAlert').catch(() => []),
        get<any[]>('sale/receivables').catch(() => []),
        get<any[]>('sale/list', { items: 8 }).catch(() => []),
      ]);
      if (!alive) return;
      setFinance(fin);
      setSales(saleRes);
      setApprovals((approvalRes?.data?.result || []) as ApprovalRow[]);
      setPendingCount(Number(approvalRes?.data?.summary?.pending || 0));
      setDeliveries(deliveryRes || []);
      setAlerts(alertRes || []);
      setReceivables(receiveRes || []);
      setRecent(recentRes || []);
      setLoading(false);
    })().catch((e) => {
      if (!alive) return;
      toast.error(e?.message || '加载失败');
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [range, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  return {
    finance,
    sales,
    approvals,
    setApprovals,
    pendingCount,
    setPendingCount,
    deliveries,
    setDeliveries,
    alerts,
    receivables,
    recent,
    loading,
    reload,
  };
}