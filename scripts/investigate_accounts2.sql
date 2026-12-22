-- 只读调查：验证业务数据来源
\echo '=== 业务数据时间范围 ==='
SELECT 'products' AS t, MIN(created) AS earliest, MAX(created) AS latest, COUNT(*) AS cnt
FROM products WHERE removed = false
UNION ALL SELECT 'clients', MIN(created), MAX(created), COUNT(*) FROM clients WHERE removed = false
UNION ALL SELECT 'sales', MIN(created), MAX(created), COUNT(*) FROM sales WHERE removed = false
UNION ALL SELECT 'purchases', MIN(created), MAX(created), COUNT(*) FROM purchases WHERE removed = false
UNION ALL SELECT 'invoices', MIN(created), MAX(created), COUNT(*) FROM invoices WHERE removed = false;

\echo '=== admins 表时间范围（确认只有1条）==='
SELECT MIN(created) AS earliest, MAX(created) AS latest, COUNT(*) AS cnt FROM admins;

\echo '=== 数据库创建时间（PG_VERSION 文件时间）==='
-- 检查 initdb 时间
\echo '=== 检查是否有旧数据残留（removed=true 的旧账号）==='
SELECT COUNT(*) AS removed_admins FROM admins WHERE removed = true;
SELECT COUNT(*) AS removed_passwords FROM adminpasswords WHERE removed = true;

\echo '=== 检查 sales 数据是否来自测试（note 字段含 pytest/prop 前缀）==='
SELECT
  COUNT(*) FILTER (WHERE note LIKE 'pytest-%' OR note LIKE 'prop-%') AS test_data,
  COUNT(*) FILTER (WHERE note NOT LIKE 'pytest-%' AND note NOT LIKE 'prop-%') AS other_data,
  COUNT(*) AS total
FROM sales WHERE removed = false;

\echo '=== 检查 products 数据是否来自测试 ==='
SELECT
  COUNT(*) FILTER (WHERE name LIKE '%BC%' OR name LIKE '商品%') AS test_data,
  COUNT(*) AS total
FROM products WHERE removed = false;