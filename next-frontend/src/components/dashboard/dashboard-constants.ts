/** 销售大盘的展示常量（从 (dashboard)/page.tsx 抽出） */

export const RANGES = [
  { key: 7, label: '近 7 天' },
  { key: 30, label: '近 30 天' },
  { key: 90, label: '近 90 天' },
];

export const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending: '待审核',
  approved: '已审核',
  confirmed: '已确认',
  shipped: '已发货',
  completed: '已完成',
  cancelled: '已取消',
  rejected: '已驳回',
};

export const STATUS_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'neutral'> = {
  draft: 'neutral',
  pending: 'warn',
  approved: 'ok',
  confirmed: 'ok',
  shipped: 'ok',
  completed: 'ok',
  cancelled: 'bad',
  rejected: 'bad',
};