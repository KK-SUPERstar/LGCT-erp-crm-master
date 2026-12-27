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

export default function OpsAdminPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [data, setData] = useState<ConfigData | null>(null);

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
    } catch (err: any) {
      setError(err?.message || '刷新失败');
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    setToken('');
    setData(null);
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

              <div style={styles.notice}>
                当前为控制平面第一阶段：独立登录、健康检查与只读运行状态。数据库备份配置、连接测试和恢复操作继续复用既有
                <code> /api/server-admin/*</code> 受控接口，后续按运维模块逐步接入。
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
