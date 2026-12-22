-- 只读调查：账号消失原因
\echo '=== admins 表数据 ==='
SELECT _id, email, name, role, enabled, "permissionMode", "tenant_id", created
FROM admins
ORDER BY created DESC NULLS LAST;

\echo '=== adminpasswords 表数据 ==='
SELECT "user", salt, "emailVerified", "authType", "removed"
FROM adminpasswords
ORDER BY "user";

\echo '=== 业务表数据量 ==='
SELECT 'products' AS t, COUNT(*) FROM products WHERE removed = false
UNION ALL SELECT 'clients', COUNT(*) FROM clients WHERE removed = false
UNION ALL SELECT 'sales', COUNT(*) FROM sales WHERE removed = false
UNION ALL SELECT 'purchases', COUNT(*) FROM purchases WHERE removed = false
UNION ALL SELECT 'invoices', COUNT(*) FROM invoices WHERE removed = false
UNION ALL SELECT 'payments', COUNT(*) FROM payments WHERE removed = false
UNION ALL SELECT 'admins', COUNT(*) FROM admins
UNION ALL SELECT 'adminpasswords', COUNT(*) FROM adminpasswords;

\echo '=== schema_migrations ==='
SELECT version, applied_at FROM schema_migrations ORDER BY applied_at;

\echo '=== systemconfigs ==='
SELECT * FROM systemconfigs;