'use client';

import { FormEvent, useCallback, useState, type ReactNode } from 'react';

type Identity = {
  id?: string;
  name?: string;
  email?: string;
  role?: string;
  via?: 'db' | 'env';
};

type ConfigData = {
  source?: string;
  active?: {
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    ssl?: boolean;
    hasPassword?: boolean;
  };
  pool?: { max?: number; idleTimeoutMillis?: number; connectionTimeoutMillis?: number };
  dbRuntime?: { endpoint?: { host?: string; database?: string }; updatedAt?: string } | null;
  poolStatus?: Record<string, unknown>;
  server?: { node?: string; uptimeSec?: number; now?: string };
  admin?: Identity;
};

type AuditItem = {
  _id: string;
  created_at: string;
  action: string;
  status: 'success' | 'failure' | string;
  actor_name?: string | null;
  actor_email?: string | null;
  actor_via?: string | null;
  ip?: string | null;
  message?: string | null;
};

type MetricsData = {
  collectedAt: string;
  host: { hostname: string; platform: string; arch: string; uptimeSec: number };
  cpu: { model: string; cores: number; usagePercent: number };
  memory: { totalBytes: number; freeBytes: number; usedBytes: number; usedPercent: number };
  disk: {
    path: string;
    totalBytes: number;
    freeBytes: number;
    availableBytes: number;
    usedBytes: number;
    usedPercent: number;
  } | null;
  process: {
    pid: number;
    node: string;
    uptimeSec: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
  };
};

const styles = {
  page: { minHeight: '100vh', padding: '32px 20px' },
  shell: { width: 'min(960px, 100%)', margin: '0 auto' },
  card: {
    background: '#fff',
    border: '1px solid #e3e8f0',
    borderRadius: 16,
    padding: 28,
    boxShadow: '0 18px 50px rgba(20, 33, 61, 0.07)',
  },
  title: { margin: 0, fontSize: 24, fontWeight: 800 },
  subtitle: { margin: '8px 0 24px', color: '#667085', lineHeight: 1.7, fontSize: 14 },
  formGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 12, alignItems: 'end' },
  field: { display: 'grid', gap: 6 },
  label: { fontSize: 12, color: '#475467', fontWeight: 700 },
  input: {
    height: 42,
    borderRadius: 10,
    border: '1px solid #d0d5dd',
    padding: '0 12px',
    fontSize: 14,
    outline: 'none',
  },
  button: {
    height: 42,
    padding: '0 18px',
    border: 0,
    borderRadius: 10,
    background: '#0b5fff',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
  },
  secondaryButton: {
    height: 36,
    padding: '0 14px',
    border: '1px solid #d0d5dd',
    borderRadius: 9,
    background: '#fff',
    color: '#344054',
    fontWeight: 700,
    cursor: 'pointer',
  },
  error: {
    marginTop: 14,
    padding: '10px 12px',
    borderRadius: 10,
    background: '#fff1f0',
    color: '#b42318',
    fontSize: 13,
  },
  notice: {
    marginTop: 16,
    padding: '12px 14px',
    borderRadius: 10,
    background: '#eff6ff',
    color: '#1d4ed8',
    fontSize: 13,
    lineHeight: 1.6,
  },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 },
  infoCard: { border: '1px solid #e3e8f0', borderRadius: 14, padding: 18, background: '#fbfcfe' },
  infoTitle: { fontSize: 13, color: '#667085', fontWeight: 800, marginBottom: 12 },
  row: { display: 'flex', justifyContent: 'space-between', gap: 16, padding: '7px 0', fontSize: 13 },
  key: { color: '#667085' },
  value: { color: '#101828', fontWeight: 700, textAlign: 'right' as const, wordBreak: 'break-all' as const },
  headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 20 },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    height: 24,
    padding: '0 9px',
    borderRadius: 999,
    background: '#ecfdf3',
    color: '#027a48',
    fontSize: 12,
    fontWeight: 800,
  },
  mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  auditCard: {
    marginTop: 14,
    border: '1px solid #e3e8f0',
    borderRadius: 14,
    padding: 18,
    background: '#fbfcfe',
  },
  tableWrap: { overflowX: 'auto' as const, marginTop: 10 },
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13, minWidth: 760 },
  th: {
    textAlign: 'left' as const,
    color: '#667085',
    fontWeight: 800,
    padding: '9px 10px',
    borderBottom: '1px solid #e3e8f0',
    whiteSpace: 'nowrap' as const,
  },
  td: {
    padding: '10px',
    borderBottom: '1px solid #eef1f6',
    verticalAlign: 'top' as const,
    color: '#1d2939',
  },
  successPill: {
    display: 'inline-flex',
    borderRadius: 999,
    padding: '2px 8px',
    background: '#ecfdf3',
    color: '#027a48',
    fontWeight: 800,
    fontSize: 12,
  },
  failurePill: {
    display: 'inline-flex',
    borderRadius: 999,
    padding: '2px 8px',
    background: '#fff1f0',
    color: '#b42318',
    fontWeight: 800,
    fontSize: 12,
  },
  metricGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: 12,
    marginBottom: 14,
  },
  metricCard: {
    border: '1px solid #e3e8f0',
    borderRadius: 14,
    padding: 16,
    background: '#fbfcfe',
  },
  metricLabel: { fontSize: 12, color: '#667085', fontWeight: 800, marginBottom: 8 },
  metricValue: { fontSize: 22, fontWeight: 850, color: '#101828', lineHeight: 1.2 },
  metricHint: { fontSize: 12, color: '#667085', marginTop: 7, lineHeight: 1.5, wordBreak: 'break-all' as const },
  progressTrack: { height: 8, borderRadius: 999, background: '#e9eef6', overflow: 'hidden', marginTop: 10 },
  progressBar: (percent: number) => ({
    height: '100%',
    width: `${Math.max(0, Math.min(100, percent))}%`,
    background: percent >= 90 ? '#d92d20' : percent >= 75 ? '#f79009' : '#0b5fff',
    borderRadius: 999,
  }),
};

