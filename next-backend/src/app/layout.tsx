import type { Metadata } from 'next';

/**
 * 根布局：仅在访问运维入口页 `/` 时参与渲染。
 * 本服务主体是 API，布局保持最小化，不引入全局样式表。
 */
export const metadata: Metadata = {
  title: 'LGCT ERP/CRM 后端服务',
  description: 'LGCT ERP/CRM 后端 API 服务入口',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
