# Windows entry point for the gateway provisioner. Every rule (plan validation, this project's
# release lock, the budget alert, the tenant bundle, the dedicated-project and existing-host checks)
# lives in provision.mjs; this wrapper only forwards to it. The copy that used to be here had its own
# command list: it held another machine's lock path, made no budget and left tenancy.mjs and
# tenants.json out of the bundle, so the relay could not start.
param(
  [Parameter(Mandatory=$true)][string]$PlanPath,
  [ValidateSet('project','host')][string]$Phase = 'project',
  [switch]$Apply,
  [string]$Address,
  [string]$BundleDirectory
)
$ErrorActionPreference = 'Stop'
$arguments = @((Join-Path $PSScriptRoot 'provision.mjs'), '--plan', $PlanPath, '--phase', $Phase)
if ($Address) { $arguments += @('--address', $Address) }
if ($BundleDirectory) { $arguments += @('--bundle-dir', $BundleDirectory) }
if ($Apply) { $arguments += '--apply' }
& node @arguments
exit $LASTEXITCODE
