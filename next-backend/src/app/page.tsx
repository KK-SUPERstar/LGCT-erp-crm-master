import type { Metadata } from 'next';

/**
 * 后端运维入口页。
 *
 * 本服务是纯 API 后端：真正的业务与管理界面在前端站点。
 * 这个页面只承担「入口 + 一眼看健康」的职责，不承载任何业务逻辑。
 * 健康检查的 JSON 形态保留在 /api/health，供监控探活使用。
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'LGCT ERP/CRM 后端服务',
  description: 'LGCT ERP/CRM 后端 API 服务入口',
};

const FRONTEND_PORTAL =
  process.env.FRONTEND_PORTAL_URL || 'https://37kx1kqu5vbhf2lvp17.traesite.cn';

function formatUptime(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d} 天 ${h} 小时`;
  if (h) return `${h} 小时 ${m} 分`;
  return `${m} 分 ${s % 60} 秒`;
}

const styles = {
  page: {
    minHeight: '100vh',
    margin: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#0b0d10',
    color: '#e6e8eb',
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    padding: '32px 20px',
  } as React.CSSProperties,
  card: {
    width: '100%',
    maxWidth: 720,
    border: '1px solid #23272e',
    borderRadius: 12,
    background: '#12151a',
    padding: '28px 28px 24px',
  } as React.CSSProperties,
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  } as React.CSSProperties,
  rail: {
    width: 3,
    height: 20,
    borderRadius: 2,
    background: '#3b82f6',
    display: 'inline-block',
  } as React.CSSProperties,
  title: {
    fontSize: 20,
    fontWeight: 600,
    margin: 0,
    letterSpacing: '-0.01em',
  } as React.CSSProperties,
  subtitle: {
    fontSize: 13,
    color: '#8b939e',
    margin: '6px 0 22px',
    lineHeight: 1.7,
  } as React.CSSProperties,
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: 10,
    marginBottom: 22,
  } as React.CSSProperties,
  metric: {
    border: '1px solid #23272e',
    borderRadius: 8,
    padding: '10px 12px',
  } as React.CSSProperties,
  metricLabel: {
    fontSize: 11,
    color: '#7d8590',
    margin: 0,
  } as React.CSSProperties,
  metricValue: {
    fontSize: 14,
    margin: '4px 0 0',
    color: '#e6e8eb',
  } as React.CSSProperties,
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
    borderTop: '1px solid #1d2127',
    paddingTop: 18,
  } as React.CSSProperties,
  primaryBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    background: '#3b82f6',
    color: '#fff',
    border: '1px solid #3b82f6',
    borderRadius: 8,
    padding: '9px 14px',
    fontSize: 13,
    fontWeight: 500,
    textDecoration: 'none',
  } as React.CSSProperties,
  ghostBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    background: 'transparent',
    color: '#c9ced6',
    border: '1px solid #2c3138',
    borderRadius: 8,
    padding: '9px 14px',
    fontSize: 13,
    textDecoration: 'none',
  } as React.CSSProperties,
  footNote: {
    marginTop: 18,
    fontSize: 12,
    color: '#6b7280',
    lineHeight: 1.7,
  } as React.CSSProperties,
};

export default function BackendEntryPage() {
  const uptime = formatUptime(process.uptime());

  return (
    <main style={styles.page}>
      <div style={styles.card}>
        <div style={styles.titleRow}>
          <span style={styles.rail} aria-hidden />
          <h1 style={styles.title}>LGCT ERP/CRM 后端服务</h1>
        </div>
        <p style={styles.subtitle}>
          这是一个纯 API 服务，对外提供 <code style={{ color: '#c9ced6' }}>/api/*</code> 接口。
          业务操作、数据库备份与服务器管理界面都在前端站点，请从下方入口进入。
        </p>

        <div style={styles.grid}>
          <div style={styles.metric}>
            <p style={styles.metricLabel}>服务状态</p>
            <p style={{ ...styles.metricValue, color: '#34d399' }}>运行中</p>
          </div>
          <div style={styles.metric}>
            <p style={styles.metricLabel}>版本</p>
            <p style={styles.metricValue}>5.0.0</p>
          </div>
          <div style={styles.metric}>
            <p style={styles.metricLabel}>Node 运行时</p>
            <p style={styles.metricValue}>{process.version}</p>
          </div>
          <div style={styles.metric}>
            <p style={styles.metricLabel}>进程运行时长</p>
            <p style={styles.metricValue}>{uptime}</p>
          </div>
        </div>

        <div style={styles.actions}>
          <a href={`${FRONTEND_PORTAL}/login`} style={styles.primaryBtn}>
            进入业务系统
          </a>
          <a href="/admin" style={styles.ghostBtn}>
            服务器管理
          </a>
          <a href="/api/health" style={styles.ghostBtn}>
            健康检查 JSON
          </a>
        </div>

        <p style={styles.footNote}>
          监控探活请使用 <code style={{ color: '#9aa2ad' }}>/api/health</code>，返回固定 JSON；
          本入口页仅用于人工访问。
        </p>
      </div>
    </main>
  );
}
