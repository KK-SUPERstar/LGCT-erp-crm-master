\echo '=== 原库 admins 表（无 tenant_id 列）==='
SELECT _id, email, name, role, enabled, "permissionMode", created
FROM admins
ORDER BY created DESC NULLS LAST;

\echo '=== 原库 admins 总数 ==='
SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS enabled_cnt FROM admins;

\echo '=== 原库 enabled=true 的 adminpasswords ==='
SELECT "user", salt FROM adminpasswords WHERE removed = false;