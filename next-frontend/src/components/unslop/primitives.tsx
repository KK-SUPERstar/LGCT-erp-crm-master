import { cn } from '@/lib/utils';

/**
 * 全站设计层原子组件（unslop 批次固化产物）。
 * 所有页面只能从这里取状态色、数值排版与签名细节，禁止自行写死颜色/字号/圆角。
 */

/** 状态语义 → token 映射（唯一来源） */
export type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'bad';

const TONE_CLASS: Record<Tone, string> = {
  neutral: 'border-line-strong bg-raised text-ink-2',
  brand: 'border-brand/20 bg-brand-bg text-brand-strong',
  ok: 'border-ok/20 bg-ok-bg text-ok',
  warn: 'border-warn/20 bg-warn-bg text-warn',
  bad: 'border-bad/20 bg-bad-bg text-bad',
};

/** 状态标记：低调实色 + 细字，取代彩色发光 Badge */
export function StatusTag({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-tag border px-2 py-1 text-cn-xs font-medium whitespace-nowrap',
        TONE_CLASS[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

/** 等宽数值：金额/编号/日期/数量统一走这里 */
export function Num({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn('num', className)}>{children}</span>;
}

/** 金额：等宽 + tabular，统一格式 */
export function Money({
  value,
  className,
}: {
  value: number | string | undefined | null;
  className?: string;
}) {
  const n = Number(value || 0);
  return <Num className={className}>¥ {n.toFixed(2)}</Num>;
}

/**
 * Signature：单据右上角「单号 · 状态」等宽小字。
 * 全站每张单据统一使用这一处细节。
 */
export function DocStamp({
  number,
  status,
  tone = 'neutral',
  className,
}: {
  number: string | number;
  status?: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Num className="text-cn-xs text-ink-3">#{number}</Num>
      {status && <StatusTag tone={tone}>{status}</StatusTag>}
    </div>
  );
}

/** 空状态：统一图标 + 文案，取代各页各自写法 */
export function EmptyState({
  title,
  description,
  className,
}: {
  title: string;
  description?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 py-16 text-center', className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-card bg-raised text-ink-3">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 7h18M3 12h18M3 17h10" />
        </svg>
      </div>
      <p className="text-cn-base font-medium text-ink-2">{title}</p>
      {description && <p className="text-cn-sm text-ink-3">{description}</p>}
    </div>
  );
}

/**
 * 表格行内操作：借鉴参考站点的低调文字链接，而非 ghost 按钮。
 * 主操作用 brand 色，次级用 ink-2，危险操作用 bad。
 */
export function ActionLink({
  children,
  onClick,
  tone = 'default',
  disabled,
  title,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  tone?: 'default' | 'primary' | 'danger';
  disabled?: boolean;
  title?: string;
}) {
  const toneClass =
    tone === 'primary' ? 'text-brand-strong hover:bg-brand-bg' :
    tone === 'danger' ? 'text-bad hover:bg-bad-bg' :
    'text-ink-2 hover:bg-raised hover:text-ink';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        'inline-flex items-center gap-1 rounded-control px-2 py-1 text-cn-xs font-medium transition-colors',
        toneClass,
        disabled && 'opacity-40 cursor-not-allowed'
      )}
    >
      {children}
    </button>
  );
}
