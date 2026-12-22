'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { Lock, PlugZap, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import { http } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { FilterChip, SectionCard } from '@/components/kit';
import { StatusTag } from '@/components/unslop/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type ScheduleMode = 'hourly' | 'daily' | 'weekly';

interface EndpointView {
  engine: string;
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: boolean;
  hasPassword: boolean;
}

interface ConfigView {
  enabled: boolean;
  source: EndpointView;
  target: EndpointView;
  scheduleMode: ScheduleMode;
  intervalHours: number;
  weekday: number;
  hour: number;
  minute: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  env: { sourceHost: string | null; targetHost: string | null };
}

interface EndpointForm {
  engine: string;
  host: string;
  port: string;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
}

interface BackupRecord {
  _id: string;
  triggerType: string;
  status: string;
  tables: number;
  rows: number;
  durationMs: number;
  message: string;
  sourceHost: string;
  targetHost: string;
  startedAt: string;
  finishedAt: string | null;
}

interface TestSide {
  ok: boolean;
  host?: string;
  database?: string;
  user?: string;
  tables?: number;
  version?: string;
  message?: string;
  ip?: string;
  location?: string;
  latencyMs?: number;
  queryMs?: number;
}

/** 市面上常用云数据库 + 自建库预设（备份目标仅支持 PostgreSQL 系） */
const ENGINES = [
  { value: 'supabase', label: 'Supabase', port: 5432, ssl: true },
  { value: 'neon', label: 'Neon', port: 5432, ssl: true },
  { value: 'aliyun', label: '阿里云 RDS PostgreSQL', port: 5432, ssl: true },
  { value: 'tencent', label: '腾讯云 PostgreSQL', port: 5432, ssl: true },
  { value: 'huawei', label: '华为云 RDS PostgreSQL', port: 5432, ssl: true },
  { value: 'selfhost', label: '自建 / 其他 PostgreSQL', port: 5432, ssl: false },
];

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

