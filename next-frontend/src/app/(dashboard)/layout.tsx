// 服务端布局：渲染客户端登录守卫。
// 注：instant-navigation 校验已通过 next.config.ts 关闭 cacheComponents 统一禁用。
import { DashboardGuard } from '@/components/layout/dashboard-guard';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardGuard>{children}</DashboardGuard>;
}
