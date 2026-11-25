/**
 * 测试数据库连接：使用表单参数（密码为空时沿用已保存密码）试连源库/备份库。
 */
import { Client } from 'pg';
import { promises as dns } from 'node:dns';
import { ok, fail } from '@/lib/http/response';
import { requireBackupAdmin } from '@/lib/backup/guard';
import {
  mergeEndpoint,
  readBackupConfig,
  toConnectionUrl,
  type BackupEndpoint,
  type EndpointInput,
} from '@/lib/db/backup-config';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** 常见云厂商地域代码 → 中文位置 */
const REGION_LABELS: Record<string, string> = {
  'us-east-1': '美国东部（弗吉尼亚）',
  'us-east-2': '美国中部（俄亥俄）',
  'us-west-1': '美国西部（加州）',
  'us-west-2': '美国西部（俄勒冈）',
  'ca-central-1': '加拿大中部',
  'sa-east-1': '巴西圣保罗',
  'eu-west-1': '欧洲（爱尔兰）',
  'eu-west-2': '欧洲（伦敦）',
  'eu-west-3': '欧洲（巴黎）',
  'eu-central-1': '欧洲（法兰克福）',
  'eu-north-1': '欧洲（斯德哥尔摩）',
  'ap-southeast-1': '亚太（新加坡）',
  'ap-southeast-2': '亚太（悉尼）',
  'ap-southeast-3': '亚太（雅加达）',
  'ap-northeast-1': '亚太（东京）',
  'ap-northeast-2': '亚太（首尔）',
  'ap-northeast-3': '亚太（大阪）',
  'ap-south-1': '亚太（孟买）',
  'ap-east-1': '亚太（香港）',
  'cn-hangzhou': '华东1（杭州）',
  'cn-shanghai': '华东2（上海）',
  'cn-beijing': '华北2（北京）',
  'cn-zhangjiakou': '华北3（张家口）',
  'cn-shenzhen': '华南1（深圳）',
  'cn-guangzhou': '华南3（广州）',
  'cn-chengdu': '西南1（成都）',
};

/** 从主机名推断地域（命中即返回，无需外部请求） */
function regionFromHost(host: string): string | null {
  const lower = host.toLowerCase();
  for (const [code, label] of Object.entries(REGION_LABELS)) {
    if (lower.includes(code)) return `${label} · ${code}`;
  }
  return null;
}

const geoCache = new Map<string, { value: string; at: number }>();

function isPrivateIp(ip: string): boolean {
  return (
    /^(10\.|127\.|192\.168\.|169\.254\.)/.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.includes(':')
  );
}

/** 通过 IP 反查数据库所在地（失败时返回 null，不影响测试结果） */
async function locateByIp(ip: string): Promise<string | null> {
  if (!ip || isPrivateIp(ip)) return null;
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return cached.value;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `http://ip-api.com/json/${ip}?lang=zh-CN&fields=status,country,regionName,city`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    if (data?.status !== 'success') return null;
    const parts = [data.country, data.regionName, data.city].filter(Boolean);
    if (parts.length === 0) return null;
    const value = Array.from(new Set(parts)).join(' · ');
    geoCache.set(ip, { value, at: Date.now() });
    return value;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 主机名对应厂商（地域无法识别时的兜底说明） */
function providerLabel(host: string): string | null {
  const lower = host.toLowerCase();
  if (lower.includes('supabase')) return 'Supabase 云托管';
  if (lower.includes('neon.tech')) return 'Neon 云托管';
  if (lower.includes('aliyuncs.com')) return '阿里云';
  if (lower.includes('tencentcdb.com') || lower.includes('tencentcloud')) return '腾讯云';
  if (lower.includes('myhuaweicloud.com')) return '华为云';
  return null;
}

/** 优先用主机名解析出的公网 IP，其次用数据库自报地址 */
async function resolveIp(host: string, serverIp: string): Promise<string> {
  try {
    const res = await dns.lookup(host, { family: 4 });
    if (res?.address) return res.address;
  } catch {
    /* 解析失败时忽略 */
  }
  return serverIp;
}

async function probe(ep: BackupEndpoint) {
  if (!ep.host) return { ok: false, message: '未填写主机地址', host: ep.host };
  if (!ep.password) {
    return {
      ok: false,
      message: '数据库密码为空，请填写密码后重试（历史配置的密码未能恢复）',
      host: ep.host,
    };
  }
  const client = new Client({
    connectionString: toConnectionUrl(ep),
    ...(ep.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
    connectionTimeoutMillis: 10000,
  });
  try {
    const t0 = Date.now();
    await client.connect();
    const connectMs = Date.now() - t0;

    const t1 = Date.now();
    const info = await client.query(
      `select current_database() as db, current_user as usr, version() as version,
              coalesce(host(inet_server_addr()), '') as ip`
    );
    const queryMs = Date.now() - t1;

    const tables = await client.query(
      `select count(*)::int as c from pg_tables where schemaname = 'public'`
    );
    const ip = await resolveIp(ep.host, String(info.rows[0].ip || ''));
    const location =
      regionFromHost(ep.host) ||
      (await locateByIp(ip)) ||
      (await locateByIp(String(info.rows[0].ip || ''))) ||
      providerLabel(ep.host) ||
      '未知';

    return {
      ok: true,
      host: ep.host,
      database: info.rows[0].db,
      user: info.rows[0].usr,
      tables: tables.rows[0].c,
      version: String(info.rows[0].version || '').split(' ').slice(0, 2).join(' '),
      ip,
      location,
      latencyMs: connectMs,
      queryMs,
    };
  } catch (err: any) {
    // pg/Node 在双栈地址均失败时会抛空 message 的 AggregateError，
    // 这里把子错误的 code/message 拼出来，便于定位是超时还是拒绝连接
    const parts: string[] = [];
    if (err?.code) parts.push(String(err.code));
    if (err?.message) parts.push(String(err.message));
    if (Array.isArray(err?.errors)) {
      for (const sub of err.errors) {
        if (!sub) continue;
        const text = [sub.code, sub.message].filter(Boolean).join(' ');
        if (text) parts.push(text);
      }
    }
    return {
      ok: false,
      host: ep.host,
      message: /timeout|ETIMEDOUT|timed out/i.test(parts.join(' '))
        ? '连接超时：目标库可能处于休眠状态（如 Neon），请稍后重试'
        : parts.length
          ? parts.join(' | ')
          : '连接失败（未知错误）',
    };
  } finally {
    await client.end().catch(() => {});
  }
}

export async function POST(req: Request) {
  const guard = await requireBackupAdmin(req);
  if (guard.error) return guard.error;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    /* 空请求体 */
  }
  const scope = ['source', 'target', 'both'].includes(body?.scope) ? body.scope : 'both';

  try {
    const cfg = await readBackupConfig();
    const source = mergeEndpoint(body?.source as EndpointInput, cfg?.source || null, process.env.DATABASE);
    const target = mergeEndpoint(body?.target as EndpointInput, cfg?.target || null, process.env.BACKUP_DB_URL);

    const result: Record<string, any> = {};
    // 两侧并行探测：总耗时取较大者，避免源库正常但备份库休眠时叠加超过网关超时
    const tasks: Promise<void>[] = [];
    if (scope !== 'target') tasks.push(probe(source).then((r) => { result.source = r; }));
    if (scope !== 'source') tasks.push(probe(target).then((r) => { result.target = r; }));
    await Promise.all(tasks);
    return ok(result, '测试完成');
  } catch (err: any) {
    return fail(err?.message || '测试失败', err?.status || 500);
  }
}
