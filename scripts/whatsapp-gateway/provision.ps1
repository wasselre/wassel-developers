param(
  [Parameter(Mandatory=$true)][string]$PlanPath,
  [ValidateSet('project','host')][string]$Phase = 'project',
  [switch]$Apply,
  [string]$BundleDirectory
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if (-not $Apply) { Get-Content -LiteralPath $PlanPath -Raw | ConvertFrom-Json; Write-Output 'PLAN ONLY. Nothing created or enabled.'; return }
$planJson = & node (Join-Path $PSScriptRoot 'plan.mjs') $PlanPath
if ($LASTEXITCODE -ne 0) { throw 'Gateway plan rejected; no remote actions performed.' }
$plan = $planJson | ConvertFrom-Json

$lockPath = 'C:\Users\rayan\Claude\app-sessions\.release.lock\owner.json'
if (-not (Test-Path -LiteralPath $lockPath)) { throw 'Acquire the Alkhoyool release lock before provisioning.' }
$lockOwner = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
if ([IO.Path]::GetFullPath($lockOwner.worktree) -ne $repo) { throw 'Another session owns the release lock.' }
$branch = (& git -C $repo branch --show-current).Trim()
if ($lockOwner.branch -ne $branch) { throw 'Release lock does not cover this feature branch.' }
function Cloud {
  param([string[]]$Arguments)
  & gcloud @Arguments --project=$($plan.projectId) --quiet
  if ($LASTEXITCODE -ne 0) { throw 'Cloud operation failed. Keep the release lock and reconcile actual resources; do not blindly repeat creation.' }
}
$sa = "$($plan.serviceAccount)@$($plan.projectId).iam.gserviceaccount.com"
if ($Phase -eq 'project') {
  # This creates a NEW project. It never uses gcloud's default/source project.
  Cloud @('projects','create',$plan.projectId,'--name=Alkhoyool WhatsApp','--labels=application=wassel-developers,dedicated=whatsapp')
  Cloud @('billing','projects','link',$plan.projectId,"--billing-account=$($plan.billingAccount)")
  Cloud @('services','enable','compute.googleapis.com','secretmanager.googleapis.com','iam.googleapis.com','iap.googleapis.com')
  Cloud @('compute','networks','create',$plan.network,'--subnet-mode=custom')
  Cloud @('compute','networks','subnets','create',$plan.subnet,"--network=$($plan.network)","--region=$($plan.region)","--range=$($plan.cidr)")
  Cloud @('compute','firewall-rules','create','app-whatsapp-web',"--network=$($plan.network)",'--allow=tcp:80,tcp:443','--source-ranges=0.0.0.0/0','--target-tags=app-whatsapp')
  Cloud @('compute','firewall-rules','create','app-whatsapp-iap',"--network=$($plan.network)",'--allow=tcp:22','--source-ranges=35.235.240.0/20','--target-tags=app-whatsapp')
  Cloud @('compute','addresses','create',$plan.address,"--region=$($plan.region)")
  Cloud @('iam','service-accounts','create',$plan.serviceAccount,'--display-name=Alkhoyool WhatsApp host')
  Cloud @('secrets','create',$plan.bundleSecret,'--replication-policy=user-managed',"--locations=$($plan.region)",'--labels=application=wassel-developers')
  Cloud @('secrets','add-iam-policy-binding',$plan.bundleSecret,"--member=serviceAccount:$sa",'--role=roles/secretmanager.secretAccessor')
  Cloud @('compute','addresses','describe',$plan.address,"--region=$($plan.region)",'--format=value(address)')
  Write-Output 'Project phase finished. Verify this reserved address, then prepare the independent bundle. No WhatsApp session or app capability was activated.'
  return
}
# Host phase only accepts a project created for this dedicated application.
$projectInfo = Cloud @('projects','describe',$plan.projectId,'--format=json') | ConvertFrom-Json
if ($projectInfo.labels.application -ne 'wassel-developers' -or $projectInfo.labels.dedicated -ne 'whatsapp') { throw 'Project ownership labels mismatch.' }
if (-not $BundleDirectory -or -not [IO.Path]::IsPathRooted($BundleDirectory)) { throw 'Host provisioning requires an absolute private BundleDirectory outside the checkout.' }
$bundleDir = [IO.Path]::GetFullPath($BundleDirectory)
if ($bundleDir -eq $repo -or $bundleDir.StartsWith($repo.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Keep gateway credentials outside the checkout.' }
$binding = Get-Content (Join-Path $bundleDir 'binding.json') -Raw | ConvertFrom-Json
$address = (Cloud @('compute','addresses','describe',$plan.address,"--region=$($plan.region)",'--format=value(address)')).Trim()
$expectedOrigin = 'https://app-' + $address.Replace('.','-') + '.sslip.io'
if ($binding.origin -ne $expectedOrigin -or $binding.supabaseProjectRef -ne $plan.supabaseProjectRef -or $binding.vercelProjectId -ne $plan.vercelProjectId) { throw 'Bundle does not match this independent address/application.' }
$archive = Join-Path $bundleDir 'bundle.tar.gz'
& tar -czf $archive -C $bundleDir .env.gateway compose.yml Caddyfile Dockerfile.relay proxy.mjs server.mjs
if ($LASTEXITCODE -ne 0) { throw 'Failed to package the gateway.' }
Cloud @('secrets','versions','add',$plan.bundleSecret,"--data-file=$archive")
Cloud @('compute','resource-policies','create','snapshot-schedule',$plan.snapshotPolicy,"--region=$($plan.region)",'--daily-schedule','--start-time=00:00',"--max-retention-days=$($plan.snapshotRetentionDays)",'--on-source-disk-delete=apply-retention-policy','--storage-location=me-central1')
Cloud @('compute','instances','create',$plan.instance,"--zone=$($plan.zone)","--machine-type=$($plan.machineType)","--boot-disk-size=$($plan.bootDiskGb)GB",'--boot-disk-type=pd-standard','--no-boot-disk-auto-delete',"--network=$($plan.network)","--subnet=$($plan.subnet)","--address=$address",'--tags=app-whatsapp','--labels=application=wassel-developers,dedicated=whatsapp','--image-family=ubuntu-2404-lts-amd64','--image-project=ubuntu-os-cloud',"--service-account=$sa",'--scopes=cloud-platform',"--metadata-from-file=startup-script=$(Join-Path $repo 'infra/whatsapp/bootstrap.sh')")
Cloud @('compute','disks','add-resource-policies',$plan.instance,"--zone=$($plan.zone)","--resource-policies=$($plan.snapshotPolicy)")
Write-Output 'Host created. Confirm bootstrap, HTTPS, unauthorized denial, container restart and snapshot restore before linking/activation. The application and phone remain unchanged.'
