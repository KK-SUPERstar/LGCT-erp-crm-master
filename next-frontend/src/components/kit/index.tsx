'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { StatusTag, type Tone } from '@/components/unslop/primitives';

/**
 * 页面套件：把 design.md 的页面级结构固化成可复用组件。
 * 只做「结构 + token」，不写死任何业务颜色，页面统一从这里取。
 */

/* ---------------- 页头 ---------------- */

export function PageShell({
  title,
  subtitle,
  actions,
  range,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** 时间范围切换等页头次级控件 */
  range?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-[1600px]">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 border-l-[3px] border-brand-rail pl-3">
          <h1 className="text-cn-section font-semibold tracking-[-0.01em] text-ink">{title}</h1>
          {subtitle && <p className="mt-1.5 text-cn-sm text-ink-2">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {range}
          {actions}
        </div>
      </div>
      {children}
    </div>
  );
}

/* ---------------- 区块卡 ---------------- */

export function SectionCard({
  title,
  hint,
  extra,
  children,
  className,
  bodyClassName,
  padding = true,
}: {
  title?: React.ReactNode;
  hint?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** false 用于表格卡：让表格自己贴边 */
  padding?: boolean;
}) {
  return (
    <section className={cn('overflow-hidden rounded-card border border-line bg-surface', className)}>
      {(title || extra) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-surface px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="flex items-center truncate text-cn-lg font-semibold tracking-[-0.005em] text-ink">
              <span className="section-mark" aria-hidden />
              {title}
            </h2>
            {hint && <p className="mt-0.5 text-cn-xs text-ink-3">{hint}</p>}
          </div>
          {extra && <div className="flex items-center gap-2">{extra}</div>}
        </header>
      )}
      <div className={cn(padding && 'px-5 py-4', bodyClassName)}>{children}</div>
    </section>
  );
}

/* ---------------- 指标卡 ---------------- */

export function MetricCard({
  label,
  value,
  unit,
  hint,
  delta,
  tone = 'neutral',
  onClick,
  active,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: string;
  delta?: { text: string; tone?: Tone };
  /** 铜色强调只给关键指标：tone='accent' 时数值走铜色 */
  tone?: 'neutral' | 'accent';
  onClick?: () => void;
  active?: boolean;
}) {
  const inner = (
    <>
      <p className="text-cn-xs font-medium tracking-[0.04em] text-ink-2">{label}</p>
      <p
        className={cn(
          'mt-2 flex items-baseline gap-1 text-cn-metric font-semibold tracking-[-0.02em]',
          tone === 'accent' ? 'text-brand-rail' : 'text-ink'
        )}
      >
        <span className="num">{value}</span>
        {unit && <span className="text-cn-xs font-normal text-ink-3">{unit}</span>}
      </p>
      {(hint || delta) && (
        <div className="mt-1.5 flex items-center gap-2 text-cn-xs">
          {delta && <StatusTag tone={delta.tone || 'neutral'}>{delta.text}</StatusTag>}
          {hint && <span className="truncate text-ink-3">{hint}</span>}
        </div>
      )}
    </>
  );

  const cls = cn(
    'w-full rounded-card border border-line bg-surface px-5 pb-4 pt-3.5 text-left transition-colors',
    'border-t-[2px]',
    tone === 'accent' ? 'border-t-brand-rail' : 'border-t-line-strong',
    active ? 'border-brand' : '',
    onClick && 'hover:border-line-strong'
  );

  if (!onClick) return <div className={cls}>{inner}</div>;
  return (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

/* ---------------- 筛选条 ---------------- */

export function Toolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'mb-4 flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface px-4 py-3',
        className
      )}
    >
      {children}
    </div>
  );
}

export function FilterChip({
  active,
  onClick,
  count,
  children,
}: {
  active?: boolean;
  onClick?: () => void;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-control border px-3 py-1.5 text-cn-sm transition-colors',
        active
          ? 'border-brand bg-brand font-medium text-brand-on'
          : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-raised hover:text-ink'
      )}
    >
      {children}
      {typeof count === 'number' && (
        <span className={cn('num text-cn-xs', active ? 'text-brand-on/80' : 'text-ink-3')}>{count}</span>
      )}
    </button>
  );
}

/* ---------------- 时间轴 ---------------- */

export interface TimelineItem {
  title: React.ReactNode;
  meta?: React.ReactNode;
  time?: React.ReactNode;
  tone?: Tone;
  detail?: React.ReactNode;
}

const DOT_TONE: Record<Tone, string> = {
  neutral: 'border-line-strong bg-surface',
  brand: 'border-brand bg-brand',
  ok: 'border-ok bg-ok',
  warn: 'border-warn bg-warn',
  bad: 'border-bad bg-bad',
};

