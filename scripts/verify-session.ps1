$ErrorActionPreference = 'Stop'
function Invoke-Check {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Check failed: $Program $($Arguments -join ' ')" }
}
Invoke-Check git @('diff', '--check')
Invoke-Check npm @('run', 'check:isolation')
Invoke-Check node @('scripts/audit-isolation.mjs')
Invoke-Check npm @('run', 'check:service-clients')
Invoke-Check node @('scripts/instagram-qa/test-native.mjs')
Invoke-Check npm @('run', 'build')
Invoke-Check npm @('test', '--', '--maxWorkers=2')
Invoke-Check node @('scripts/test-instagram-database.mjs')
Invoke-Check npm @('run', 'test:sessions')
Invoke-Check npm @('run', 'typecheck', '--prefix', 'worker')
Invoke-Check npm @('audit')
Invoke-Check npm @('audit', '--prefix', 'worker')
Write-Output 'All session checks passed. This command does not push or deploy.'
