import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { configQuery } from '@/lib/db/pool';
import { clientIp } from '@/lib/http/rateLimit';
import type { ServerAdminIdentity } from '@/lib/auth/serverAdmin';

/**
 * 服务器管理操作审计。
 *
 * 审计写入独立的 configPool（.env DATABASE），不跟随可热切换的业务库，
 * 避免业务库连接配错后把运维操作记录写到错误租户/错误实例。
 *
 * 安全约束：调用方只能传白名单元数据；禁止把密码、token、Cookie、
 * 完整数据库连接串或请求体放入 message/metadata。
 */
export type AdminAuditStatus = 'success' | 'failure';

export type AdminAuditMetadata = Record<
  string,
  string | number | boolean | null
>;

export interface AdminAuditInput {
  action: string;
  status: AdminAuditStatus;
  actor?: Partial<Pick<ServerAdminIdentity, 'id' | 'name' | 'email' | 'role' | 'via'>> | null;
  message?: string;
  metadata?: AdminAuditMetadata;
}

export const ADMIN_AUDIT_ACTIONS = {
  LOGIN_SUCCESS: 'ops.login.success',
  LOGIN_FAILURE: 'ops.login.failure',
  DB_CONFIG_TEST: 'ops.db_config.test',
  DB_CONFIG_SAVE: 'ops.db_config.save',
  DB_CONFIG_RESET: 'ops.db_config.reset',
  CAPABILITY_DECLARE: 'ops.capability.declare',
  CAPABILITY_PUBLISH: 'ops.capability.publish',
  CAPABILITY_ACTIVATE: 'ops.capability.activate',
  FRONTEND_REGISTRY_REPORT: 'ops.frontend.registry',
  ACTION_DECLARE: 'ops.action.declare',
  WORKFLOW_DECLARE: 'ops.workflow.declare',
  WORKFLOW_PUBLISH: 'ops.workflow.publish',
  WORKFLOW_BIND: 'ops.workflow.bind',
} as const;

const MAX_ACTION = 64;
const MAX_MESSAGE = 1000;
const MAX_UA = 512;
const MAX_ACTOR_FIELD = 128;

function clip(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

function safeMetadata(input: AdminAuditMetadata | undefined): string {
  if (!input) return '{}';
  const out: AdminAuditMetadata = {};
  for (const [key, value] of Object.entries(input)) {
    if (!key || key.length > 64) continue;
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out[key] = typeof value === 'string' ? value.slice(0, 300) : value;
    }
  }
  return JSON.stringify(out);
}

function fallbackLogPath() {
  return (
    process.env.OPS_AUDIT_LOG_PATH?.trim() ||
    path.join(process.cwd(), 'logs', 'server-admin-audit.jsonl')
  );
}

async function appendFallback(entry: Record<string, unknown>) {
  try {
    const file = fallbackLogPath();
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(entry)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // 文件兜底也失败时不能覆盖原始业务响应；仅保留进程日志线索。
    console.error('[admin-audit] 数据库与本地文件审计写入均失败');
  }
}

export async function recordServerAdminAudit(
  req: Request,
  input: AdminAuditInput
): Promise<'db' | 'file' | 'failed'> {
  const entry = {
    _id: randomUUID(),
    created_at: new Date().toISOString(),
    action: clip(input.action, MAX_ACTION) || 'ops.unknown',
    status: input.status === 'success' ? 'success' : 'failure',
    actor_id: clip(input.actor?.id, MAX_ACTOR_FIELD),
    actor_name: clip(input.actor?.name, MAX_ACTOR_FIELD),
    actor_email: clip(input.actor?.email, 256),
    actor_via: clip(input.actor?.via, 16),
    ip: clip(clientIp(req), 64),
    user_agent: clip(req.headers.get('user-agent'), MAX_UA),
    message: clip(input.message, MAX_MESSAGE),
    metadata: safeMetadata(input.metadata),
  };

  try {
    await configQuery(
      `INSERT INTO "server_admin_audit_logs" (
        "_id", "action", "status", "actor_id", "actor_name", "actor_email",
        "actor_via", "ip", "user_agent", "message", "metadata"
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb
      )`,
      [
        entry._id,
        entry.action,
        entry.status,
        entry.actor_id,
        entry.actor_name,
        entry.actor_email,
        entry.actor_via,
        entry.ip,
        entry.user_agent,
        entry.message,
        entry.metadata,
      ]
    );
    return 'db';
  } catch (err: any) {
    console.error('[admin-audit] 数据库审计写入失败，改用本地 JSONL：', err?.message || err);
    await appendFallback(entry);
    return 'file';
  }
}
