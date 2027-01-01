/**
 * 员工账号管理 + 个人资料（原生 pg）。
 * 路径：/api/admin/staff/*, /api/admin/read/:id, /api/admin/profile/*
 */
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId } from '@/lib/db/num';
import { authenticate } from '@/lib/auth';
import { ok, fail, unauthorized, notFound } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import {
  GRANTABLE_MODULES, ROLE_DEFAULT, normalizePermissions, isCustomMode, resolvePermissions,
  resolveActions,
} from '@/lib/permissions';
import { sanitizeTenant } from '@/lib/db/tenant';
import { effectiveModulesForTenant, getTenantRuntimeSummary } from '@/lib/tenant-runtime';

export const dynamic = 'force-dynamic';

const ASSIGNABLE_ROLES = ['business', 'finance', 'warehouse'];
const requireOwner = (admin: any) => admin && admin.role === 'owner';
const uniqueId = () => genId().slice(0, 9);

function cleanRole(role: any, fallback: string): string | null {
  if (role === undefined || role === null || role === '') return fallback;
  const value = String(role).trim();
  return ASSIGNABLE_ROLES.includes(value) ? value : null;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  if (path[0] === 'staff' && path[1] === 'list') {
    if (!requireOwner(admin)) return fail('仅管理员可查看员工', 403);
    const rows = await query(`SELECT * FROM "admins" WHERE "removed" = false ORDER BY "created" ASC`);
    const result = rows.map((u: any) => ({
      _id: u._id, name: u.name, email: u.email, enabled: u.enabled, role: u.role,
      permissions: u.permissions || [],
      permissionMode: ['all', 'role', 'custom'].includes(u.permissionMode) ? u.permissionMode : (isCustomMode(u) ? 'custom' : 'role'),
      modules: resolvePermissions(u), roleModules: ROLE_DEFAULT[u.role] || [],
      grantableModules: GRANTABLE_MODULES, created: u.created,
    }));
    return ok(result);
  }

  // 当前登录用户的最新身份与权限：供前端刷新本地权限快照（改权限后刷新即生效）
  if (path[0] === 'me') {
    const row = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false`, [admin._id]);
    if (!row) return notFound();
    const tenantId = sanitizeTenant((row as any).tenant_id ?? admin.tenantId);
    return ok({
      _id: row._id, name: row.name, surname: row.surname, email: row.email,
      role: row.role, photo: row.photo, enabled: row.enabled,
      permissions: row.permissions || [], permissionMode: row.permissionMode,
      modules: effectiveModulesForTenant(tenantId, resolvePermissions(row)),
      actions: resolveActions(row),
      tenantRuntime: getTenantRuntimeSummary(tenantId),
    });
  }

  // admin/read/:id 仅 owner 或本人可读，防止越权查看他人账号
  if (path[0] === 'read') {
    if (admin.role !== 'owner' && admin._id !== path[1]) return fail('无权查看该账号', 403);
    const row = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false`, [path[1]]);
    if (!row) return notFound();
    return ok(row);
  }

  return notFound();
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  if (path[0] === 'staff' && path[1] === 'create') {
    if (!requireOwner(admin)) return fail('仅管理员可创建员工账号', 403);
    const body = await json(req);
    const { name, password, role, permissions, permissionMode } = body || {};
    if (!name || !name.trim()) return fail('请输入员工姓名');
    if (password === undefined || password === null || password === '') return fail('请输入密码');
    const safeRole = cleanRole(role, 'business');
    if (!safeRole) return fail('角色只能是 business / finance / warehouse');
    const dup = await queryOne(`SELECT * FROM "admins" WHERE "name" = $1 AND "removed" = false`, [name.trim()]);
    if (dup) return fail('该姓名已存在，请换一个', 409);

    const salt = uniqueId();
    const passwordHash = bcrypt.hashSync(salt + String(password));
    const email = `staff_${uniqueId()}@local.local`;
    const adminId = genId();
    const pwId = genId();
    await execute(
      `INSERT INTO "admins" ("_id","removed","enabled","email","name","role","permissions","permissionMode","created")
       VALUES ($1,false,true,$2,$3,$4,$5::jsonb,$6,now())`,
      [adminId, email, name.trim(), safeRole, JSON.stringify(normalizePermissions(permissions)), permissionMode || (Array.isArray(permissions) && permissions.length ? 'custom' : 'role')]
    );
    await execute(
      `INSERT INTO "adminpasswords" ("_id","removed","user","password","salt","emailVerified","authType","loggedSessions")
       VALUES ($1,false,$2,$3,$4,true,'email','[]'::jsonb)`,
      [pwId, adminId, passwordHash, salt]
    );
    const mode = ['all', 'role', 'custom'].includes(permissionMode) ? permissionMode : (Array.isArray(permissions) && permissions.length ? 'custom' : 'role');
    return ok({ _id: adminId, name: name.trim(), enabled: true, role: safeRole, permissions: normalizePermissions(permissions), permissionMode: mode, modules: resolvePermissions({ _id: adminId, role: safeRole, permissions, permissionMode: mode }) }, '员工创建成功');
  }

  return notFound();
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  // 员工更新
  if (path[0] === 'staff' && path[1] === 'update') {
    if (!requireOwner(admin)) return fail('仅管理员可修改员工', 403);
    const id = path[2];
    const body = await json(req);
    const target = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false`, [id]);
    if (!target) return notFound('员工不存在');
    if (target.role === 'owner') {
      if (body.name !== undefined && body.name.trim()) {
        await execute(`UPDATE "admins" SET "name" = $2 WHERE "_id" = $1`, [id, body.name.trim()]);
      }
      return ok(target);
    }
    const sets: string[] = [];
    const values: any[] = [id];
    if (body.name !== undefined && body.name.trim()) {
      const dup = await queryOne(`SELECT * FROM "admins" WHERE "name" = $1 AND "removed" = false AND "_id" <> $2`, [body.name.trim(), id]);
      if (dup) return fail('该姓名已存在，请换一个', 409);
      values.push(body.name.trim()); sets.push(`"name" = $${values.length}`);
    }
    if (body.role !== undefined) {
      const r = cleanRole(body.role, target.role);
      if (!r) return fail('角色只能是 business / finance / warehouse');
      values.push(r); sets.push(`"role" = $${values.length}`);
    }
    if (Array.isArray(body.permissions)) {
      values.push(JSON.stringify(normalizePermissions(body.permissions))); sets.push(`"permissions" = $${values.length}`);
    }
    if (body.permissionMode !== undefined) {
      values.push(body.permissionMode); sets.push(`"permissionMode" = $${values.length}`);
    }
    if (body.enabled !== undefined) {
      values.push(Boolean(body.enabled)); sets.push(`"enabled" = $${values.length}`);
    }
    if (sets.length) await execute(`UPDATE "admins" SET ${sets.join(', ')} WHERE "_id" = $1`, values);
    const updated = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1`, [id]);
    const updatedMode = ['all', 'role', 'custom'].includes(updated.permissionMode) ? updated.permissionMode : (isCustomMode(updated) ? 'custom' : 'role');
    return ok({ _id: updated._id, name: updated.name, role: updated.role, enabled: updated.enabled, permissions: updated.permissions || [], permissionMode: updatedMode, modules: resolvePermissions(updated) }, '员工已更新');
  }

  // 员工密码重置
  if (path[0] === 'staff' && path[1] === 'password') {
    if (!requireOwner(admin)) return fail('仅管理员可重置密码', 403);
    const id = path[2];
    const body = await json(req);
    if (!body.password) return fail('请输入新密码');
    const target = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false`, [id]);
    if (!target) return notFound('员工不存在');
    const salt = uniqueId();
    const passwordHash = bcrypt.hashSync(salt + String(body.password));
    await execute(`UPDATE "adminpasswords" SET "password" = $2, "salt" = $3, "removed" = false, "loggedSessions" = '[]'::jsonb WHERE "user" = $1`, [id, passwordHash, salt]);
    return ok(null, '密码已重置');
  }

  // 个人资料更新
  if (path[0] === 'profile' && path[1] === 'update') {
    const body = await json(req);
    const sets: string[] = [];
    const values: any[] = [admin._id];
    for (const k of ['name', 'surname', 'email', 'photo']) {
      if (body[k] !== undefined) { values.push(body[k]); sets.push(`"${k}" = $${values.length}`); }
    }
    if (sets.length) await execute(`UPDATE "admins" SET ${sets.join(', ')} WHERE "_id" = $1`, values);
    const updated = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1`, [admin._id]);
    return ok(updated, '资料已更新');
  }

  // 个人密码修改
  if (path[0] === 'profile' && path[1] === 'password') {
    const body = await json(req);
    const pw = await queryOne(`SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false`, [admin._id]);
    const isMatch = await bcrypt.compare((pw?.salt || '') + String(body.currentPassword || ''), pw?.password || '');
    if (!isMatch) return fail('当前密码错误', 403);
    const salt = uniqueId();
    const passwordHash = bcrypt.hashSync(salt + String(body.password));
    await execute(`UPDATE "adminpasswords" SET "password" = $2, "salt" = $3, "loggedSessions" = '[]'::jsonb WHERE "user" = $1`, [admin._id, passwordHash, salt]);
    return ok(null, '密码已修改');
  }

  // 密码更新（管理员改他人，旧端点）
  // 历史实现漏了 owner 校验：任意登录账号（含仓库员）都能重置 owner 密码实现垂直提权。
  if (path[0] === 'password-update') {
    if (!requireOwner(admin)) return fail('仅管理员可重置密码', 403);
    const id = path[1];
    if (!id) return fail('缺少员工 ID');
    const body = await json(req);
    if (!body.password || !String(body.password).trim()) return fail('请输入新密码');
    const target = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false`, [id]);
    if (!target) return notFound('员工不存在');
    // owner 是唯一超管，禁止经此端点重置（含 owner 自己），避免管理员被锁死
    if (target.role === 'owner') return fail('不能重置管理员账号的密码');
    const salt = uniqueId();
    const passwordHash = bcrypt.hashSync(salt + String(body.password));
    await execute(`UPDATE "adminpasswords" SET "password" = $2, "salt" = $3, "removed" = false, "loggedSessions" = '[]'::jsonb WHERE "user" = $1`, [id, passwordHash, salt]);
    return ok(null, '密码已更新');
  }

  return notFound();
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  if (path[0] === 'staff' && path[1] === 'remove') {
    if (!requireOwner(admin)) return fail('仅管理员可删除员工', 403);
    const id = path[2];
    if (String(id) === String(admin._id)) return fail('不能删除当前登录的管理员账号');
    const target = await queryOne(`SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false`, [id]);
    if (!target) return notFound('员工不存在');
    if (target.role === 'owner') return fail('不能删除管理员账号');
    await execute(`UPDATE "admins" SET "removed" = true WHERE "_id" = $1`, [id]);
    await execute(`UPDATE "adminpasswords" SET "removed" = true WHERE "user" = $1`, [id]);
    return ok(null, '员工已删除');
  }

  return notFound();
}
