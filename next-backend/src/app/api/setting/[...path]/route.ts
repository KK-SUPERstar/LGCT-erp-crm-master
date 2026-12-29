/**
 * 设置管理（原生 pg）。
 * 路径：/api/setting/create|read|update|search|list|listAll|filter|readBySettingKey|listBySettingKey|updateBySettingKey|updateManySetting|upload
 */
import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId } from '@/lib/db/num';
import { authenticate } from '@/lib/auth';
import { ok, fail, unauthorized, notFound } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { validateCurrencySetting } from '@/lib/db/currency';

export const dynamic = 'force-dynamic';

const isOwner = (admin: any) => admin && admin.role === 'owner';

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  const action = path[0];
  const key = path[1];

  // 全站配置属于老板级数据（含支付凭证等），所有读接口也要求 owner
  if (!isOwner(admin)) return fail('全站配置仅老板可查看', 403);

  if (action === 'read') {
    const row = await queryOne(`SELECT * FROM "settings" WHERE "_id" = $1 AND "removed" = false`, [key]);
    return row ? ok(row) : notFound();
  }
  if (action === 'listAll' || action === 'list') {
    const rows = await query(`SELECT * FROM "settings" WHERE "removed" = false ORDER BY "settingCategory" ASC`);
    return ok(rows);
  }
  if (action === 'listBySettingKey') {
    const keys = ctx.searchKeys(req);
    const rows = keys.length
      ? await query(`SELECT * FROM "settings" WHERE "removed" = false AND "settingKey" = ANY($1)`, [keys])
      : await query(`SELECT * FROM "settings" WHERE "removed" = false`);
    return ok(rows);
  }
  if (action === 'readBySettingKey') {
    const row = await queryOne(`SELECT * FROM "settings" WHERE "settingKey" = $1 AND "removed" = false`, [key]);
    return row ? ok(row) : notFound();
  }
  if (action === 'search' || action === 'filter') {
    const rows = await query(`SELECT * FROM "settings" WHERE "removed" = false ORDER BY "settingCategory" ASC`);
    return ok(rows);
  }
  return notFound();
}

// 辅助：从 query 提取 settingKey 列表
const ctx = {
  searchKeys(req: NextRequest): string[] {
    const raw = req.nextUrl.searchParams.get('settingKeyArray') || req.nextUrl.searchParams.get('settingKeys') || '';
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch {
      const k = req.nextUrl.searchParams.get('settingKey');
      return k ? [k] : [];
    }
  },
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();
  if (!isOwner(admin)) return fail('全站配置只允许老板修改', 403);

  const body = await json(req);
  const id = genId();
  const normalized = validateCurrencySetting(String(body.settingKey || ''), body.settingValue);
  if (normalized instanceof Error) return fail(normalized.message, 400);
  const settingValue = normalized === null ? body.settingValue ?? null : normalized;
  await execute(
    `INSERT INTO "settings" ("_id","removed","enabled","settingCategory","settingKey","settingValue","valueType","isPrivate","isCoreSetting")
     VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8)`,
    [id, body.enabled !== false, (body.settingCategory || 'general').toLowerCase(), String(body.settingKey).toLowerCase(), settingValue, body.valueType || 'String', Boolean(body.isPrivate), Boolean(body.isCoreSetting)]
  );
  const row = await queryOne(`SELECT * FROM "settings" WHERE "_id" = $1`, [id]);
  return ok(row, '创建成功');
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();
  if (!isOwner(admin)) return fail('全站配置只允许老板修改', 403);

  const action = path[0];
  const body = await json(req);

  if (action === 'update') {
    const id = path[1];
    const sets: string[] = [];
    const values: any[] = [id];
    for (const k of ['settingCategory', 'settingKey', 'settingValue', 'valueType', 'isPrivate', 'isCoreSetting', 'enabled']) {
      if (body[k] !== undefined) { values.push(body[k]); sets.push(`"${k}" = $${values.length}`); }
    }
    if (sets.length) await execute(`UPDATE "settings" SET ${sets.join(', ')} WHERE "_id" = $1`, values);
    const row = await queryOne(`SELECT * FROM "settings" WHERE "_id" = $1`, [id]);
    return ok(row, '更新成功');
  }

  if (action === 'updateBySettingKey') {
    const key = path[1];
    const normalized = validateCurrencySetting(key, body.settingValue);
    if (normalized instanceof Error) return fail(normalized.message, 400);
    const value = normalized === null ? body.settingValue ?? null : normalized;
    await execute(
      `UPDATE "settings" SET "settingValue" = $2 WHERE "settingKey" = $1 AND "removed" = false`,
      [key, value]
    );
    const row = await queryOne(`SELECT * FROM "settings" WHERE "settingKey" = $1`, [key]);
    return ok(row, '更新成功');
  }

  if (action === 'updateManySetting') {
    const settings: any[] = body.settings || body.items || [];
    for (const s of settings) {
      if (!s.settingKey) continue;
      const normalized = validateCurrencySetting(s.settingKey, s.settingValue);
      if (normalized instanceof Error) return fail(normalized.message, 400);
      if (normalized !== null) s.settingValue = normalized;
      // settingValue 是 JSONB：前端传裸字符串，统一包装成 JSON 字符串存储
      let val: any = s.settingValue ?? '';
      if (typeof val === 'string') {
        try { JSON.parse(val); } catch { val = JSON.stringify(val); }
      }
      const existing = await queryOne(`SELECT "_id" FROM "settings" WHERE "settingKey" = $1 AND "removed" = false LIMIT 1`, [s.settingKey]);
      if (existing) {
        await execute(
          `UPDATE "settings" SET "settingValue" = $2 WHERE "_id" = $1`,
          [existing._id, val]
        );
      } else {
        // 新 key 自动创建（如支付设置等后来新增的配置项）
        // 注意：settings 表没有 created/updated 列
        await execute(
          `INSERT INTO "settings" ("_id","removed","enabled","settingCategory","settingKey","settingValue","valueType","isPrivate","isCoreSetting")
           VALUES ($1,false,true,'system',$2,$3,'String',false,false)`,
          [genId(), s.settingKey, val]
        );
      }
    }
    return ok(null, '批量更新成功');
  }

  return notFound();
}