function formatUptime(sec?: number) {
  const value = Number(sec || 0);
  if (!value) return '—';
  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分钟`;
}

function formatDateTime(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes?: number | null) {
  const value = Number(bytes || 0);
  if (!value) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

const ACTION_LABELS: Record<string, string> = {
  'ops.login.success': '运维登录成功',
  'ops.login.failure': '运维登录失败',
  'ops.db_config.test': '数据库连接测试',
  'ops.db_config.save': '数据库配置保存',
  'ops.db_config.reset': '恢复默认数据库配置',
  'ops.capability.declare': '能力版本声明',
  'ops.capability.publish': '能力版本发布',
  'ops.capability.activate': '能力租户启停',
  'ops.frontend.registry': '前端能力上报',
};

function InfoCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={styles.infoCard}>
      <div style={styles.infoTitle}>{title}</div>
      {children}
    </section>
  );
}

function Row({ label, value, mono = false }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div style={styles.row}>
      <span style={styles.key}>{label}</span>
      <span style={{ ...styles.value, ...(mono ? styles.mono : {}) }}>{value || '—'}</span>
    </div>
  );
}

function MetricCard({
  label,
  value,
  hint,
  percent,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  percent?: number;
}) {
  return (
    <section style={styles.metricCard}>
      <div style={styles.metricLabel}>{label}</div>
      <div style={styles.metricValue}>{value}</div>
      {typeof percent === 'number' && (
        <div style={styles.progressTrack}>
          <div style={styles.progressBar(percent)} />
        </div>
      )}
      {hint && <div style={styles.metricHint}>{hint}</div>}
    </section>
  );
}

function MetricsGrid({ metrics }: { metrics: MetricsData | null }) {
  if (!metrics) return null;
  return (
    <div style={styles.metricGrid}>
      <MetricCard
        label="CPU"
        value={`${metrics.cpu.usagePercent}%`}
        percent={metrics.cpu.usagePercent}
        hint={`${metrics.cpu.cores} 核 · ${metrics.cpu.model}`}
      />
      <MetricCard
        label="内存"
        value={`${metrics.memory.usedPercent}%`}
        percent={metrics.memory.usedPercent}
        hint={`${formatBytes(metrics.memory.usedBytes)} / ${formatBytes(metrics.memory.totalBytes)}`}
      />
      <MetricCard
        label="磁盘（服务目录）"
        value={metrics.disk ? `${metrics.disk.usedPercent}%` : '不可用'}
        percent={metrics.disk?.usedPercent}
        hint={
          metrics.disk
            ? `${formatBytes(metrics.disk.usedBytes)} / ${formatBytes(metrics.disk.totalBytes)} · 可用 ${formatBytes(metrics.disk.availableBytes)}`
            : '当前运行环境未提供文件系统统计'
        }
      />
      <MetricCard
        label="Node 进程"
        value={formatBytes(metrics.process.rssBytes)}
        hint={`PID ${metrics.process.pid} · ${metrics.process.node} · 运行 ${formatUptime(metrics.process.uptimeSec)}`}
      />
    </div>
  );
}

function AuditTable({ items, loading }: { items: AuditItem[]; loading: boolean }) {
  return (
    <section style={styles.auditCard}>
      <div style={styles.infoTitle}>最近运维审计</div>
      <div style={styles.tableWrap}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>时间</th>
              <th style={styles.th}>事件</th>
              <th style={styles.th}>操作者</th>
              <th style={styles.th}>来源 IP</th>
              <th style={styles.th}>结果</th>
              <th style={styles.th}>说明</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td style={styles.td} colSpan={6}>
                  {loading ? '加载中…' : '暂无审计记录'}
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item._id}>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                    {formatDateTime(item.created_at)}
                  </td>
                  <td style={styles.td}>
                    <div style={{ fontWeight: 700 }}>
                      {ACTION_LABELS[item.action] || item.action}
                    </div>
                    <div style={{ ...styles.key, fontSize: 12, marginTop: 2 }}>{item.action}</div>
                  </td>
                  <td style={styles.td}>
                    <div>{item.actor_name || item.actor_email || '未知'}</div>
                    {item.actor_email && item.actor_name && (
                      <div style={{ ...styles.key, fontSize: 12 }}>{item.actor_email}</div>
                    )}
                    {item.actor_via && (
                      <div style={{ ...styles.key, fontSize: 12 }}>来源：{item.actor_via}</div>
                    )}
                  </td>
                  <td style={{ ...styles.td, ...styles.mono }}>{item.ip || '—'}</td>
                  <td style={styles.td}>
                    <span style={item.status === 'success' ? styles.successPill : styles.failurePill}>
                      {item.status === 'success' ? '成功' : '失败'}
                    </span>
                  </td>
                  <td style={styles.td}>{item.message || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type GateCheck = { key: string; label: string; detail: string; passed: boolean };
type CapabilityActivation = { id: string; tenantId: string; enabled: boolean; activatedAt: string };
type CapabilityVersion = {
  id: string;
  version: string;
  gatePassed: boolean;
  gate: GateCheck[] | null;
  published: boolean;
  publishedAt: string | null;
  activations: CapabilityActivation[];
};
type CapabilityItem = {
  id: string;
  code: string;
  name: string;
  kind: string;
  status: string;
  updatedAt: string;
  versions: CapabilityVersion[];
};
type CapabilityData = {
  backendVersion: string;
  frontend: { appVersion: string; components: string[]; reportedAt: string } | null;
  items: CapabilityItem[];
};

function CapabilityPanel({
  data,
  loading,
  error,
}: {
  data: CapabilityData | null;
  loading: boolean;
  error: string;
}) {
  const items = data?.items || [];
  const failed = (version: CapabilityVersion) =>
    (version.gate || []).filter((check) => !check.passed);

  return (
    <section style={styles.auditCard}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <div style={styles.infoTitle}>能力注册中心（发布门禁）</div>
        <div style={{ ...styles.key, fontSize: 12 }}>
          后端 {data?.backendVersion || '—'} · 前端{' '}
          {data?.frontend ? data.frontend.appVersion : '未上报'}
        </div>
      </div>

      {error && <div style={styles.error}>{error}</div>}

      <div style={styles.tableWrap}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>能力</th>
              <th style={styles.th}>版本</th>
              <th style={styles.th}>状态</th>
              <th style={styles.th}>门禁</th>
              <th style={styles.th}>已启用租户</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td style={styles.td} colSpan={5}>
                  {loading ? '加载中…' : '暂无登记能力（未有任何能力声明）'}
                </td>
              </tr>
            ) : (
              items.flatMap((item) =>
                (item.versions.length ? item.versions : [null]).map((version, index) => {
                  const blocked = version ? failed(version) : [];
                  return (
                    <tr key={`${item.id}-${version?.id || 'empty'}`}>
                      <td style={styles.td}>
                        {index === 0 && (
                          <>
                            <div style={{ fontWeight: 700 }}>{item.name}</div>
                            <div style={{ ...styles.key, fontSize: 12, ...styles.mono }}>{item.code}</div>
                          </>
                        )}
                      </td>
                      <td style={{ ...styles.td, ...styles.mono }}>{version?.version || '—'}</td>
                      <td style={styles.td}>
                        {!version ? (
                          '—'
                        ) : version.published ? (
                          <span style={styles.successPill}>已发布</span>
                        ) : (
                          <span style={styles.failurePill}>草稿</span>
                        )}
                      </td>
                      <td style={styles.td}>
                        {!version ? (
                          '—'
                        ) : version.gatePassed ? (
                          <span style={styles.successPill}>通过 7 项</span>
                        ) : (
                          <>
                            <span style={styles.failurePill}>未通过</span>
                            <div style={{ ...styles.key, fontSize: 12, marginTop: 4 }}>
                              {blocked.map((check) => `${check.label}：${check.detail}`).join('；')}
                            </div>
                          </>
                        )}
                      </td>
                      <td style={styles.td}>
                        {version?.activations.length
                          ? version.activations
                              .map((activation) => `${activation.tenantId}${activation.enabled ? '' : '（停用）'}`)
                              .join('、')
                          : '—'}
                      </td>
                    </tr>
                  );
                })
              )
            )}
          </tbody>
        </table>
      </div>

      {data?.frontend && (
        <div style={{ ...styles.key, fontSize: 12, marginTop: 10, lineHeight: 1.6 }}>
          前端已注册 {data.frontend.components.length} 个组件 · 上报时间 {formatDateTime(data.frontend.reportedAt)}
        </div>
      )}
    </section>
  );
}

type WorkflowVersionItem = {
  id: string;
  version: string;
  gatePassed: boolean;
  gate: GateCheck[] | null;
  published: boolean;
  publishedAt: string | null;
  stepCount: number;
};
type WorkflowBindingItem = {
  tenantId: string;
  versionId: string;
  status: string;
  boundAt: string;
  note: string | null;
};
type WorkflowTemplate = {
  templateCode: string;
  module: string;
  versions: WorkflowVersionItem[];
  bindings: WorkflowBindingItem[];
};
type WorkflowData = {
  guardrails: Record<string, { mandatory: string[]; order: string[][] }>;
  templates: WorkflowTemplate[];
};

function WorkflowPanel({
  data,
  loading,
  error,
}: {
  data: WorkflowData | null;
  loading: boolean;
  error: string;
}) {
  const templates = data?.templates || [];
  const guardrails = data?.guardrails || {};
  const versionLabel = (template: WorkflowTemplate, versionId: string) =>
    template.versions.find((v) => v.id === versionId)?.version || '—';

  return (
    <section style={styles.auditCard}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <div style={styles.infoTitle}>租户流程编排（原子能力 + 版本绑定）</div>
        <div style={{ ...styles.key, fontSize: 12 }}>{templates.length} 个流程模板</div>
      </div>

      {error && <div style={styles.error}>{error}</div>}

      <div style={{ ...styles.key, fontSize: 12, margin: '8px 0', lineHeight: 1.7 }}>
        核心约束（任何租户流程都不可绕过）：
        {Object.entries(guardrails).map(([module, rule]) => (
          <div key={module}>
            {module} → 必需 {rule.mandatory.join('、')}
            {rule.order.length
              ? `；顺序 ${rule.order.map(([a, b]) => `${a} → ${b}`).join('，')}`
              : ''}
          </div>
        ))}
      </div>

      <div style={styles.tableWrap}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>流程模板</th>
              <th style={styles.th}>版本</th>
              <th style={styles.th}>步骤</th>
              <th style={styles.th}>门禁</th>
              <th style={styles.th}>绑定租户</th>
            </tr>
          </thead>
          <tbody>
            {templates.length === 0 ? (
              <tr>
                <td style={styles.td} colSpan={5}>
                  {loading ? '加载中…' : '暂无流程模板（未声明任何租户流程）'}
                </td>
              </tr>
            ) : (
              templates.flatMap((template) =>
                (template.versions.length ? template.versions : [null]).map((version, index) => {
                  const blocked = (version?.gate || []).filter((check) => !check.passed);
                  return (
                    <tr key={`${template.templateCode}-${version?.id || 'empty'}`}>
                      <td style={styles.td}>
                        {index === 0 && (
                          <>
                            <div style={{ ...styles.key, ...styles.mono }}>{template.templateCode}</div>
                            <div style={{ ...styles.key, fontSize: 12 }}>模块 {template.module}</div>
                          </>
                        )}
                      </td>
                      <td style={{ ...styles.td, ...styles.mono }}>{version?.version || '—'}</td>
                      <td style={styles.td}>{version ? `${version.stepCount} 步` : '—'}</td>
                      <td style={styles.td}>
                        {!version ? (
                          '—'
                        ) : version.gatePassed ? (
                          <span style={styles.successPill}>通过 6 项</span>
                        ) : (
                          <>
                            <span style={styles.failurePill}>未通过</span>
                            <div style={{ ...styles.key, fontSize: 12, marginTop: 4 }}>
                              {blocked.map((check) => `${check.label}：${check.detail}`).join('；')}
                            </div>
                          </>
                        )}
                      </td>
                      <td style={styles.td}>
                        {index === 0 && template.bindings.length
                          ? template.bindings
                              .map(
                                (binding) =>
                                  `${binding.tenantId} → ${versionLabel(template, binding.versionId)}${
                                    binding.status === 'active' ? '' : '（停用）'
                                  }`
                              )
                              .join('、')
                          : index === 0
                            ? '—'
                            : ''}
                      </td>
                    </tr>
                  );
                })
              )
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function OpsAdminPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [data, setData] = useState<ConfigData | null>(null);
  const [auditItems, setAuditItems] = useState<AuditItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [metrics, setMetrics] = useState<MetricsData | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilityData | null>(null);
  const [capabilityLoading, setCapabilityLoading] = useState(false);
  const [capabilityError, setCapabilityError] = useState('');
  const [workflows, setWorkflows] = useState<WorkflowData | null>(null);
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [workflowError, setWorkflowError] = useState('');

  const loadConfig = useCallback(async (accessToken: string) => {
    const res = await fetch('/api/server-admin/config', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    const body = await res.json().catch(() => null);
    if (res.status === 401) {
      setToken('');
      setData(null);
      throw new Error('登录已过期，请重新验证');
    }
    if (!res.ok || body?.success === false) {
      throw new Error(body?.message || `读取服务状态失败（HTTP ${res.status}）`);
    }
    setData((body.result || {}) as ConfigData);
  }, []);

  const loadAudit = useCallback(async (accessToken: string) => {
    setAuditLoading(true);
    setAuditError('');
    try {
      const res = await fetch('/api/server-admin/audit?limit=50', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setToken('');
        setData(null);
        setAuditItems([]);
        throw new Error('登录已过期，请重新验证');
      }
      if (!res.ok || body?.success === false) {
        throw new Error(body?.message || `读取审计记录失败（HTTP ${res.status}）`);
      }
      setAuditItems((body.result?.items || []) as AuditItem[]);
    } catch (err: any) {
      setAuditItems([]);
      setAuditError(err?.message || '读取审计记录失败');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadMetrics = useCallback(async (accessToken: string) => {
    try {
      const res = await fetch('/api/server-admin/metrics', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setToken('');
        setData(null);
        setAuditItems([]);
        setMetrics(null);
        return;
      }
      if (!res.ok || body?.success === false) {
        throw new Error(body?.message || '读取运行指标失败');
      }
      setMetrics((body.result || null) as MetricsData | null);
    } catch {
      setMetrics(null);
    }
  }, []);

  const loadCapabilities = useCallback(async (accessToken: string) => {
    setCapabilityLoading(true);
    setCapabilityError('');
    try {
      const res = await fetch('/api/server-admin/capabilities', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setToken('');
        setData(null);
        setCapabilities(null);
        throw new Error('登录已过期，请重新验证');
      }
      if (!res.ok || body?.success === false) {
        throw new Error(body?.message || `读取能力注册失败（HTTP ${res.status}）`);
      }
      setCapabilities((body.result || null) as CapabilityData | null);
    } catch (err: any) {
      setCapabilities(null);
      setCapabilityError(err?.message || '读取能力注册失败');
    } finally {
      setCapabilityLoading(false);
    }
  }, []);

  const loadWorkflows = useCallback(async (accessToken: string) => {
    setWorkflowLoading(true);
    setWorkflowError('');
    try {
      const res = await fetch('/api/server-admin/workflows', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setToken('');
        setData(null);
        setWorkflows(null);
        throw new Error('登录已过期，请重新验证');
      }
      if (!res.ok || body?.success === false) {
        throw new Error(body?.message || `读取流程编排失败（HTTP ${res.status}）`);
      }
      setWorkflows((body.result || null) as WorkflowData | null);
    } catch (err: any) {
      setWorkflows(null);
      setWorkflowError(err?.message || '读取流程编排失败');
    } finally {
      setWorkflowLoading(false);
    }
  }, []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const loginRes = await fetch('/api/server-admin/env-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const loginBody = await loginRes.json().catch(() => null);
      if (!loginRes.ok || loginBody?.success === false || !loginBody?.result?.token) {
        throw new Error(loginBody?.message || `登录失败（HTTP ${loginRes.status}）`);
      }
      const accessToken = loginBody.result.token as string;
      setToken(accessToken);
      await loadConfig(accessToken);
      setPassword('');
      await Promise.all([loadAudit(accessToken), loadMetrics(accessToken), loadCapabilities(accessToken), loadWorkflows(accessToken)]);
    } catch (err: any) {
      setToken('');
      setData(null);
      setError(err?.message || '登录失败');
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    if (!token || loading) return;
    setLoading(true);
    setError('');
    try {
      await loadConfig(token);
      await Promise.all([loadAudit(token), loadMetrics(token), loadCapabilities(token), loadWorkflows(token)]);
    } catch (err: any) {
      setError(err?.message || '刷新失败');
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    setToken('');
    setData(null);
    setAuditItems([]);
    setAuditError('');
    setMetrics(null);
    setCapabilities(null);
    setCapabilityError('');
    setWorkflows(null);
    setWorkflowError('');
    setPassword('');
    setError('');
  };

  const active = data?.active;
  const pool = data?.pool;
  const server = data?.server;
  const dbRuntime = data?.dbRuntime;

  return (
    <main style={styles.page}>
      <div style={styles.shell}>
        <section style={styles.card}>
          <div style={styles.headerRow}>
            <div>
              <h1 style={styles.title}>服务器运维控制台</h1>
              <p style={styles.subtitle}>
                独立环境变量凭据入口。数据库连接、备份与恢复等高危操作仍由服务端接口鉴权和审计约束。
              </p>
            </div>
            {token && <span style={styles.badge}>已验证 · 2 小时有效</span>}
          </div>

          {!token ? (
            <>
              <form style={styles.formGrid} onSubmit={onSubmit}>
                <label style={styles.field}>
                  <span style={styles.label}>运维账号</span>
                  <input
                    style={styles.input}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    placeholder="OPS_ADMIN_USER"
                  />
                </label>
                <label style={styles.field}>
                  <span style={styles.label}>运维密码</span>
                  <input
                    style={styles.input}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="OPS_ADMIN_PASSWORD"
                  />
                </label>
                <button style={{ ...styles.button, opacity: loading ? 0.7 : 1 }} disabled={loading}>
                  {loading ? '验证中…' : '登录'}
                </button>
              </form>
              {error && <div style={styles.error}>{error}</div>}
              <div style={styles.notice}>
                未配置 <code>OPS_ADMIN_USER / OPS_ADMIN_PASSWORD</code> 时，可兼容使用
                <code> SERVER_ADMIN_USER / SERVER_ADMIN_PASSWORD</code>。本入口不接受业务数据库账号密码。
              </div>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 10, marginBottom: 18 }}>
                <button style={styles.secondaryButton} onClick={refresh} disabled={loading}>
                  {loading ? '刷新中…' : '刷新状态'}
                </button>
                <button style={styles.secondaryButton} onClick={logout}>
                  退出
                </button>
              </div>
              {error && <div style={styles.error}>{error}</div>}

              <MetricsGrid metrics={metrics} />

              <div style={styles.grid}>
                <InfoCard title="认证身份">
                  <Row label="名称" value={data?.admin?.name || 'Ops Admin'} />
                  <Row label="账号" value={data?.admin?.email} mono />
                  <Row label="来源" value={data?.admin?.via === 'env' ? '环境变量' : data?.admin?.via} />
                  <Row label="角色" value={data?.admin?.role} />
                </InfoCard>

                <InfoCard title="当前数据库连接">
                  <Row label="主机" value={active?.host} mono />
                  <Row label="端口" value={active?.port} />
                  <Row label="数据库" value={active?.database} mono />
                  <Row label="用户" value={active?.user} mono />
                  <Row label="SSL" value={active?.ssl ? '开启' : '关闭'} />
                  <Row label="密码" value={active?.hasPassword ? '已配置' : '未配置'} />
                </InfoCard>

                <InfoCard title="连接池与运行时覆盖">
                  <Row label="最大连接数" value={pool?.max} />
                  <Row label="空闲超时" value={pool?.idleTimeoutMillis ? `${pool.idleTimeoutMillis} ms` : '—'} />
                  <Row
                    label="连接超时"
                    value={pool?.connectionTimeoutMillis ? `${pool.connectionTimeoutMillis} ms` : '—'}
                  />
                  <Row label="DB 运行时配置" value={dbRuntime ? '已保存覆盖' : '使用环境变量'} />
                  {dbRuntime?.updatedAt && <Row label="更新时间" value={dbRuntime.updatedAt} mono />}
                </InfoCard>

                <InfoCard title="服务进程">
                  <Row label="Node" value={server?.node} mono />
                  <Row label="运行时长" value={formatUptime(server?.uptimeSec)} />
                  <Row label="服务器时间" value={server?.now} mono />
                </InfoCard>
              </div>

              {auditError && <div style={styles.error}>{auditError}</div>}
              <AuditTable items={auditItems} loading={auditLoading} />

              <CapabilityPanel
                data={capabilities}
                loading={capabilityLoading}
                error={capabilityError}
              />

              <WorkflowPanel data={workflows} loading={workflowLoading} error={workflowError} />

              <div style={styles.notice}>
                当前为控制平面第一阶段：独立登录、健康检查、只读运行状态与运维审计。数据库连接测试、保存和恢复操作复用既有
                <code> /api/server-admin/*</code> 受控接口，并记录成功/失败审计；备份恢复等高危操作将在后续切片接入二次确认与审计。
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