async function request<T>(
  method: 'get' | 'post' | 'put',
  url: string,
  data?: any,
  token?: string | null,
  config?: { timeout?: number }
): Promise<T> {
  try {
    const res = await http.request({
      method,
      url,
      data,
      headers: token ? { 'x-backup-verify': token } : undefined,
      ...(config?.timeout ? { timeout: config.timeout } : {}),
    });
    const body = res.data;
    if (body?.success === false) throw new Error(body?.message || '请求失败');
    return body?.result as T;
  } catch (err: any) {
    throw new Error(err?.response?.data?.message || err?.message || '网络请求失败');
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

function toForm(ep: EndpointView): EndpointForm {
  return {
    engine: ep.engine || 'selfhost',
    host: ep.host || '',
    port: String(ep.port || 5432),
    database: ep.database || '',
    user: ep.user || '',
    password: '',
    ssl: ep.ssl !== false,
  };
}

function fromForm(form: EndpointForm) {
  return {
    engine: form.engine,
    host: form.host.trim(),
    port: Number(form.port) || 5432,
    database: form.database.trim(),
    user: form.user.trim(),
    password: form.password,
    ssl: form.ssl,
  };
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block text-cn-xs text-ink-2 ${className || ''}`}>
      <span>{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function EndpointBlock({
  title,
  value,
  hasPassword,
  onChange,
}: {
  title: string;
  value: EndpointForm;
  hasPassword: boolean;
  onChange: (next: EndpointForm) => void;
}) {
  const set = (patch: Partial<EndpointForm>) => onChange({ ...value, ...patch });
  return (
    <div className="rounded-control border border-line px-3 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-cn-sm text-ink">{title}</p>
        {hasPassword && <StatusTag tone="ok">密码已保存</StatusTag>}
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="数据库类型" className="col-span-2">
          <Select
            value={value.engine}
            onValueChange={(v) => {
              const preset = ENGINES.find((e) => e.value === v);
              set({ engine: v, port: String(preset?.port ?? 5432), ssl: preset?.ssl ?? true });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ENGINES.map((e) => (
                <SelectItem key={e.value} value={e.value}>
                  {e.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="主机地址">
          <Input
            value={value.host}
            onChange={(e) => set({ host: e.target.value })}
            placeholder="db.xxxx.supabase.co"
          />
        </Field>
        <Field label="端口">
          <Input
            className="num"
            type="number"
            min={1}
            max={65535}
            value={value.port}
            onChange={(e) => set({ port: e.target.value })}
          />
        </Field>
        <Field label="数据库名">
          <Input
            value={value.database}
            onChange={(e) => set({ database: e.target.value })}
            placeholder="postgres"
          />
        </Field>
        <Field label="用户名">
          <Input
            value={value.user}
            onChange={(e) => set({ user: e.target.value })}
            placeholder="postgres"
          />
        </Field>
        <Field label="密码" className="col-span-2">
          <Input
            type="password"
            autoComplete="new-password"
            value={value.password}
            onChange={(e) => set({ password: e.target.value })}
            placeholder={hasPassword ? '已保存，留空则不修改' : '数据库密码'}
          />
        </Field>
        <div className="col-span-2 flex items-center justify-between border-t border-line-subtle pt-2.5">
          <span className="text-cn-xs text-ink-2">使用 SSL 加密连接</span>
          <Switch checked={value.ssl} onCheckedChange={(v) => set({ ssl: v })} />
        </div>
      </div>
    </div>
  );
}

export function DatabaseBackupPanel() {
  const current = useAuthStore((s) => s.current);
  const isAdmin = current?.role === 'owner' || current?.role === 'admin';

  const [token, setToken] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [verifying, setVerifying] = useState(false);

  const [config, setConfig] = useState<ConfigView | null>(null);
  const [records, setRecords] = useState<BackupRecord[]>([]);
  const [source, setSource] = useState<EndpointForm | null>(null);
  const [target, setTarget] = useState<EndpointForm | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<ScheduleMode>('daily');
  const [intervalHours, setIntervalHours] = useState('24');
  const [weekday, setWeekday] = useState('1');
  const [hour, setHour] = useState('2');
  const [minute, setMinute] = useState('30');

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [running, setRunning] = useState(false);
  const [testResult, setTestResult] = useState<{ source?: TestSide; target?: TestSide } | null>(null);

  const applyConfig = useCallback((cfg: ConfigView) => {
    setConfig(cfg);
    setSource(toForm(cfg.source));
    setTarget(toForm(cfg.target));
    setEnabled(Boolean(cfg.enabled));
    setMode(cfg.scheduleMode || 'daily');
    setIntervalHours(String(cfg.intervalHours ?? 24));
    setWeekday(String(cfg.weekday ?? 1));
    setHour(String(cfg.hour ?? 2));
    setMinute(String(cfg.minute ?? 30));
  }, []);

  const loadAll = useCallback(
    async (t: string) => {
      setLoading(true);
      try {
        const [cfg, recs] = await Promise.all([
          request<ConfigView>('get', 'backup/config', undefined, t),
          request<BackupRecord[]>('get', 'backup/records', undefined, t),
        ]);
        applyConfig(cfg);
        setRecords(Array.isArray(recs) ? recs : []);
      } catch (err: any) {
        const msg = err?.message || '加载失败';
        toast.error(msg);
        if (msg.includes('二次验证')) setToken(null);
      } finally {
        setLoading(false);
      }
    },
    [applyConfig]
  );

  // 进入页面即要求二次验证（仅管理员）
  useEffect(() => {
    if (isAdmin && !token) setVerifyOpen(true);
  }, [isAdmin, token]);

  const handleVerify = async () => {
    if (!password) {
      toast.error('请输入当前管理员账号密码');
      return;
    }
    setVerifying(true);
    try {
      const res = await request<{ token: string }>('post', 'backup/verify', { password });
      setToken(res.token);
      setVerifyOpen(false);
      setPassword('');
      await loadAll(res.token);
      toast.success('验证通过，10 分钟内有效');
    } catch (err: any) {
      toast.error(err?.message || '验证失败');
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async () => {
    if (!token || !source || !target) return;
    if (enabled && (!source.host || !source.database || !source.user)) {
      toast.error('请填写完整的源数据库连接参数');
      return;
    }
    if (enabled && (!target.host || !target.database || !target.user)) {
      toast.error('请填写完整的备份数据库连接参数');
      return;
    }
    setSaving(true);
    try {
      const cfg = await request<ConfigView>(
        'put',
        'backup/config',
        {
          enabled,
          source: fromForm(source),
          target: fromForm(target),
          scheduleMode: mode,
          intervalHours: Number(intervalHours) || 24,
          weekday: Number(weekday) || 1,
          hour: Number(hour) || 2,
          minute: Number(minute) || 30,
        },
        token
      );
      applyConfig(cfg);
      setTestResult(null);
      toast.success('备份配置已保存');
    } catch (err: any) {
      toast.error(err?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (scope: 'source' | 'target' | 'both') => {
    if (!token || !source || !target) return;
    setTesting(true);
    try {
      const result = await request<{ source?: TestSide; target?: TestSide }>(
        'post',
        'backup/test',
        { scope, source: fromForm(source), target: fromForm(target) },
        token
      );
      setTestResult(result);
      const failSide = Object.entries(result).filter(([, v]) => v && !v.ok);
      if (failSide.length === 0) toast.success('数据库连接测试通过');
      else toast.error('部分连接测试未通过，请查看下方结果');
    } catch (err: any) {
      toast.error(err?.message || '测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleRun = async () => {
    if (!token) return;
    setRunning(true);
    try {
      const result = await request<{ tables: number; rows: number; durationMs: number }>(
        'post',
        'backup/run',
        undefined,
        token,
        { timeout: 600000 }
      );
      toast.success(`备份完成：${result.tables} 张表 / ${result.rows} 行`);
      await loadAll(token);
    } catch (err: any) {
      toast.error(err?.message || '备份失败');
    } finally {
      setRunning(false);
    }
  };

  const relock = () => {
    setToken(null);
    setConfig(null);
    setRecords([]);
    setTestResult(null);
    setSource(null);
    setTarget(null);
  };

  const scheduleText = useMemo(() => {
    if (mode === 'hourly') return `每 ${Number(intervalHours) || 1} 小时`;
    if (mode === 'weekly') return `每周${WEEKDAYS[(Number(weekday) || 1) - 1]} ${pad(Number(hour) || 0)}:${pad(Number(minute) || 0)}`;
    return `每天 ${pad(Number(hour) || 0)}:${pad(Number(minute) || 0)}`;
  }, [mode, intervalHours, weekday, hour, minute]);

  const lastRunText = config?.lastRunAt
    ? `${dayjs(config.lastRunAt).format('YYYY-MM-DD HH:mm')}（${config.lastStatus === 'success' ? '成功' : '失败'}）`
    : '暂无执行记录';

  if (!isAdmin) {
    return (
      <SectionCard title="数据库备份" hint="仅管理员账号可用">
        <div className="flex items-center gap-2 text-cn-sm text-ink-2">
          <Lock className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
          当前账号不是管理员，无法查看或操作数据库备份。
        </div>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <Dialog open={verifyOpen} onOpenChange={setVerifyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>管理员二次验证</DialogTitle>
            <DialogDescription>
              数据库备份涉及生产数据，请输入当前登录管理员账号的密码。验证通过后 10 分钟内可操作。
            </DialogDescription>
          </DialogHeader>
          <Input
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder="管理员账户密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleVerify();
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setVerifyOpen(false)}>
              取消
            </Button>
            <Button disabled={verifying} onClick={handleVerify}>
              {verifying ? '验证中…' : '验证'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {!token ? (
        <SectionCard title="数据库备份" hint="仅管理员可用 · 需二次验证">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" strokeWidth={1.5} />
              <div>
                <p className="text-cn-sm text-ink">备份管理已锁定</p>
                <p className="mt-0.5 text-cn-xs text-ink-3">
                  输入管理员账户密码后可配置源库/备份库连接、备份频率并手动执行备份。
                </p>
              </div>
            </div>
            <Button onClick={() => setVerifyOpen(true)}>
              <ShieldCheck className="mr-1 h-4 w-4" strokeWidth={1.5} /> 管理员验证
            </Button>
          </div>
        </SectionCard>
      ) : (
        <SectionCard
          title="数据库备份"
          hint={loading ? '正在加载配置…' : '管理员专用 · 二次验证已通过（10 分钟内有效）'}
          extra={
            <Button variant="outline" onClick={relock}>
              <Lock className="mr-1 h-4 w-4" strokeWidth={1.5} /> 锁定
            </Button>
          }
        >
          {!source || !target ? (
            <p className="py-6 text-center text-cn-sm text-ink-3">加载中…</p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-control border border-line px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-cn-sm text-ink">启用定时备份</p>
                  <p className="text-cn-xs text-ink-3">关闭后只保留手动备份，定时任务不再自动执行</p>
                </div>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <EndpointBlock
                  title="源数据库（要备份的库）"
                  value={source}
                  hasPassword={Boolean(config?.source.hasPassword)}
                  onChange={setSource}
                />
                <EndpointBlock
                  title="备份数据库（目标库）"
                  value={target}
                  hasPassword={Boolean(config?.target.hasPassword)}
                  onChange={setTarget}
                />
              </div>

              <div className="rounded-control border border-line px-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-cn-xs text-ink-2">备份频率</p>
                  <StatusTag tone="neutral">{scheduleText}</StatusTag>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(
                    [
                      ['hourly', '按小时'],
                      ['daily', '每天'],
                      ['weekly', '每周'],
                    ] as const
                  ).map(([value, label]) => (
                    <FilterChip key={value} active={mode === value} onClick={() => setMode(value)}>
                      {label}
                    </FilterChip>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  {mode === 'hourly' && (
                    <Field label="间隔（小时）" className="w-32">
                      <Input
                        className="num"
                        type="number"
                        min={1}
                        max={168}
                        value={intervalHours}
                        onChange={(e) => setIntervalHours(e.target.value)}
                      />
                    </Field>
                  )}
                  {mode === 'weekly' && (
                    <Field label="星期" className="w-32">
                      <Select value={weekday} onValueChange={setWeekday}>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WEEKDAYS.map((label, i) => (
                            <SelectItem key={label} value={String(i + 1)}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                  {mode !== 'hourly' && (
                    <>
                      <Field label="时" className="w-20">
                        <Input
                          className="num"
                          type="number"
                          min={0}
                          max={23}
                          value={hour}
                          onChange={(e) => setHour(e.target.value)}
                        />
                      </Field>
                      <Field label="分" className="w-20">
                        <Input
                          className="num"
                          type="number"
                          min={0}
                          max={59}
                          value={minute}
                          onChange={(e) => setMinute(e.target.value)}
                        />
                      </Field>
                    </>
                  )}
                </div>
                <p className="mt-2 text-cn-xs text-ink-3">
                  最近一次：{lastRunText}
                  {config?.enabled ? ' · 定时任务已启用' : ' · 定时任务未启用'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle pt-3">
                <Button disabled={saving} onClick={handleSave}>
                  <Save className="mr-1 h-4 w-4" strokeWidth={1.5} /> {saving ? '保存中…' : '保存配置'}
                </Button>
                <Button variant="outline" disabled={testing} onClick={() => handleTest('both')}>
                  <PlugZap className="mr-1 h-4 w-4" strokeWidth={1.5} /> {testing ? '测试中…' : '测试连接'}
                </Button>
                <Button variant="outline" disabled={running} onClick={handleRun}>
                  <RefreshCw className={`mr-1 h-4 w-4 ${running ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                  {running ? '备份中…' : '立即备份'}
                </Button>
                <span className="text-cn-xs text-ink-3">备份为全量覆盖，执行期间请勿关闭服务。</span>
              </div>

              {testResult && (
                <div className="grid grid-cols-1 gap-2 border-t border-line-subtle pt-3 sm:grid-cols-2">
                  {(['source', 'target'] as const).map((side) => {
                    const item = testResult[side];
                    if (!item) return null;
                    return (
                      <div key={side} className="rounded-control bg-raised px-3 py-2 text-cn-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-ink">{side === 'source' ? '源数据库' : '备份数据库'}</span>
                          <StatusTag tone={item.ok ? 'ok' : 'bad'}>{item.ok ? '连接成功' : '连接失败'}</StatusTag>
                        </div>
                        {item.ok ? (
                          <div className="mt-1 space-y-0.5 text-ink-2">
                            <p className="truncate" title={`${item.host} / ${item.database}`}>
                              {item.host} / {item.database}
                            </p>
                            <p className="text-ink-3">
                              公共表 <span className="num text-ink-2">{item.tables}</span> 张
                              {item.ip ? ` · IP ${item.ip}` : ''}
                            </p>
                            <p className="text-ink-3">
                              连接时延{' '}
                              <span className="num text-ink-2">{item.latencyMs ?? '—'} ms</span>
                              {typeof item.queryMs === 'number' ? `（查询 ${item.queryMs} ms）` : ''}
                            </p>
                            <p className="text-ink-3">
                              数据库所在地 <span className="text-ink-2">{item.location || '未知'}</span>
                            </p>
                          </div>
                        ) : (
                          <p className="mt-1 text-ink-2">{item.message}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </SectionCard>
      )}

      {token && (
        <SectionCard title="备份记录" hint="最近 20 次手动或定时备份" padding={false}>
          {records.length === 0 ? (
            <p className="px-5 py-8 text-center text-cn-sm text-ink-3">还没有备份记录</p>
          ) : (
            <div className="scroll-thin max-h-[360px] overflow-y-auto">
              <table className="w-full border-collapse text-cn-xs">
                <thead className="sticky top-0 bg-raised text-ink-2">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">开始时间</th>
                    <th className="px-3 py-2 text-left font-medium">方式</th>
                    <th className="px-3 py-2 text-left font-medium">状态</th>
                    <th className="px-3 py-2 text-right font-medium">表 / 行</th>
                    <th className="px-3 py-2 text-right font-medium">耗时</th>
                    <th className="px-4 py-2 text-left font-medium">说明</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r._id} className="border-t border-line-subtle">
                      <td className="num px-4 py-2 text-ink">
                        {r.startedAt ? dayjs(r.startedAt).format('YYYY-MM-DD HH:mm:ss') : '—'}
                      </td>
                      <td className="px-3 py-2 text-ink-2">{r.triggerType === 'schedule' ? '定时' : '手动'}</td>
                      <td className="px-3 py-2">
                        <StatusTag
                          tone={r.status === 'success' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'}
                        >
                          {r.status === 'success' ? '成功' : r.status === 'failed' ? '失败' : '执行中'}
                        </StatusTag>
                      </td>
                      <td className="num px-3 py-2 text-right text-ink-2">
                        {r.tables} / {r.rows}
                      </td>
                      <td className="num px-3 py-2 text-right text-ink-3">
                        {(r.durationMs / 1000).toFixed(1)}s
                      </td>
                      <td className="max-w-[280px] truncate px-4 py-2 text-ink-3" title={r.message}>
                        {r.message || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
