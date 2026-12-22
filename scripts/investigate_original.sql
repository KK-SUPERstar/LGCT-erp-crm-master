\echo '=== 原库 admins 表 ==='
SELECT _id, email, name, role, enabled, "permissionMode", "tenant_id", created
FROM admins
ORDER BY created;

\echo '=== 原库 adminpasswords 表 ==='
SELECT "user", salt, "emailVerified", "authType", removed
FROM adminpasswords;

\echo '=== 原库业务数据时间范围 ==='
SELECT 'products' AS t, MIN(created) AS earliest, MAX(created) AS latest, COUNT(*) AS cnt
FROM products WHERE removed = false
UNION ALL SELECT 'clients', MIN(created), MAX(created), COUNT(*) FROM clients WHERE removed = false
UNION ALL SELECT 'sales', MIN(created), MAX(created), COUNT(*) FROM sales WHERE removed = false
UNION ALL SELECT 'purchases', MIN(created), MAX(created), COUNT(*) FROM purchases WHERE removed = false;

\echo '=== 原库 schema_migrations ==='
SELECT version, applied_at FROM schema_migrations ORDER BY applied_at;