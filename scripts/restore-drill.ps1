<#
.SYNOPSIS
  备份恢复演练（PowerShell / Windows）。

.DESCRIPTION
  把指定备份文件恢复到一个临时数据库，校验关键表行数，输出报告，最后销毁临时库。
  目的：把「备份能不能恢复」从假设变成可验证的事实（审计发现：此前只有备份，无恢复演练）。

  演练原则：
    - 永远恢复到「临时库」，绝不覆盖生产库
    - 结束后销毁临时库
    - 校验不通过时保留临时库以便排查（除非 -KeepOnFailure:$false）

.PARAMETER BackupFile
  pg_dump 自定义格式（-Fc）备份文件路径。

.PARAMETER SourceDatabase
  用于行数对比的源库连接串（可选）。给出时逐表比对，不一致即判定失败。

.PARAMETER TempDatabase
  临时库名，默认 restore_drill_<timestamp>。

.EXAMPLE
  pwsh -File scripts/restore-drill.ps1 -BackupFile C:\backup\erp-20261203.dump `
      -SourceDatabase "postgresql://user:pass@host:5432/erp"
#>
param(
  [Parameter(Mandatory = $true)][string]$BackupFile,
  [string]$SourceDatabase = '',
  [string]$TempDatabase = '',
  [string]$AdminConnection = '',
  [switch]$KeepOnFailure
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $BackupFile)) {
  throw "备份文件不存在：$BackupFile"
}

$stamp = Get-Date -Format 'yyyyMMddHHmmss'
if (-not $TempDatabase) { $TempDatabase = "restore_drill_$stamp" }

# 关键表：这些表行数不一致说明恢复不完整
$criticalTables = @('admins', 'admins', 'clients', 'products', 'sales', 'purchases', 'inventories', 'payments')

function Invoke-Exe {
  param([string]$Exe, [string[]]$Arguments)
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Exe 失败（exit $LASTEXITCODE）" }
}

Write-Host "==> 演练开始" -ForegroundColor Cyan
Write-Host "    备份文件 : $BackupFile"
Write-Host "    临时库   : $TempDatabase"
Write-Host ""

try {
  # 1) 建临时库
  Write-Host "[1/5] 创建临时库..."
  Invoke-Exe 'createdb' @($TempDatabase)

  # 2) 恢复
  Write-Host "[2/5] 恢复备份（pg_restore）..."
  Invoke-Exe 'pg_restore' @('--no-owner', '--no-privileges', '-d', $TempDatabase, $BackupFile)

  # 3) 行数校验
  Write-Host "[3/5] 校验关键表行数..."
  $failed = $false
  foreach ($t in ($criticalTables | Select-Object -Unique)) {
    $res = & psql -d $TempDatabase -tAc "SELECT COUNT(*) FROM ""$t"""
    if ($LASTEXITCODE -ne 0) {
      Write-Host "    表 $t 不存在或查询失败" -ForegroundColor Yellow
      $failed = $true
      continue
    }
    $restored = [int64]($res | Select-Object -First 1)
    Write-Host ("    {0,-12} {1}" -f $t, $restored)

    if ($SourceDatabase) {
      $src = & psql -d $SourceDatabase -tAc "SELECT COUNT(*) FROM ""$t"""
      $source = [int64]($src | Select-Object -First 1)
      if ($source -ne $restored) {
        Write-Host "      !! 不一致：源库 $source，恢复后 $restored" -ForegroundColor Red
        $failed = $true
      }
    } elseif ($restored -eq 0) {
      Write-Host "      !! 关键表为空" -ForegroundColor Red
      $failed = $true
    }
  }

  # 4) 结构完整性
  Write-Host "[4/5] 校验 schema_migrations..."
  $mv = & psql -d $TempDatabase -tAc "SELECT COUNT(*) FROM ""schema_migrations"""
  if ($LASTEXITCODE -ne 0 -or [int64]($mv | Select-Object -First 1) -eq 0) {
    Write-Host "    !! schema_migrations 缺失或为空（恢复的可能不是最新版本）" -ForegroundColor Red
    $failed = $true
  } else {
    Write-Host "    已应用迁移数：$mv"
  }

  # 5) 报告
  Write-Host "[5/5] 生成报告..."
  $report = @"
备份恢复演练报告
================
时间       : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
备份文件   : $BackupFile
临时库     : $TempDatabase
源库对比   : $(if ($SourceDatabase) { $SourceDatabase } else { '未启用（仅校验非空）' })
结果       : $(if ($failed) { '失败' } else { '通过' })
"@
  $reportPath = "restore-drill-report-$stamp.txt"
  $report | Out-File -FilePath $reportPath -Encoding utf8
  Write-Host "    报告已写入 $reportPath"

  if ($failed) {
    if ($KeepOnFailure) {
      Write-Host "校验失败，临时库保留：$TempDatabase" -ForegroundColor Yellow
    } else {
      Write-Host "校验失败，销毁临时库：$TempDatabase" -ForegroundColor Yellow
      Invoke-Exe 'dropdb' @('--if-exists', $TempDatabase)
    }
    throw "恢复演练未通过，详见 $reportPath"
  }

  Write-Host "演练通过，销毁临时库..." -ForegroundColor Green
  Invoke-Exe 'dropdb' @('--if-exists', $TempDatabase)
  Write-Host "==> 完成" -ForegroundColor Green
}
catch {
  Write-Host ""
  Write-Host "演练失败：$($_.Exception.Message)" -ForegroundColor Red
  if (-not $KeepOnFailure) {
    try { Invoke-Exe 'dropdb' @('--if-exists', $TempDatabase) } catch { }
  }
  exit 1
}