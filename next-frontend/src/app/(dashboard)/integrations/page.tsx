'use client';

import { PageShell } from '@/components/kit';
import { DatabaseBackupPanel } from '@/components/integrations/database-backup-panel';
import { ExternalSyncCard } from '@/components/integrations/external-sync-card';

/**
 * 对接与导入导出
 * - 数据库备份：仅管理员可用，需二次验证（DatabaseBackupPanel）
 * - 外部系统对接：本地配置（ExternalSyncCard）
 * 商品导入已迁移到「商品管理」页面。
 * 服务器管理已迁到后端站点自带的 /admin 页面，与业务账号完全隔离。
 */
export default function IntegrationsPage() {
  return (
    <PageShell title="对接与导入导出" subtitle="管理外部系统对接与数据同步配置">
      <div className="space-y-4">
        <DatabaseBackupPanel />
        <ExternalSyncCard />
      </div>
    </PageShell>
  );
}
