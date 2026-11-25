'use client';

import { useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Search, Inbox } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface Column<T = any> {
  key: string;
  title: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  pagination?: { page: number; count: number; size: number };
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  onSearch?: (q: string) => void;
  searchPlaceholder?: string;
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
}

export function DataTable<T>({
  columns,
  data,
  rowKey,
  loading,
  pagination,
  onPageChange,
  onPageSizeChange,
  onSearch,
  searchPlaceholder = '搜索…',
  toolbar,
  footer,
}: DataTableProps<T>) {
  const [q, setQ] = useState('');
  const [jump, setJump] = useState('');
  const totalPages = pagination ? Math.max(1, Math.ceil(pagination.count / pagination.size)) : 1;
  const jumpTo = () => {
    if (!pagination) return;
    const n = Number(jump);
    if (!Number.isFinite(n)) return;
    onPageChange?.(Math.min(totalPages, Math.max(1, Math.floor(n))));
    setJump('');
  };

  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
      {/* 工具栏 */}
      {(onSearch || toolbar) && (
        <div className="flex items-center justify-between gap-3 border-b border-line bg-page px-4 py-3">
          {onSearch ? (
            <div className="relative w-72 max-w-full">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onSearch(q)}
                placeholder={searchPlaceholder}
                className="h-9 pl-9 bg-surface"
              />
            </div>
          ) : (
            <div />
          )}
          {toolbar && <div className="flex items-center gap-2">{toolbar}</div>}
        </div>
      )}

      {/* 表格 */}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="sticky top-0 z-10">
            <TableRow className="border-b border-line-strong bg-raised hover:bg-raised">
              {columns.map((c) => (
                <TableHead
                  key={c.key}
                  className={cn(
                    'h-10 px-4 text-cn-xs font-medium tracking-[0.02em] text-ink-2',
                    c.className
                  )}
                >
                  {c.title}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="h-40 text-center">
                  <div className="flex flex-col items-center gap-2 text-ink-3">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-brand" />
                    <span className="text-cn-sm">加载中…</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : data.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="h-40 text-center">
                  <div className="flex flex-col items-center gap-2 text-ink-3">
                    <Inbox className="h-8 w-8 opacity-40" strokeWidth={1.5} />
                    <span className="text-cn-sm">暂无数据</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              data.map((row) => (
                <TableRow key={rowKey(row)} className="h-12 border-b border-line-subtle transition-colors hover:bg-raised/60">
                  {columns.map((c) => {
                    const raw = c.render ? c.render(row) : (row as any)[c.key];
                    // 借鉴参考站点：金额/编号/日期/数量等数值独立成族（等宽 + tabular-nums）
                    const isNumericText =
                      typeof raw === 'string' &&
                      /^[¥￥]?\s*-?\d[\d,]*(\.\d+)?%?$/.test(raw.trim());
                    const content = isNumericText ? <span className="num">{raw}</span> : raw;
                    return (
                      <TableCell key={c.key} className={cn('px-4 py-3', c.className)}>
                        {content}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* 表尾汇总（在卡片内，参考页做法） */}
      {footer && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-cn-xs text-ink-3">
          {footer}
        </div>
      )}

      {/* 分页 */}
      {pagination && totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-page px-4 py-3 text-cn-sm text-ink-3">
          <span className="num">
            共 {pagination.count} 条 · 第 {pagination.page} / {totalPages} 页
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {onPageSizeChange && (
              <label className="flex items-center gap-1.5">
                <span>每页</span>
                <select
                  value={pagination.size}
                  onChange={(e) => onPageSizeChange(Number(e.target.value))}
                  className="h-8 rounded-md border border-line bg-surface px-2 text-cn-xs text-ink outline-none focus:border-brand"
                >
                  {[10, 20, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n} 条
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex items-center gap-1.5">
              <span>跳至</span>
              <Input
                type="number"
                min={1}
                max={totalPages}
                value={jump}
                onChange={(e) => setJump(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && jumpTo()}
                onBlur={() => jump && jumpTo()}
                className="num h-8 w-14 px-2 text-center text-cn-xs"
                aria-label="跳转页码"
              />
              <span>页</span>
            </label>
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2"
              disabled={pagination.page <= 1}
              onClick={() => onPageChange?.(1)}
              aria-label="首页"
            >
              <ChevronsLeft className="h-4 w-4" strokeWidth={1.5} />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={pagination.page <= 1}
              onClick={() => onPageChange?.(pagination.page - 1)}
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={1.5} /> 上一页
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={pagination.page >= totalPages}
              onClick={() => onPageChange?.(pagination.page + 1)}
            >
              下一页 <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2"
              disabled={pagination.page >= totalPages}
              onClick={() => onPageChange?.(totalPages)}
              aria-label="末页"
            >
              <ChevronsRight className="h-4 w-4" strokeWidth={1.5} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