export function Timeline({ items, empty }: { items: TimelineItem[]; empty?: string }) {
  if (!items.length) {
    return <p className="py-8 text-center text-cn-sm text-ink-3">{empty || '暂无记录'}</p>;
  }
  return (
    <ul className="relative space-y-4 pl-6">
      <span className="absolute left-[5px] top-1 bottom-1 w-[2px] bg-line" aria-hidden />
      {items.map((item, i) => (
        <li key={i} className="relative">
          <span
            className={cn(
              'absolute -left-6 top-1.5 h-2.5 w-2.5 rounded-full border-2',
              DOT_TONE[item.tone || 'neutral']
            )}
            aria-hidden
          />
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-cn-base text-ink">{item.title}</p>
            {item.time && <span className="num text-cn-xs text-ink-3">{item.time}</span>}
          </div>
          {item.meta && <p className="mt-0.5 text-cn-xs text-ink-2">{item.meta}</p>}
          {item.detail && (
            <div className="mt-2 rounded-control bg-raised px-3 py-2 text-cn-sm text-ink-2">{item.detail}</div>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ---------------- 单据状态轴 ---------------- */

export function StatusAxis({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div className="flex items-center">
      {steps.map((step, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <React.Fragment key={step}>
            <div className="flex min-w-0 flex-col items-center gap-1.5">
              <span
                className={cn(
                  'flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-semibold',
                  done
                    ? 'border-brand bg-brand text-brand-on'
                    : active
                      ? 'border-brand bg-surface text-brand ring-2 ring-brand-bg'
                      : 'border-line-strong bg-surface text-ink-3'
                )}
              >
                {i + 1}
              </span>
              <span
                className={cn(
                  'whitespace-nowrap text-cn-xs',
                  done || active ? 'font-medium text-ink' : 'text-ink-3'
                )}
              >
                {step}
              </span>
            </div>
            {i < steps.length - 1 && (
              <span
                className={cn('mx-2 mb-4 h-[2px] flex-1', done ? 'bg-brand' : 'bg-line')}
                aria-hidden
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/* ---------------- 分布条 / 进度条 ---------------- */

export function BarRow({
  label,
  value,
  total,
  amount,
  tone = 'brand',
}: {
  label: string;
  value: number;
  total: number;
  amount?: string;
  tone?: 'brand' | 'soft';
}) {
  const pct = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-cn-sm">
        <span className="truncate text-ink-2">{label}</span>
        <span className="flex items-baseline gap-2">
          {amount && <span className="num text-cn-xs text-ink-3">{amount}</span>}
          <span className="num text-cn-sm font-medium text-ink">{value}</span>
        </span>
      </div>
      <div className="h-[6px] overflow-hidden rounded-full bg-raised">
        <div
          className={cn('h-full rounded-full transition-[width]', tone === 'brand' ? 'bg-viz-bar' : 'bg-viz-bar-soft')}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function ProgressBar({ percent, tone = 'brand' }: { percent: number; tone?: 'brand' | 'warn' }) {
  const pct = Math.max(0, Math.min(100, percent));
  return (
    <div className="flex items-center gap-2">
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
        <div className={cn('h-full', tone === 'brand' ? 'bg-brand' : 'bg-warn')} style={{ width: `${pct}%` }} />
      </div>
      <span className="num w-9 shrink-0 text-right text-cn-xs text-ink-2">{Math.round(pct)}%</span>
    </div>
  );
}

/* ---------------- 面积走势（纯 SVG，不引图表库） ---------------- */

export function AreaChart({
  points,
  height = 180,
  accentLast = true,
  valueFormatter,
}: {
  points: { label: string; value: number }[];
  height?: number;
  accentLast?: boolean;
  valueFormatter?: (v: number) => string;
}) {
  const w = 640;
  const h = height;
  const padX = 8;
  const padY = 14;
  const max = Math.max(1, ...points.map((p) => p.value));
  const stepX = points.length > 1 ? (w - padX * 2) / (points.length - 1) : 0;
  const xy = points.map((p, i) => ({
    x: padX + i * stepX,
    y: h - padY - (p.value / max) * (h - padY * 2),
  }));
  const line = xy.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L${(padX + (points.length - 1) * stepX).toFixed(1)},${h - padY} L${padX},${h - padY} Z`;

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-[180px] w-full" preserveAspectRatio="none" role="img" aria-label="走势">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={w} y1={padY + f * (h - padY * 2)} y2={padY + f * (h - padY * 2)} stroke="var(--c-line)" strokeWidth="1" />
        ))}
        <path d={area} fill="var(--c-brand-bg)" opacity="0.85" />
        <path d={line} fill="none" stroke="var(--c-brand)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {accentLast && xy.length > 0 && (
          <circle cx={xy[xy.length - 1].x} cy={xy[xy.length - 1].y} r="3.5" fill="var(--c-brand-rail)" />
        )}
      </svg>
      <div className="mt-1 flex justify-between text-cn-xs text-ink-3">
        {points.map((p) => (
          <span key={p.label} className="num">
            {p.label}
          </span>
        ))}
      </div>
      {valueFormatter && points.length > 0 && (
        <p className="mt-1 text-cn-xs text-ink-3">
          峰值 <span className="num text-ink-2">{valueFormatter(max)}</span>
        </p>
      )}
    </div>
  );
}

/* ---------------- 抽屉 ---------------- */

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  width = 480,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  width?: 480 | 560;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-[480px]"
        style={{ maxWidth: width }}
      >
        <SheetHeader className="border-b border-line px-5 py-4">
          <SheetTitle className="text-cn-lg font-semibold text-ink">{title}</SheetTitle>
          {description ? (
            <SheetDescription className="text-cn-sm text-ink-2">{description}</SheetDescription>
          ) : (
            <SheetDescription className="sr-only">{title}</SheetDescription>
          )}
        </SheetHeader>
        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="border-t border-line px-5 py-3">{footer}</div>}
      </SheetContent>
    </Sheet>
  );
}

/** 表单分组标题（抽屉内用 H3） */
export function FormGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <p className="mb-2.5 text-cn-xs font-medium tracking-[0.02em] text-ink-2">{title}</p>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

/** 键值摘要行（详情页侧栏） */
export function KeyValue({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-cn-sm">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="min-w-0 text-right text-ink">{children}</span>
    </div>
  );
}
