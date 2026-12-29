'use client';

import { useCallback, useState } from 'react';

/**
 * 后端自带的服务器管理页（/admin）。
 *
 * 与前端业务站完全独立：登录只走 /api/server-admin/env-login，
 * 只认部署环境变量里的 SERVER_ADMIN_USER / SERVER_ADMIN_PASSWORD，
 * 不查询 admins 表，也不依赖 ERP 业务登录态。
 */

interface PublicEndpoint {
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: boolean;
  hasPassword: boolean;
}

interface ServerConfig {
  active: PublicEndpoint;
  dbRuntime: { endpoint: PublicEndpoint; updatedAt: string } | null;
  poolStatus: {
    database?: string;
    version?: string;
    latencyMs?: number;
    total?: number;
    idle?: number;
    waiting?: number;
    configDb?: string;
    error?: string;
  };
  server: { node: string; uptimeSec: number; now: string };
}

interface DbForm {
  host: string;
  port: string;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  max: string;
  idleTimeoutMillis: string;
  connectionTimeoutMillis: string;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  background: '#0f1216',
  border: '1px solid #2c3138',
  borderRadius: 6,
  color: '#e6e8eb',
  padding: '8px 10px',
  fontSize: 13,
  outline: 'none',
};

const labelStyle: React.CSSProperties = { fontSize: 11, color: '#7d8590', display: 'block' };

const btn = (primary?: boolean, danger?: boolean): React.CSSProperties => ({
  cursor: 'pointer',
  borderRadius: 6,
  padding: '8px 13px',
  fontSize: 13,
  background: primary ? '#3b82f6' : 'transparent',
  color: primary ? '#fff' : danger ? '#f87171' : '#c9ced6',
  border: `1px solid ${primary ? '#3b82f6' : danger ? '#7f2c2c' : '#2c3138'}`,
});

const card: React.CSSProperties = {
  border: '1px solid #23272e',
  borderRadius: 10,
  background: '#12151a',
  padding: '18px 18px 16px',
  marginBottom: 14,
};

const metric: React.CSSProperties = {
  border: '1px solid #23272e',
  borderRadius: 8,
  padding: '9px 11px',
};

