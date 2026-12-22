'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Search, Inbox, X } from 'lucide-react';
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
  /** 行点击：用于打开右侧详情抽屉，不再整页跳转 */
  onRowClick?: (row: T) => void;
  /** 复选框多选 */
  selectable?: boolean;
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;
  /** 选中后浮出的底部批量操作条 */
  bulkActions?: (rows: T[]) => React.ReactNode;
  /** 首列吸顶，横向滚动时保留商品/单号 */
  stickyFirstColumn?: boolean;
  /** 表格内部纵向滚动高度；配合吸顶表头使用 */
  maxHeight?: number | string;
  /** 固定表格高度：末页行数少时也保持同样高度，避免整页被顶动 */
  fixedHeight?: number | string;
  /** 该值变化时把表内滚动重置到顶部（如切换筛选） */
  scrollResetKey?: string | number;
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
  onRowClick,
  selectable,
  selectedKeys = [],
  onSelectionChange,
  bulkActions,
  stickyFirstColumn,
  maxHeight,
  fixedHeight,
  scrollResetKey,
}: DataTableProps<T>) {
  const [q, setQ] = useState('');
  const [jump, setJump] = useState('');
  const rowCache = useRef(new Map<string, T>());
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const lastScrollTop = useRef(0);
  const resetKeyRef = useRef(scrollResetKey);
  const totalPages = pagination ? Math.max(1, Math.ceil(pagination.count / pagination.size)) : 1;
  // 加载时按当前行数铺骨架行，避免表格高度骤降导致页面滚动位置跳动
  const loadingRows = Math.max(1, data.length || Math.min(pagination?.size || 5, 10));

  // 记录固定高度表格内部的滚动位置，翻页/换页大小后恢复
  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const onScroll = () => {
      lastScrollTop.current = el.scrollTop;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [fixedHeight]);

  useLayoutEffect(() => {
    const el = tableScrollRef.current;
    if (!el || !fixedHeight) return;
    // 筛选条件变化时回到表内顶部，其他数据变化保持原滚动位置
    if (scrollResetKey !== undefined && resetKeyRef.current !== scrollResetKey) {
      resetKeyRef.current = scrollResetKey;
      lastScrollTop.current = 0;
      el.scrollTop = 0;
      return;
    }
    el.scrollTop = lastScrollTop.current;
  }, [data, fixedHeight, scrollResetKey]);
  const selected = new Set(selectedKeys);
  const pageKeys = data.map((row) => rowKey(row));
  const allChecked = pageKeys.length > 0 && pageKeys.every((k) => selected.has(k));
  const someChecked = pageKeys.some((k) => selected.has(k));

  const pageRows = useMemo(() => {
    const map = new Map<string, T>();
    data.forEach((row) => map.set(rowKey(row), row));
    return map;
  }, [data, rowKey]);

  // 只缓存已选中的行对象：本页最新数据优先，缓存仅用于补足跨页已选项。
  // 取消选择或翻页离开的未选行不会被保留，缓存规模始终受已选数量约束。
  useEffect(() => {
    const cache = rowCache.current;
    const chosen = new Set(selectedKeys);
    pageRows.forEach((row, key) => {
      if (chosen.has(key)) cache.set(key, row);
    });
    for (const key of Array.from(cache.keys())) {
      if (!chosen.has(key)) cache.delete(key);
    }
  }, [pageRows, selectedKeys]);

  const selectedRows = useMemo(
    () =>
      selectedKeys
        .map((key) => pageRows.get(key) ?? rowCache.current.get(key))
        .filter((row): row is T => Boolean(row)),
    [selectedKeys, pageRows]
  );

  const toggleAll = (checked: boolean) => {
    if (!onSelectionChange) return;
    if (checked) {
      onSelectionChange(Array.from(new Set([...selectedKeys, ...pageKeys])));
    } else {
      onSelectionChange(selectedKeys.filter((k) => !pageKeys.includes(k)));
    }
  };

  const toggleRow = (key: string, checked: boolean) => {
    if (!onSelectionChange) return;
    onSelectionChange(
      checked ? Array.from(new Set([...selectedKeys, key])) : selectedKeys.filter((k) => k !== key)
    );
  };

  const jumpTo = () => {
    if (!pagination) return;
    const n = Number(jump);
    if (!Number.isFinite(n)) return;
    onPageChange?.(Math.min(totalPages, Math.max(1, Math.floor(n))));
    setJump('');
  };

  const stickyCell =
    'sticky z-20 bg-surface group-hover:bg-raised/60';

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
      <Table
        containerRef={tableScrollRef}
        containerClassName={fixedHeight || maxHeight ? 'overflow-auto' : undefined}
        containerStyle={fixedHeight ? { height: fixedHeight } : maxHeight ? { maxHeight } : undefined}
      >
        <TableHeader className="sticky top-0 z-30">
          <TableRow className="border-b border-line-strong bg-raised hover:bg-raised">
            {selectable && (
              <TableHead className="sticky left-0 top-0 z-40 h-10 w-10 bg-raised px-3">
                <Checkbox
                  checked={allChecked ? true : someChecked ? 'indeterminate' : false}
                  onCheckedChange={(v) => toggleAll(v === true)}
                  aria-label="选择本页全部"
                />
              </TableHead>
            )}
            {columns.map((c, idx) => (
              <TableHead
                key={c.key}
                className={cn(
                  'sticky top-0 z-30 h-10 bg-raised px-4 text-cn-xs font-medium tracking-[0.02em] text-ink-2',
                  c.className,
                  stickyFirstColumn && idx === 0 && cn('z-40', selectable ? 'left-10' : 'left-0')
                )}
              >
                {c.title}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            Array.from({ length: loadingRows }).map((_, i) => (
              <TableRow key={`skeleton-${i}`} className="h-12 border-b border-line-subtle hover:bg-transparent">
                {selectable && (
                  <TableCell className="sticky left-0 z-20 w-10 bg-surface px-3">
                    <div className="h-4 w-4 animate-pulse rounded border border-line bg-page" />
                  </TableCell>
                )}
                {columns.map((c, idx) => (
                  <TableCell key={c.key} className="px-4 py-3">
                    {idx === 0 ? (
                      <div className="flex min-h-[31px] flex-col justify-center gap-1">
                        <div className="h-3 w-36 animate-pulse rounded bg-line-subtle" />
                        <div className="h-2.5 w-24 animate-pulse rounded bg-line-subtle" />
                      </div>
                    ) : (
                      <div
                        className={cn(
                          'h-3 animate-pulse rounded bg-line-subtle',
                          idx === columns.length - 1 ? 'ml-auto w-16' : 'w-20'
                        )}
                      />
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : data.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length + (selectable ? 1 : 0)} className="h-40 text-center">
                <div className="flex flex-col items-center gap-2 text-ink-3">
                  <Inbox className="h-8 w-8 opacity-40" strokeWidth={1.5} />
                  <span className="text-cn-sm">暂无数据</span>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            data.map((row) => {
              const key = rowKey(row);
              const checked = selected.has(key);
              return (
                <TableRow
                  key={key}
                  onClick={() => onRowClick?.(row)}
                  className={cn(
                    'group h-12 border-b border-line-subtle transition-colors hover:bg-raised/60',
                    onRowClick && 'cursor-pointer',
                    checked && 'bg-brand-bg/40 hover:bg-brand-bg/60'
                  )}
                >
                  {selectable && (
                    <TableCell
                      className="sticky left-0 z-20 w-10 bg-surface px-3 group-hover:bg-raised/60"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => toggleRow(key, v === true)}
                        aria-label="选择此行"
                      />
                    </TableCell>
                  )}
                  {columns.map((c, idx) => {
                    const raw = c.render ? c.render(row) : (row as any)[c.key];
                    // 金额/编号/日期/数量等数值独立成族（等宽 + tabular-nums）
                    const isNumericText =
                      typeof raw === 'string' &&
                      /^[¥￥]?\s*-?\d[\d,]*(\.\d+)?%?$/.test(raw.trim());
                    const content = isNumericText ? <span className="num">{raw}</span> : raw;
                    return (
                      <TableCell
                        key={c.key}
                        className={cn(
                          'px-4 py-3',
                          c.className,
                          stickyFirstColumn && idx === 0 && cn(stickyCell, selectable ? 'left-10' : 'left-0')
                        )}
                      >
                        {content}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>

      {/* 表尾汇总（在卡片内，参考页做法） */}
      {footer && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-cn-xs text-ink-3">
          {footer}
        </div>
      )}

      {/* 选中后的底部批量操作条：portal 到 body，避免被页面 zoom/transform 影响 */}
      {selectable &&
        selectedRows.length > 0 &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-card border border-line-strong bg-surface px-4 py-2.5 shadow-popover">
            <span className="num text-cn-sm text-ink">已选 {selectedRows.length} 项</span>
            <span className="h-px w-px bg-line" aria-hidden />
            {bulkActions?.(selectedRows)}
            <button
              type="button"
              onClick={() => onSelectionChange?.([])}
              className="ml-1 rounded-control p-1 text-ink-3 hover:bg-raised hover:text-ink"
              aria-label="清空选择"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>,
          document.body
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
