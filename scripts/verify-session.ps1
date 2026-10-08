param([switch]$Full)
# Fast session checks by default; -Full runs everything CI runs. See scripts/verify.mjs.
$arguments = @("$PSScriptRoot/verify.mjs")
if ($Full) { $arguments += '--full' }
& node @arguments
exit $LASTEXITCODE
