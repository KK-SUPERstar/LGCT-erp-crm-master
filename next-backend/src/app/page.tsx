import type { CSSProperties } from 'react';

const cardStyle: CSSProperties = {
  width: 'min(560px, calc(100vw - 32px))',
  background: '#fff',
  border: '1px solid #e3e8f0',
  borderRadius: 16,
  padding: 32,
  boxShadow: '0 18px 50px rgba(20, 33, 61, 0.08)',
};

export default function OpsEntryPage() {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <section style={cardStyle}>
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: '#0b5fff',
            color: '#fff',
            display: 'grid',
            placeItems: 'center',
            fontWeight: 800,
            marginBottom: 18,
          }}
        >
          E
        </div>
        <h1 style={{ margin: 0, fontSize: 26, lineHeight: 1.25 }}>LGCT ERP 运维入口</h1>
        <p style={{ margin: '10px 0 24px', color: '#667085', lineHeight: 1.7 }}>
          这里是独立的服务器管理控制平面入口。业务系统页面请访问 Web 前端地址；
          本入口仅提供服务健康、数据库连接与运维管理能力。
        </p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <a
            href="/admin"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 40,
              padding: '0 18px',
              borderRadius: 10,
              background: '#0b5fff',
              color: '#fff',
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            进入服务器管理
          </a>
          <a
            href="/api/health"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 40,
              padding: '0 18px',
              borderRadius: 10,
              border: '1px solid #d7deea',
              color: '#24324b',
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            健康检查 JSON
          </a>
        </div>
        <p style={{ margin: '24px 0 0', fontSize: 12, color: '#98a2b3' }}>
          运维登录仅接受服务端环境变量配置的独立凭据，不使用业务账号会话。
        </p>
      </section>
    </main>
  );
}
