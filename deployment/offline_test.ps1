<#
企业医药费报销系统：本地/离线环境快速检查脚本
用法：在项目主目录（包含 backend、frontend 的目录）执行：
  powershell -ExecutionPolicy Bypass -File deployment\offline_test.ps1
#>
$ErrorActionPreference = 'Stop'
Write-Host '=== 企业医药费报销系统：本地/离线环境检查 ==='

Write-Host "`n[1/5] 运行时版本"
node --version
npm --version

Write-Host "`n[2/5] 关键文件检查"
$projectRoot = Split-Path -Parent $PSScriptRoot
$checks = @(
  (Join-Path $projectRoot 'backend\package.json'),
  (Join-Path $projectRoot 'frontend\package.json'),
  (Join-Path $projectRoot 'backend\.env.example')
)
foreach ($p in $checks) {
  if (Test-Path $p) { Write-Host "  OK   $p" } else { Write-Host "  MISS $p" }
}
$envFile = Join-Path $projectRoot 'backend\.env'
if (Test-Path $envFile) {
  Write-Host "  OK   $envFile"
} else {
  Write-Host "  WARN $envFile 不存在：请先复制 .env.example 为 .env 并填写 DATABASE_URL / SESSION_SECRET"
}

Write-Host "`n[3/5] 依赖目录检查"
foreach ($d in @('backend\node_modules', 'frontend\node_modules')) {
  $full = Join-Path $projectRoot $d
  if (Test-Path $full) { Write-Host "  OK   $d" } else { Write-Host "  MISS $d（在对应目录执行 npm ci）" }
}

Write-Host "`n[4/5] 后端健康检查（需后端已启动）"
try {
  $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/v1/health' -TimeoutSec 5
  Write-Host ("  " + ($health | ConvertTo-Json -Compress))
} catch {
  Write-Host '  SKIP 后端未启动或端口不是 3000，可启动后重试'
}

Write-Host "`n[5/5] 建议执行步骤"
Write-Host '  cd backend'
Write-Host '  copy .env.example .env   （修改 DATABASE_URL、SESSION_SECRET 等）'
Write-Host '  npm ci'
Write-Host '  npm run init             （migrate + seed）'
Write-Host '  npm test'
Write-Host '  npm start'
Write-Host '  cd ..\frontend'
Write-Host '  npm ci'
Write-Host '  npm run dev              （开发）或 npm run build（生产）'
Write-Host "`n完成后按 deployment/manual-test-plan.md 执行验收测试。"