function fmtUptime(sec?: number) {
  const s = Number(sec || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d} 天 ${h} 小时`;
  if (h) return `${h} 小时 ${m} 分`;
  return `${m} 分`;
}

export default function AdminPage() {
  const [token, setToken] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [form, setForm] = useState<DbForm | null>(null);

  const apply = useCallback((cfg: ServerConfig) => {
    const ep = cfg.dbRuntime?.endpoint || cfg.active;
    setConfig(cfg);
    setForm({
      host: ep?.host || '',
      port: String(ep?.port || 5432),
      database: ep?.database || '',
      user: ep?.user || '',
      password: '',
      ssl: ep?.ssl !== false,
      max: '20',
      idleTimeoutMillis: '30000',
      connectionTimeoutMillis: '10000',
    });
  }, []);

  async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || `请求失败（${res.status}）`);
    }
    return data.result as T;
  }

  async function login() {
    setBusy(true);
    setNotice(null);
    try {
      const r = await fetch('/api/server-admin/env-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data?.success === false) throw new Error(data?.message || '登录失败');
      const t = data.result.token as string;
      setToken(t);
      setPassword('');
      const res = await fetch('/api/server-admin/config', {
        headers: { Authorization: `Bearer ${t}` },
      });
      const cfg = await res.json().catch(() => ({}));
      if (!res.ok || cfg?.success === false) throw new Error(cfg?.message || '读取配置失败');
      apply(cfg.result as ServerConfig);
      setNotice({ ok: true, text: '登录成功，会话 2 小时内有效' });
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function afterWrite(p: Promise<ServerConfig>, successText: string) {
    setBusy(true);
    setNotice(null);
    try {
      apply(await p);
      setNotice({ ok: true, text: successText });
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    setBusy(true);
    setNotice(null);
    try {
      const r = await call<{ endpoint: string; latencyMs: number; version: string }>(
        'POST',
        '/api/server-admin/test',
        payload
      );
      setNotice({ ok: true, text: `连接成功：${r.endpoint} · 耗时 ${r.latencyMs} ms` });
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const payload = form
    ? {
        host: form.host.trim(),
        port: Number(form.port) || 5432,
        database: form.database.trim(),
        user: form.user.trim(),
        password: form.password,
        ssl: form.ssl,
        pool: {
          max: Number(form.max) || 20,
          idleTimeoutMillis: Number(form.idleTimeoutMillis) || 30000,
          connectionTimeoutMillis: Number(form.connectionTimeoutMillis) || 10000,
        },
      }
    : undefined;

  if (!token) {
    return (
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0b0d10', color: '#e6e8eb', fontFamily: "'PingFang SC','Microsoft YaHei',sans-serif", padding: 24 }}>
        <div style={{ ...card, width: '100%', maxWidth: 380 }}>
          <h1 style={{ fontSize: 17, margin: '0 0 4px' }}>服务端管理登录</h1>
          <p style={{ fontSize: 12, color: '#8b939e', margin: '0 0 16px', lineHeight: 1.7 }}>
            仅接受部署环境变量中的服务端专用凭据，与 ERP 业务账号无关。
          </p>
          <label style={labelStyle}>账号</label>
          <input style={{ ...inputStyle, margin: '4px 0 12px' }} value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
          <label style={labelStyle}>密码</label>
          <input
            style={{ ...inputStyle, margin: '4px 0 16px' }}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void login();
            }}
          />
          <button style={{ ...btn(true), width: '100%' }} disabled={busy} onClick={login}>
            {busy ? '登录中…' : '登录'}
          </button>
          {notice && (
            <p style={{ fontSize: 12, margin: '12px 0 0', color: notice.ok ? '#34d399' : '#f87171' }}>{notice.text}</p>
          )}
          <p style={{ fontSize: 11, color: '#5b6270', margin: '14px 0 0' }}>
            入口页：<a href="/" style={{ color: '#7aa7ff' }}>/</a>
          </p>
        </div>
      </main>
    );
  }

  const pool = config?.poolStatus;

  return (
    <main style={{ minHeight: '100vh', background: '#0b0d10', color: '#e6e8eb', fontFamily: "'PingFang SC','Microsoft YaHei',sans-serif", padding: '28px 20px' }}>
      <div style={{ maxWidth: 860, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <h1 style={{ fontSize: 18, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 3, height: 18, background: '#3b82f6', borderRadius: 2, display: 'inline-block' }} />
            服务器管理
          </h1>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn()} disabled={busy} onClick={() => void afterWrite(call<ServerConfig>('GET', '/api/server-admin/config'), '配置已刷新')}>
              刷新
            </button>
            <button style={btn()} onClick={() => { setToken(null); setConfig(null); setForm(null); setNotice(null); }}>
              退出
            </button>
          </div>
        </div>

        {notice && (
          <p style={{ fontSize: 12, margin: '0 0 12px', color: notice.ok ? '#34d399' : '#f87171' }}>{notice.text}</p>
        )}

        <section style={card}>
          <h2 style={{ fontSize: 14, margin: '0 0 12px' }}>服务运行态</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8 }}>
            {[
              ['业务库', pool?.error ? '连接不可用' : pool?.database || '—'],
              ['连接池 总/空闲/等待', `${pool?.total ?? '—'} / ${pool?.idle ?? '—'} / ${pool?.waiting ?? '—'}`],
              ['探活耗时', pool?.latencyMs != null ? `${pool.latencyMs} ms` : '—'],
              ['配置库', pool?.configDb || '—'],
              ['Node 运行时', config?.server?.node || '—'],
              ['进程运行时长', fmtUptime(config?.server?.uptimeSec)],
            ].map(([k, v]) => (
              <div key={String(k)} style={metric}>
                <p style={{ fontSize: 11, color: '#7d8590', margin: 0 }}>{k}</p>
                <p style={{ fontSize: 13, margin: '4px 0 0' }}>{v}</p>
              </div>
            ))}
          </div>
          {pool?.error && <p style={{ fontSize: 12, color: '#f87171', margin: '10px 0 0' }}>连接异常：{pool.error}</p>}
          {config?.dbRuntime?.updatedAt && (
            <p style={{ fontSize: 11, color: '#6b7280', margin: '10px 0 0' }}>
              运行时配置更新时间：{new Date(config.dbRuntime.updatedAt).toLocaleString('zh-CN')}
            </p>
          )}
        </section>

        {form && (
          <section style={card}>
            <h2 style={{ fontSize: 14, margin: '0 0 4px' }}>数据库配置</h2>
            <p style={{ fontSize: 11, color: '#6b7280', margin: '0 0 12px' }}>保存后立即热切换；密码留空沿用当前生效密码。</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
              {([
                ['host', '主机地址'],
                ['port', '端口'],
                ['database', '数据库名'],
                ['user', '用户名'],
                ['password', '密码'],
                ['max', '连接池上限'],
                ['idleTimeoutMillis', '空闲超时 ms'],
                ['connectionTimeoutMillis', '连接超时 ms'],
              ] as const).map(([key, label]) => (
                <label key={key} style={{ display: 'block' }}>
                  <span style={labelStyle}>{label}</span>
                  <input
                    style={{ ...inputStyle, marginTop: 4 }}
                    type={key === 'password' ? 'password' : key === 'host' || key === 'database' || key === 'user' ? 'text' : 'number'}
                    value={String(form[key])}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#c9ced6', marginTop: 12 }}>
              <input type="checkbox" checked={form.ssl} onChange={(e) => setForm({ ...form, ssl: e.target.checked })} />
              使用 SSL 加密连接
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 14, borderTop: '1px solid #1d2127', paddingTop: 12 }}>
              <button style={btn()} disabled={busy} onClick={testConnection}>
                连接测试
              </button>
              <button
                style={btn(true)}
                disabled={busy}
                onClick={() => void afterWrite(call<ServerConfig>('POST', '/api/server-admin/config', payload), '配置已保存并热切换')}
              >
                {busy ? '处理中…' : '保存并热切换'}
              </button>
              <button
                style={{ ...btn(false, true), marginLeft: 'auto' }}
                disabled={busy}
                onClick={() => {
                  if (!window.confirm('将清除数据库中的运行时配置，业务连接回退到部署环境变量 DATABASE。确认继续？')) return;
                  void afterWrite(call<ServerConfig>('POST', '/api/server-admin/reset'), '已恢复 .env 配置');
                }}
              >
                恢复 .env 配置
              </button>
            </div>
          </section>
        )}

        <p style={{ fontSize: 11, color: '#5b6270', margin: 0 }}>
          入口页：<a href="/" style={{ color: '#7aa7ff' }}>/</a> · 健康检查：<a href="/api/health" style={{ color: '#7aa7ff' }}>/api/health</a>
        </p>
      </div>
    </main>
  );
}
