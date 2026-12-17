$ErrorActionPreference = "Stop"

$runnerPath = Join-Path $PSScriptRoot "run-approved-supabase-migrations.ps1"
$runnerSource = Get-Content -LiteralPath $runnerPath -Raw
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($runnerPath, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) {
  throw "Migration runner has PowerShell syntax errors: $($parseErrors[0].Message)"
}

$functionNames = @(
  "Protect-Output",
  "Invoke-CapturedNativeCommand",
  "Get-UnresolvedPendingMigrationVersions"
)
foreach ($functionName in $functionNames) {
  $functionAst = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
      $node.Name -eq $functionName
  }, $true)
  if (-not $functionAst) {
    throw "Could not locate $functionName in the migration runner."
  }
  Invoke-Expression $functionAst.Extent.Text
}

$approvedBatchBlock = [regex]::Match(
  $runnerSource,
  '(?s)\$approvedBatch\s*=\s*@\((.*?)\)'
)
$approvedBatchFiles = @(
  [regex]::Matches(
    $approvedBatchBlock.Groups[1].Value,
    '"(\d{14}_[A-Za-z0-9_-]+\.sql)"'
  ) | ForEach-Object { $_.Groups[1].Value }
)
if (-not $approvedBatchBlock.Success -or
    $approvedBatchFiles.Count -ne 1 -or
    $approvedBatchFiles[0] -ne "20261215210000_youtube_channel_identity.sql") {
  throw "The approved production batch must contain only the explicitly approved channel-identity migration."
}

$remainingDeferred = @(
  Get-UnresolvedPendingMigrationVersions `
    -PendingVersions @("20261202090000", "20261208150000") `
    -DeferredVersions @("20261202090000", "20261208150000") `
    -SatisfiedSupplementalVersions @()
)
if ($remainingDeferred.Count -ne 0) {
  throw "Explicitly deferred migrations were incorrectly treated as unresolved after application."
}

$remainingUnexpected = @(
  Get-UnresolvedPendingMigrationVersions `
    -PendingVersions @("20261202090000", "20261208140000", "20261209999999") `
    -DeferredVersions @("20261202090000", "20261208150000") `
    -SatisfiedSupplementalVersions @("20261208140000")
)
if ($remainingUnexpected.Count -ne 1 -or $remainingUnexpected[0] -ne "20261209999999") {
  throw "Post-apply history checking did not preserve blocking behavior for unexpected pending migrations."
}

$script:currentExecutionStage = "native_command_capture_test"
$script:plainPassword = "synthetic-password-for-redaction-test"
$script:report = [ordered]@{
  authentication = "succeeded"
  nativeCommandDiagnostics = @()
}

$warningResult = Invoke-CapturedNativeCommand {
  & cmd.exe /c "echo stdout-marker&echo warning-marker 1>&2&exit /b 0"
}
if ($warningResult.exitCode -ne 0 -or $warningResult.failed) {
  throw "stderr with exit code zero was incorrectly treated as process failure."
}
if ($warningResult.stdout -notmatch "stdout-marker" -or $warningResult.stderr -notmatch "warning-marker") {
  throw "Standard output and standard error were not captured separately."
}
if (-not $warningResult.stderrConvertedToErrorRecord) {
  throw "PowerShell 5.1 native stderr conversion was not identified."
}

$silentFailureResult = Invoke-CapturedNativeCommand {
  & cmd.exe /c "exit /b 9"
}
if ($silentFailureResult.exitCode -ne 9 -or -not $silentFailureResult.failed -or
    -not [string]::IsNullOrWhiteSpace($silentFailureResult.stderr)) {
  throw "A non-zero exit without stderr was not independently detected."
}

$script:currentExecutionStage = "production_backup_pg_dump"
$failureResult = Invoke-CapturedNativeCommand {
  & cmd.exe /c "echo failure-stdout&echo $script:plainPassword 1>&2&exit /b 7"
}
if ($failureResult.exitCode -ne 7 -or -not $failureResult.failed) {
  throw "A genuine non-zero native exit code was not detected."
}
if ($failureResult.stdout -notmatch "failure-stdout" -or $failureResult.stderr -notmatch "\[REDACTED\]") {
  throw "Failure output was not separated or sanitized."
}
if (($failureResult.output + ($script:report | ConvertTo-Json -Depth 6)) -match [regex]::Escape($script:plainPassword)) {
  throw "Synthetic secret appeared in captured output or diagnostics."
}
$sanitizedConfig = Protect-Output "postgresql://dbuser:uri-secret@db.example.test/postgres password=parameter-secret SUPABASE_SERVICE_ROLE_KEY=api-secret"
if ($sanitizedConfig -match "uri-secret|parameter-secret|api-secret") {
  throw "Connection-string or key-like secrets were not redacted."
}

$failureDiagnostic = $script:report.nativeCommandDiagnostics |
  Where-Object { $_.exitCode -eq 7 -and $_.stage -eq "production_backup_pg_dump" } |
  Select-Object -First 1
if (-not $failureDiagnostic -or
    $failureDiagnostic.stage -ne "production_backup_pg_dump" -or
    $failureDiagnostic.command -ne "cmd.exe" -or
    $failureDiagnostic.stderrConvertedToErrorRecord -ne $true -or
    $failureDiagnostic.connectionPhase -ne "after_authentication") {
  throw "The structured command diagnostic is incomplete: $($failureDiagnostic | ConvertTo-Json -Compress -Depth 6)"
}

$script:currentExecutionStage = "isolated_migration_dry_run"
$dryRunResult = Invoke-CapturedNativeCommand {
  & cmd.exe /c "echo Target: custom Postgres 1>&2&echo history-order-blocker 1>&2&exit /b 1"
}
$dryRunDiagnostic = $script:report.nativeCommandDiagnostics |
  Where-Object { $_.stage -eq "isolated_migration_dry_run" } |
  Select-Object -First 1
if (-not $dryRunResult.failed -or
    -not $dryRunDiagnostic -or
    $dryRunDiagnostic.connectionPhase -ne "after_authentication") {
  throw "The remote dry-run stage was misclassified as local."
}

$requiredSafeguards = @(
  "Candidate preflight is read-only and cannot be combined with migration application.",
  "Remote migration history does not match the exact approved and explicitly deferred migration scope.",
  'Type APPLY $projectRef to apply the exact authorized migration batch',
  '$script:currentExecutionStage = "production_apply_preconditions"',
  "Get-UnresolvedPendingMigrationVersions",
  '--dry-run --skip-vault',
  '--skip-vault --yes',
  'status = "failed"',
  'isolated_migration_dry_run'
)
foreach ($safeguard in $requiredSafeguards) {
  if (-not $runnerSource.Contains($safeguard)) {
    throw "A required migration safety guard is missing: $safeguard"
  }
}

if ($runnerSource -match '\$deferredNotPending\.Count\s+-gt\s+0') {
  throw "Already-applied, explicitly deferred migrations must not block the approved batch."
}

Write-Output "Migration-runner tests passed: native command capture, secret redaction, deferred-version filtering, unexpected-pending blocking, and fail-closed guards."
