import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import './globals.css';

// 使用系统字体，避免 next/font/google 在离线环境编译时拉取 Geist 失败导致 500。
// globals.css 里的 --font-sans / --font-mono 已定义字体栈。

export const metadata: Metadata = {
  title: 'ERP / CRM 管理系统',
  description: '基于 Next.js + ShadCN UI 的 ERP/CRM 管理系统',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
