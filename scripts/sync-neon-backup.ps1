# IDURAR ERP 备份同步脚本
# 作用：将指定源 PostgreSQL 数据库同步到指定备份数据库
# 用法：通过受控环境注入 LGCT_BACKUP_SOURCE_DATABASE、LGCT_BACKUP_TARGET_DATABASE 后调用本脚本
# 说明：先完整导出源库，再在目标库单个事务内 TRUNCATE + 导入，失败自动回滚，不会留下半套数据

$ErrorActionPreference = 'Stop'

$Psql = if ($env:LGCT_PSQL_PATH) { $env:LGCT_PSQL_PATH } else { 'psql' }
$SrcConn = $env:LGCT_BACKUP_SOURCE_DATABASE
$DstConn = $env:LGCT_BACKUP_TARGET_DATABASE

if ([string]::IsNullOrWhiteSpace($SrcConn) -or [string]::IsNullOrWhiteSpace($DstConn)) {
  throw '必须通过受控环境设置 LGCT_BACKUP_SOURCE_DATABASE 和 LGCT_BACKUP_TARGET_DATABASE'
}
if ($SrcConn.Trim() -eq $DstConn.Trim()) {
  throw '源库和备份库连接配置不能相同'
}

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$LogDir = Join-Path $Root 'backup\logs'
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
$LogFile = Join-Path $LogDir ('sync-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')

function Write-Log([string]$Msg) {
  $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] ' + $Msg
  Write-Output $line
  Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

$work = Join-Path $env:TEMP ('idurar-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null

try {
  Write-Log '=== 备份同步开始 ==='

  $tables = @(& $Psql -d $SrcConn -t -A -c "select tablename from pg_tables where schemaname='public' and tablename not like '\_prisma%' order by tablename" | Where-Object { $_ -and $_.Trim() -ne '' })
  if ($tables.Count -eq 0) { throw '源库未读取到任何表' }
  Write-Log ('源库表数量：' + $tables.Count)

  # 1. 全量导出源库（此阶段失败不影响目标库）
  foreach ($t in $tables) {
    $file = Join-Path $work "$t.csv"
    & $Psql -d $SrcConn -v ON_ERROR_STOP=1 -q -c "\copy (SELECT * FROM ""$t"") TO '$file' WITH (FORMAT csv, HEADER true)" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "导出失败：$t" }
  }
  Write-Log '源库导出完成'

  # 2. 生成目标库覆盖脚本（单事务）
  $truncateList = ($tables | ForEach-Object { '"' + $_ + '"' }) -join ', '
  $sqlLines = @()
  $sqlLines += 'BEGIN;'
  $sqlLines += ('TRUNCATE TABLE ' + $truncateList + ';')
  foreach ($t in $tables) {
    $file = Join-Path $work "$t.csv"
    $sqlLines += ('\copy "' + $t + '" FROM ''' + $file + ''' WITH (FORMAT csv, HEADER true)')
  }
  $seqSql = @"
DO `$`$
DECLARE r record; mx bigint;
BEGIN
  FOR r IN SELECT c.relname AS t, a.attname AS col, pg_get_serial_sequence(quote_ident(c.relname), a.attname) AS seq
           FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
           WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND a.attnum > 0
             AND pg_get_serial_sequence(quote_ident(c.relname), a.attname) IS NOT NULL
  LOOP
    EXECUTE format('SELECT COALESCE(MAX(%I),0) FROM %I', r.col, r.t) INTO mx;
    PERFORM setval(r.seq, GREATEST(mx,1));
  END LOOP;
END `$`$;
"@
  $sqlLines += $seqSql.TrimEnd()
  $sqlLines += 'COMMIT;'
  $sqlFile = Join-Path $work 'restore.sql'
  Set-Content -Path $sqlFile -Value $sqlLines -Encoding UTF8

  # 3. 导入目标库（失败整体回滚）
  & $Psql -d $DstConn -v ON_ERROR_STOP=1 -q -f $sqlFile 2>&1 | ForEach-Object { Write-Log ('导入输出：' + $_) }
  if ($LASTEXITCODE -ne 0) { throw '导入备份库失败，目标库已回滚' }
  Write-Log '备份库导入完成（事务已提交）'

  # 4. 逐表校验行数
  $bad = 0
  $summary = @()
  foreach ($t in $tables) {
    $a = (& $Psql -d $SrcConn -t -A -c "select count(*) from ""$t""").Trim()
    $b = (& $Psql -d $DstConn -t -A -c "select count(*) from ""$t""").Trim()
    if ($a -ne $b) { $bad++; Write-Log ("行数不一致 $t 源=$a 备份=$b") }
    $summary += "$t=$b"
  }
  Write-Log ('校验结果：' + $tables.Count + ' 表，差异 ' + $bad)
  if ($bad -gt 0) { throw '备份校验未通过' }
  Write-Log '=== 备份同步成功 ==='
}
catch {
  Write-Log ('!!! 备份失败：' + $_.Exception.Message)
  exit 1
}
finally {
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  # 只保留最近 30 天的日志
  Get-ChildItem $LogDir -Filter 'sync-*.log' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force -ErrorAction SilentlyContinue
}
