param(
  [switch]$ApplyApprovedMigrations,
  [switch]$CandidatePreflight
)

$ErrorActionPreference = "Stop"

if ($ApplyApprovedMigrations -and $CandidatePreflight) {
  throw "Candidate preflight is read-only and cannot be combined with migration application."
}

$projectRef = "drqjlayhoxpmvkworyyu"
$sessionPoolerHost = "aws-1-eu-central-1.pooler.supabase.com"
$sessionPoolerPort = 5432
$sessionPoolerUser = "postgres.drqjlayhoxpmvkworyyu"
$databaseName = "postgres"
$sslMode = "require"
$approvedBatch = @(
  "20261222062450_youtube_streaming_compatibility.sql"
)
$mustBePendingVersions = @(
  "20261222062450"
)
$supplementalMigrations = @()
$deferredMigrations = @(
  "20261130010209_customer_identities.sql",
  "20261130012200_shared_live_operations.sql",
  "20261130023000_live_announcements_and_session_overlays.sql",
  "20261130024000_youtube_live_verification.sql",
  "20261130225500_youtube_saved_links_unverified.sql",
  "20261130231000_purchase_claim_sizes_and_colours.sql",
  "20261201000000_live_session_text_and_viewer_moderation.sql",
  "20261201090000_youtube_data_api_verification.sql",
  "20261202090000_youtube_upcoming_broadcasts.sql",
  "20261202120000_live_presence_follows_and_roses.sql",
  "20261202130000_live_room_viewer_ranking.sql",
  "20261202140000_live_room_viewer_moderation_identity.sql",
  "20261202150000_live_share_events.sql",
  "20261202160000_live_session_pinned_text_position.sql",
  "20261203010000_live_reaction_rose_rpc.sql",
  "20261204010000_shared_live_pause_control.sql",
  "20261204020000_live_overlay_size_positions_and_timed_mutes.sql",
  "20261206090000_durable_youtube_readiness.sql",
  "20261207090000_youtube_readiness_session_epoch.sql",
  "20261207100000_remove_live_session_pause_state.sql",
  "20261207120000_push_notification_lifecycle_baseline.sql",
  "20261207130000_cancel_ended_live_session_push.sql",
  "20261208090000_live_room_viewer_aggregates.sql",
  "20261208100000_live_message_idempotency.sql",
  "20261208110000_harden_security_definer_routines.sql",
  "20261208120000_live_room_dashboard_viewer_presence.sql",
  "20261208130000_live_room_viewer_like_leaderboard.sql",
  "20261208140000_page_live_messages_rpc.sql",
  "20261208150000_database_control_centre.sql",
  "20261208160000_push_notification_reminders.sql",
  "20261208170000_clear_comments_on_session_end.sql",
  "20261209110000_active_session_youtube_verification.sql",
  "20261215120000_end_live_room_session_if_current.sql",
  "20261215130000_five_minute_push_reminders.sql",
  "20261215140000_youtube_oauth_broadcast_metadata.sql",
  "20261221211500_youtube_broadcast_attempt_id.sql"
)
$batch = @($approvedBatch + $supplementalMigrations)

$root = Split-Path -Parent $PSScriptRoot
$localMigrationDir = Join-Path $root "supabase\migrations"
$batchConfigurationPath = Join-Path $root "supabase\production-migration-batch.json"
$manifestPath = Join-Path $root "supabase\production-migration-approval-manifest.json"
$postgresVersionPath = Join-Path $root "supabase\.temp\postgres-version"
if (Test-Path -LiteralPath $postgresVersionPath) {
  $postgresServerVersion = (Get-Content -LiteralPath $postgresVersionPath -Raw).Trim()
  if ($postgresServerVersion -match '^(\d+\.\d+)') {
    $localPostgresBin = Join-Path $env:LOCALAPPDATA "Programs\PostgreSQL\$($Matches[1])\bin"
    if (Test-Path -LiteralPath $localPostgresBin) {
      $env:Path = "$localPostgresBin;$env:Path"
    }
  }
}
$connectionMode = "Session Pooler"
$databaseHost = $sessionPoolerHost
$databasePort = $sessionPoolerPort
$databaseUser = $sessionPoolerUser
$directHost = "db.$projectRef.supabase.co"

function Test-TcpEndpoint {
  param(
    [Parameter(Mandatory = $true)]
    [string]$HostName,
    [Parameter(Mandatory = $true)]
    [int]$Port
  )

  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $connection = $client.BeginConnect($HostName, $Port, $null, $null)
    if (-not $connection.AsyncWaitHandle.WaitOne(4000, $false)) {
      return $false
    }

    $client.EndConnect($connection)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Get-UnresolvedPendingMigrationVersions {
  param(
    [string[]]$PendingVersions,
    [string[]]$DeferredVersions,
    [string[]]$SatisfiedSupplementalVersions
  )

  @(
    $PendingVersions | Where-Object {
      $DeferredVersions -notcontains $_ -and
      $SatisfiedSupplementalVersions -notcontains $_
    }
  )
}

function Protect-Output {
  param([string]$Text)

  if ([string]::IsNullOrEmpty($Text)) {
    return $Text
  }

  $safeText = $Text
  if (-not [string]::IsNullOrEmpty($plainPassword)) {
    $safeText = $safeText.Replace($plainPassword, "[REDACTED]")
  }
  $safeText = [regex]::Replace($safeText, '(?i)(postgres(?:ql)?://[^:/@\s]+:)[^@\s]+@', '$1[REDACTED]@')
  $safeText = [regex]::Replace($safeText, '(?i)(password\s*=\s*)("[^"]*"|\S+)', '$1[REDACTED]')
  $safeText = [regex]::Replace($safeText, '(?i)((?:SUPABASE|SERVICE_ROLE)[A-Z0-9_]*(?:KEY|TOKEN|PASSWORD)\s*[:=]\s*)\S+', '$1[REDACTED]')
  return $safeText
}

function Invoke-CapturedNativeCommand {
  param(
    [Parameter(Mandatory = $true)]
    [scriptblock]$Command
  )

  $previousErrorActionPreference = $ErrorActionPreference
  $nativePreferenceVariable = Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue
  $nativePreferenceExists = $null -ne $nativePreferenceVariable
  if ($nativePreferenceExists) {
    $previousNativeCommandPreference = $nativePreferenceVariable.Value
  }
  $commandText = $Command.ToString().Trim()
  $commandName = "unknown"
  if ($commandText -match '^\s*&\s+("[^"]+"|''[^'']+''|[^\s]+)') {
    $commandName = $Matches[1].Trim('"', "'")
  }
  $stdoutLines = @()
  $stderrLines = @()
  $powershellErrors = @()
  $stderrConvertedToErrorRecord = $false
  $invocationError = $null
  $exitCode = $null

  try {
    $ErrorActionPreference = "Continue"
    if ($nativePreferenceExists) {
      $PSNativeCommandUseErrorActionPreference = $true
    }
    $global:LASTEXITCODE = $null
    $capturedOutput = @(& $Command 2>&1)
    $exitCode = $LASTEXITCODE
    foreach ($item in $capturedOutput) {
      if ($item -is [System.Management.Automation.ErrorRecord]) {
        if ($item.FullyQualifiedErrorId -match 'NativeCommandError') {
          $stderrLines += $item.ToString()
          $stderrConvertedToErrorRecord = $true
        } else {
          $powershellErrors += $item.ToString()
        }
      } else {
        $stdoutLines += [string]$item
      }
    }
  } catch {
    $invocationError = Protect-Output $_.Exception.Message
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
    if ($nativePreferenceExists) {
      $PSNativeCommandUseErrorActionPreference = $previousNativeCommandPreference
    }
  }

  $stdout = $stdoutLines -join [Environment]::NewLine
  $stderr = $stderrLines -join [Environment]::NewLine
  $powershellErrorText = $powershellErrors -join [Environment]::NewLine
  $safeStdout = Protect-Output $stdout
  $safeStderr = Protect-Output $stderr
  $safePowerShellErrors = Protect-Output $powershellErrorText
  $failed = $null -ne $invocationError -or $null -eq $exitCode -or $exitCode -ne 0 -or $powershellErrors.Count -gt 0
  $diagnostic = [ordered]@{
    stage = $script:currentExecutionStage
    command = $commandName
    exitCode = $exitCode
    processFailed = $failed
    connectionPhase = if ($script:currentExecutionStage -eq "postgres_authentication") {
      "during_authentication"
    } elseif ($script:currentExecutionStage -match '^(production_|remote_|isolated_cli_|isolated_migration_dry_run$)') {
      if ($script:report.authentication -eq "succeeded") { "after_authentication" } else { "connection_not_verified" }
    } else {
      "local"
    }
    stderrConvertedToErrorRecord = $stderrConvertedToErrorRecord
    invocationError = $invocationError
    powershellErrors = $safePowerShellErrors.Substring(0, [Math]::Min(4000, $safePowerShellErrors.Length))
    stdout = $safeStdout.Substring(0, [Math]::Min(4000, $safeStdout.Length))
    stderr = $safeStderr.Substring(0, [Math]::Min(4000, $safeStderr.Length))
  }
  if ($null -ne $script:report -and $script:report.Contains("nativeCommandDiagnostics")) {
    $script:report.nativeCommandDiagnostics += $diagnostic
  }

  $combinedOutput = (@($safeStdout, $safeStderr, $safePowerShellErrors) |
    Where-Object { -not [string]::IsNullOrWhiteSpace($_) }) -join [Environment]::NewLine
  return [pscustomobject]@{
    command = $commandName
    stdout = $safeStdout
    stderr = $safeStderr
    powershellErrors = $safePowerShellErrors
    stderrConvertedToErrorRecord = $stderrConvertedToErrorRecord
    invocationError = $invocationError
    output = $combinedOutput.Trim()
    exitCode = $exitCode
    failed = $failed
  }
}

function Save-PreflightReport {
  $report | ConvertTo-Json -Depth 12 |
    Set-Content -LiteralPath $reportPath -Encoding utf8
}

function Invoke-LocalRestoreVerification {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ArchivePath
  )

  $docker = Get-Command docker -ErrorAction SilentlyContinue
  if (-not $docker) {
    return [ordered]@{
      status = "unavailable"
      detail = "Docker is unavailable for the Supabase-compatible isolated restore."
    }
  }

  $image = "supabase/postgres:17.12.0.002"
  try {
    $imageResult = Invoke-CapturedNativeCommand {
      & docker image inspect $image --format '{{.Id}}'
    }
    $imageId = $imageResult.output
    if ($imageResult.failed -or [string]::IsNullOrWhiteSpace($imageId)) {
      return [ordered]@{
        status = "unavailable"
        detail = "The cached Supabase PostgreSQL image $image is unavailable; no image was downloaded."
      }
    }

    $mount = "type=bind,source=$ArchivePath,target=/tmp/production-full.dump,readonly"
    $restoreScript = @'
set -eu
initdb -D /tmp/restore-data -U postgres --auth-local=trust --auth-host=trust --encoding=UTF8 --no-locale
pg_ctl start -D /tmp/restore-data -o "-h 127.0.0.1 -p 55432 -c listen_addresses=127.0.0.1" -w
cleanup() {
  pg_ctl stop -D /tmp/restore-data -m immediate -w >/dev/null 2>&1 || true
}
trap cleanup EXIT
createdb --host=127.0.0.1 --port=55432 --username=postgres restore_check
pg_restore --exit-on-error --no-owner --no-privileges --host=127.0.0.1 --port=55432 --username=postgres --dbname=restore_check /tmp/production-full.dump
psql --host=127.0.0.1 --port=55432 --username=postgres --dbname=restore_check -X -v ON_ERROR_STOP=1 -A -t -c "SELECT current_setting('server_version') || '|' || (SELECT count(*)::text FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')) || '|' || EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'supabase_vault')::text;"
'@
    $restoreScript = $restoreScript -replace "`r`n", "`n"
    $encodedRestoreScript = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($restoreScript))
    $containerCommand = "printf '%s' '$encodedRestoreScript' | base64 -d | bash"
    $dockerResult = Invoke-CapturedNativeCommand {
      & docker run --rm --network none --user 100:101 --mount $mount --tmpfs "/tmp/restore-data:rw,exec,nosuid,nodev,size=16g,uid=100,gid=101" --entrypoint bash $image -lc $containerCommand
    }
    $dockerOutput = $dockerResult.output
    if ($dockerResult.failed) {
      throw "Supabase-compatible isolated restore failed: $(Protect-Output $dockerOutput)"
    }
    $verifyOutput = ($dockerOutput -split "\r?\n" | Where-Object { $_ -match '^\d+\.\d+\|\d+\|(true|false)$' } | Select-Object -Last 1)
    if (-not $verifyOutput) {
      throw "The isolated restore completed without a valid PostgreSQL structure result: $(Protect-Output $dockerOutput)"
    }
    $values = $verifyOutput -split "\|"
    if ([int]$values[1] -eq 0 -or $values[2] -ne "true") {
      throw "The isolated restore is missing user tables or the supabase_vault extension."
    }
    return [ordered]@{
      status = "verified"
      serverVersion = $values[0]
      restoredUserTableCount = [int]$values[1]
      supabaseVaultAvailable = $true
      image = $image
      detail = "The complete custom archive restored in an isolated Supabase PostgreSQL container with no network and a read-only archive mount."
    }
  } catch {
    return [ordered]@{
      status = "failed"
      detail = Protect-Output $_.Exception.Message
    }
  }
}

function Invoke-ProductionSchemaVerifier {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ScriptPath
  )

  $previousPassword = $env:PGPASSWORD
  $previousSupabasePassword = $env:SUPABASE_DB_PASSWORD
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\SUPABASE_DB_PASSWORD -ErrorAction SilentlyContinue
  try {
    $nodeResult = Invoke-CapturedNativeCommand {
      & node $ScriptPath
    }
    return [pscustomobject]@{
      exitCode = $nodeResult.exitCode
      output = $nodeResult.output
      failed = $nodeResult.failed
    }
  } finally {
    $env:PGPASSWORD = $previousPassword
    $env:SUPABASE_DB_PASSWORD = $previousSupabasePassword
  }
}

function Invoke-ProductionCatalogVerifier {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ConnectionInfo
  )

  $catalogSql = @'
WITH application_rpcs(name) AS (
  VALUES
    ('set_live_room_youtube'),
    ('set_live_room_youtube_verification'),
    ('set_live_room_youtube_status'),
    ('clear_live_room_youtube'),
    ('set_live_room_session'),
    ('set_live_room_stream_appearance'),
    ('report_live_room_youtube_readiness'),
    ('get_live_room_youtube_readiness'),
    ('invalidate_live_room_youtube_readiness'),
    ('create_live_message'),
    ('create_live_reaction'),
    ('remove_live_message'),
    ('update_live_claim'),
    ('save_live_announcement'),
    ('save_business_announcement'),
    ('delete_live_announcement'),
    ('save_business_settings'),
    ('save_business_settings_with_payment_instructions'),
    ('save_live_session_overlay'),
    ('set_live_session_pinned_text'),
    ('set_live_customer_moderation'),
    ('heartbeat_live_room_viewer'),
    ('leave_live_room_viewer'),
    ('heartbeat_live_room_dashboard_viewer'),
    ('leave_live_room_dashboard_viewer'),
    ('get_live_room_viewer_count'),
    ('get_live_room_viewers'),
    ('get_live_room_summary'),
    ('record_live_room_viewer_likes'),
    ('get_daavi_follow_state'),
    ('set_daavi_customer_follow'),
    ('record_live_room_audit'),
    ('page_live_messages'),
    ('record_dashboard_auth_event'),
    ('set_live_data_retention_settings'),
    ('preview_live_data_cleanup'),
    ('run_live_data_cleanup'),
    ('get_daavi_database_overview'),
    ('get_daavi_database_diagnostics'),
    ('get_push_notification_delivery_summary'),
    ('enqueue_push_notification_run'),
    ('claim_push_notification_deliveries'),
    ('complete_push_notification_delivery'),
    ('cancel_push_notification_run')
)
SELECT jsonb_build_object(
  'identity', jsonb_build_object(
    'database', current_database(),
    'currentUser', current_user,
    'sessionUser', session_user,
    'serverVersion', current_setting('server_version'),
    'serverVersionNum', current_setting('server_version_num')
  ),
  'extensions', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('name', extname, 'version', extversion)
      ORDER BY extname
    )
    FROM pg_catalog.pg_extension
  ), '[]'::jsonb),
  'relations', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'name', n.nspname || '.' || c.relname,
        'kind', c.relkind,
        'owner', pg_catalog.pg_get_userbyid(c.relowner),
        'rowSecurityEnabled', c.relrowsecurity,
        'rowSecurityForced', c.relforcerowsecurity,
        'columns', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'name', a.attname,
              'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
              'notNull', a.attnotnull,
              'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
              'identity', a.attidentity,
              'generated', a.attgenerated
            ) ORDER BY a.attnum
          ), '[]'::jsonb)
          FROM pg_catalog.pg_attribute AS a
          LEFT JOIN pg_catalog.pg_attrdef AS d
            ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = c.oid
            AND a.attnum > 0
            AND NOT a.attisdropped
        ),
        'constraints', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'name', con.conname,
              'type', con.contype,
              'definition', pg_catalog.pg_get_constraintdef(con.oid, true)
            ) ORDER BY con.conname
          ), '[]'::jsonb)
          FROM pg_catalog.pg_constraint AS con
          WHERE con.conrelid = c.oid
        ),
        'indexes', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'name', idx.relname,
              'definition', pg_catalog.pg_get_indexdef(ind.indexrelid)
            ) ORDER BY idx.relname
          ), '[]'::jsonb)
          FROM pg_catalog.pg_index AS ind
          JOIN pg_catalog.pg_class AS idx ON idx.oid = ind.indexrelid
          WHERE ind.indrelid = c.oid
        ),
        'triggers', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'name', trg.tgname,
              'enabled', trg.tgenabled,
              'definition', pg_catalog.pg_get_triggerdef(trg.oid, true)
            ) ORDER BY trg.tgname
          ), '[]'::jsonb)
          FROM pg_catalog.pg_trigger AS trg
          WHERE trg.tgrelid = c.oid
            AND NOT trg.tgisinternal
        ),
        'policies', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'name', pol.policyname,
              'command', pol.cmd,
              'permissive', pol.permissive,
              'roles', pol.roles,
              'using', pol.qual,
              'withCheck', pol.with_check
            ) ORDER BY pol.policyname
          ), '[]'::jsonb)
          FROM pg_catalog.pg_policies AS pol
          WHERE pol.schemaname = n.nspname
            AND pol.tablename = c.relname
        ),
        'grants', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'grantee', g.grantee,
              'privilege', g.privilege_type,
              'grantable', g.is_grantable
            ) ORDER BY g.grantee, g.privilege_type
          ), '[]'::jsonb)
          FROM information_schema.role_table_grants AS g
          WHERE g.table_schema = n.nspname
            AND g.table_name = c.relname
            AND g.grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role', 'postgres')
        )
      ) ORDER BY c.relname
    )
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm')
  ), '[]'::jsonb),
  'applicationRpcs', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'signature', p.oid::regprocedure::text,
        'name', p.proname,
        'identityArguments', pg_catalog.pg_get_function_identity_arguments(p.oid),
        'result', pg_catalog.pg_get_function_result(p.oid),
        'securityDefiner', p.prosecdef,
        'volatility', p.provolatile,
        'settings', p.proconfig,
        'execute', jsonb_build_object(
          'public', EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(
              COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
            ) AS acl
            WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
          ),
          'anon', pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE'),
          'authenticated', pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE'),
          'serviceRole', pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
        ),
        'acl', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'grantee', CASE WHEN acl.grantee = 0
                THEN 'PUBLIC'
                ELSE pg_catalog.pg_get_userbyid(acl.grantee)
              END,
              'privilege', acl.privilege_type,
              'grantable', acl.is_grantable
            ) ORDER BY acl.grantee, acl.privilege_type
          ), '[]'::jsonb)
          FROM pg_catalog.aclexplode(
            COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
          ) AS acl
        ),
        'definition', pg_catalog.pg_get_functiondef(p.oid)
      ) ORDER BY p.proname, p.oid
    )
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proname IN (SELECT name FROM application_rpcs)
  ), '[]'::jsonb)
)::text;
'@

  $catalogResult = Invoke-CapturedNativeCommand {
    & psql $ConnectionInfo -X -v ON_ERROR_STOP=1 -A -t -c $catalogSql
  }
  $output = $catalogResult.output
  if ($catalogResult.failed) {
    throw "Could not read the production PostgreSQL catalog: $(Protect-Output $output)"
  }
  try {
    return $output | ConvertFrom-Json
  } catch {
    throw "The production PostgreSQL catalog query returned invalid JSON."
  }
}

Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:\PGSSLMODE -ErrorAction SilentlyContinue
Remove-Item Env:\SUPABASE_DB_PASSWORD -ErrorAction SilentlyContinue

$requiredTools = @("psql", "pg_dump", "pg_restore", "supabase", "node", "icacls.exe")
$missingTools = @(
  $requiredTools | Where-Object {
    -not (Get-Command $_ -ErrorAction SilentlyContinue)
  }
)
if ($missingTools.Count -gt 0) {
  throw "Missing required local tools: $($missingTools -join ', '). No password was requested."
}

if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "Approval manifest is missing: $manifestPath"
}
if (-not (Test-Path -LiteralPath $batchConfigurationPath)) {
  throw "Production migration batch is missing: $batchConfigurationPath"
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$batchConfiguration = Get-Content -LiteralPath $batchConfigurationPath -Raw | ConvertFrom-Json
if ($manifest.projectRef -ne $projectRef) {
  throw "Approval manifest project reference does not match the configured project."
}
if ($batchConfiguration.projectRef -ne $projectRef) {
  throw "Production migration batch project reference does not match the configured project."
}
if ($manifest.status -ne "production-authorized-pending-safety-gates") {
  throw "The production migration authorization is missing or has an unexpected status."
}
$manifestFiles = @($manifest.migrations | ForEach-Object { $_.file })
if (($manifestFiles -join "|") -ne ($approvedBatch -join "|") -or
    (@($batchConfiguration.migrations) -join "|") -ne ($approvedBatch -join "|")) {
  throw "Approval manifest does not contain exactly the approved migration batch."
}
$supplementalFiles = @($manifest.supplementalMigrations | ForEach-Object { $_.file })
if (($supplementalFiles -join "|") -ne ($supplementalMigrations -join "|") -or
    (@($batchConfiguration.supplementalRequiredMigrations) -join "|") -ne ($supplementalMigrations -join "|")) {
  throw "Approval manifest does not contain exactly the required supplemental migrations."
}
$manifestCandidateFiles = @($manifest.candidateMigrations | ForEach-Object { $_.file })
if (($manifestCandidateFiles -join "|") -ne (@($batchConfiguration.candidateMigrations) -join "|")) {
  throw "Production migration batch candidates do not match the approval manifest."
}
$manifestDeferredFiles = @($manifest.deferredMigrations | ForEach-Object { $_.file })
if (($manifestDeferredFiles -join "|") -ne ($deferredMigrations -join "|")) {
  throw "Approval manifest does not contain exactly the explicitly deferred migrations."
}
$batchExcludedFiles = @($batchConfiguration.excludedFromBatch)
if (@($batchExcludedFiles | Where-Object { $manifestDeferredFiles -notcontains $_ }).Count -gt 0) {
  throw "Production batch exclusions must also be explicitly deferred in the approval manifest."
}
if (@($manifestCandidateFiles | Where-Object { $manifestDeferredFiles -notcontains $_ }).Count -gt 0) {
  throw "Every unapproved candidate migration must also be explicitly deferred."
}

$localFiles = @(
  Get-ChildItem -LiteralPath $localMigrationDir -File |
    Where-Object { $_.Name -match '^\d{14}_[A-Za-z0-9_-]+\.sql$' } |
    Sort-Object Name
)
if ($CandidatePreflight) {
  $batch = @($localFiles | ForEach-Object { $_.Name })
}

$candidateChecksums = @()
foreach ($candidate in $manifest.candidateMigrations) {
  if ($candidate.approvalStatus -ne "not-authorized") {
    throw "Candidate migration is not explicitly marked as unauthorized: $($candidate.file)"
  }
  $candidatePath = Join-Path $localMigrationDir $candidate.file
  if (-not (Test-Path -LiteralPath $candidatePath)) {
    throw "Candidate migration file is missing: $($candidate.file)"
  }
  $candidateHash = (Get-FileHash -LiteralPath $candidatePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($candidateHash -ne $candidate.sha256) {
    throw "SHA-256 mismatch for unapproved candidate migration: $($candidate.file)"
  }
  $candidateChecksums += [pscustomobject]@{
    file = $candidate.file
    sha256 = $candidateHash
    approvalStatus = $candidate.approvalStatus
  }
}

$migrationChecksums = @()
foreach ($fileName in $batch) {
  $source = Join-Path $localMigrationDir $fileName
  if (-not (Test-Path -LiteralPath $source)) {
    throw "Approved migration file is missing: $fileName"
  }

  $entry = $manifest.migrations | Where-Object { $_.file -eq $fileName }
  if (-not $entry) {
    $entry = $manifest.supplementalMigrations | Where-Object { $_.file -eq $fileName }
  }
  $actualHash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
  if (-not $entry -and -not $CandidatePreflight) {
    throw "Migration is not present in the production approval manifest: $fileName"
  }
  if ($entry -and $actualHash -ne $entry.sha256) {
    throw "SHA-256 mismatch for approved migration: $fileName"
  }
  $migrationChecksums += [pscustomobject]@{
    file = $fileName
    sha256 = $actualHash
    approvalStatus = if ($entry) { "manifest_checksum_verified" } else { "not_in_approval_manifest" }
  }
}
foreach ($fileName in $deferredMigrations) {
  if (-not (Test-Path -LiteralPath (Join-Path $localMigrationDir $fileName))) {
    throw "Explicitly deferred migration file is missing: $fileName"
  }
}

if (Test-TcpEndpoint -HostName $directHost -Port 5432) {
  $connectionMode = "Direct"
  $databaseHost = $directHost
  $databasePort = 5432
  $databaseUser = "postgres"
} elseif (-not (Test-TcpEndpoint -HostName $sessionPoolerHost -Port $sessionPoolerPort)) {
  throw "Neither Direct nor Session Pooler is reachable on port 5432. No password was requested."
}

$connectionInfo = "host=$databaseHost port=$databasePort user=$databaseUser dbname=$databaseName sslmode=$sslMode connect_timeout=10"
$databaseUrl = "postgresql://$([uri]::EscapeDataString($databaseUser))@$databaseHost`:$databasePort/$databaseName`?sslmode=$sslMode"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$secureRoot = Join-Path $env:LOCALAPPDATA "PremiumCollections\production-preflight"
$runDirectory = Join-Path $secureRoot "$timestamp-$PID"
$backupDirectory = Join-Path $runDirectory "backup"
$workDir = Join-Path $runDirectory "isolated-cli"
$isolatedMigrationDir = Join-Path $workDir "supabase\migrations"
$backupArchive = Join-Path $backupDirectory "production-full.dump"
$backupSchema = Join-Path $backupDirectory "production-schema.sql"
$backupData = Join-Path $backupDirectory "production-data.sql"
$reportPath = Join-Path $runDirectory "preflight-report.json"
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$plainPassword = $null
$bstr = [IntPtr]::Zero
$script:currentExecutionStage = "local_initialization"
$report = [ordered]@{
  projectRef = $projectRef
  connectionMode = $connectionMode
  connection = [ordered]@{
    host = $databaseHost
    port = $databasePort
    username = $databaseUser
    database = $databaseName
    sslMode = $sslMode
  }
  authentication = "not_tested"
  localMigrationVersions = @()
  remoteAppliedVersions = @()
  remotePendingVersions = @()
  remoteOnlyVersions = @()
  approvedBatch = $approvedBatch
  mustBePendingVersions = $mustBePendingVersions
  supplementalRequiredMigrations = $supplementalMigrations
  deferredMigrations = $deferredMigrations
  selectedMigrationFiles = @()
  expectedPendingVersions = @()
  batchSelection = "pending_remote_pagination_rpc_check"
  candidatePreflight = [ordered]@{
    requested = [bool]$CandidatePreflight
    authorizedForApplication = $false
    status = if ($CandidatePreflight) { "unapproved_candidate" } else { "not_requested" }
  }
  migrationDependencies = [ordered]@{ status = "not_checked" }
  migrationChecksums = $migrationChecksums
  candidateMigrationChecksums = $candidateChecksums
  approvedAlreadyAppliedVersions = @()
  backup = [ordered]@{ status = "not_created" }
  productionSchemaVerification = [ordered]@{ status = "not_run" }
  isolatedDryRun = [ordered]@{ status = "not_run" }
  productionMigrationApplication = if ($ApplyApprovedMigrations) { "requested_not_started" } else { "not_requested" }
  restoreVerification = [ordered]@{ status = "not_performed" }
  nativeCommandDiagnostics = @()
}

New-Item -ItemType Directory -Force -Path $runDirectory | Out-Null
$script:currentExecutionStage = "secure_report_directory_setup"
$aclResult = Invoke-CapturedNativeCommand {
  & icacls.exe $runDirectory /inheritance:r /grant:r "${identity}:(OI)(CI)F"
}
if ($aclResult.failed) {
  $aclOutput = $aclResult.output
  throw "Could not restrict preflight output directory access (command $($aclResult.command), exit code $($aclResult.exitCode)): $aclOutput"
}
New-Item -ItemType Directory -Force -Path $backupDirectory | Out-Null

$localVersions = @(
  $localFiles | ForEach-Object { $_.BaseName.Substring(0, 14) }
)
$approvedVersions = @(
  $approvedBatch | ForEach-Object { $_.Substring(0, 14) } | Sort-Object
)
if (@($mustBePendingVersions | Where-Object { $approvedVersions -notcontains $_ }).Count -gt 0) {
  throw "Every version required to remain pending must be in the approved migration batch."
}
$supplementalVersions = @(
  $supplementalMigrations | ForEach-Object { $_.Substring(0, 14) } | Sort-Object
)
$deferredVersions = @(
  $deferredMigrations | ForEach-Object { $_.Substring(0, 14) } | Sort-Object
)
$report.localMigrationVersions = $localVersions
$reportPath = Join-Path $runDirectory "preflight-report.json"
Save-PreflightReport

$securePassword = Read-Host "Enter the Supabase database password locally" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $env:PGPASSWORD = $plainPassword
  $env:SUPABASE_DB_PASSWORD = $plainPassword
  $env:PGSSLMODE = $sslMode
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $bstr = [IntPtr]::Zero
}

try {
  $script:currentExecutionStage = "postgres_authentication"
  $authResult = Invoke-CapturedNativeCommand {
    & psql $connectionInfo -X -v ON_ERROR_STOP=1 -A -t -c "SELECT current_user || '|' || current_database();"
  }
  $authOutput = $authResult.output
  if ($authResult.failed) {
    $safeError = Protect-Output $authOutput
    throw "PostgreSQL authentication command failed (command $($authResult.command), exit code $($authResult.exitCode)): $safeError"
  }
  $report.authentication = "succeeded"
  Save-PreflightReport

  $script:currentExecutionStage = "remote_rpc_contract_check"
  $paginationRpcSql = "SELECT concat_ws('|', CASE WHEN p.oid IS NULL THEN 'missing' ELSE 'present' END, COALESCE(p.prosecdef::text, 'false'), COALESCE((p.provolatile = 's')::text, 'false'), COALESCE((p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp'])::text, 'false'), COALESCE(has_function_privilege('service_role', p.oid, 'EXECUTE')::text, 'false'), COALESCE(has_function_privilege('anon', p.oid, 'EXECUTE')::text, 'false'), COALESCE(has_function_privilege('authenticated', p.oid, 'EXECUTE')::text, 'false')) FROM (SELECT to_regprocedure('public.page_live_messages(uuid,timestamp with time zone,uuid,integer,boolean)')::oid AS oid) AS resolved LEFT JOIN pg_catalog.pg_proc AS p ON p.oid = resolved.oid;"
  $paginationRpcResult = Invoke-CapturedNativeCommand {
    & psql $connectionInfo -X -v ON_ERROR_STOP=1 -A -t -c $paginationRpcSql
  }
  $paginationRpcOutput = $paginationRpcResult.output
  if ($paginationRpcResult.failed) {
    throw "Could not verify the live pagination RPC contract: $(Protect-Output $paginationRpcOutput)"
  }
  $paginationRpcFields = $paginationRpcOutput -split "\|"
  if ($paginationRpcFields.Count -ne 7) {
    throw "The live pagination RPC contract check returned an unexpected result."
  }
  $paginationRpcVerified =
    $paginationRpcFields[0] -eq "present" -and
    $paginationRpcFields[1] -eq "true" -and
    $paginationRpcFields[2] -eq "true" -and
    $paginationRpcFields[3] -eq "true" -and
    $paginationRpcFields[4] -eq "true" -and
    $paginationRpcFields[5] -eq "false" -and
    $paginationRpcFields[6] -eq "false"
  $report.pageMessagePaginationRpc = [ordered]@{
    status = if ($paginationRpcVerified) { "secure_rpc_present" } else { "repair_required" }
    exists = $paginationRpcFields[0] -eq "present"
    securityDefiner = $paginationRpcFields[1] -eq "true"
    stable = $paginationRpcFields[2] -eq "true"
    fixedSearchPath = $paginationRpcFields[3] -eq "true"
    serviceRoleCanExecute = $paginationRpcFields[4] -eq "true"
    anonCanExecute = $paginationRpcFields[5] -eq "true"
    authenticatedCanExecute = $paginationRpcFields[6] -eq "true"
  }
  if ($CandidatePreflight) {
    $batch = @($localFiles | ForEach-Object { $_.Name })
    $expectedPendingVersions = @()
    $satisfiedSupplementalVersions = @()
    $report.batchSelection = "all_local_migrations; remote-pending selection after fresh history; unapproved read-only candidate"
  } elseif ($paginationRpcVerified) {
    $batch = $approvedBatch
    $expectedPendingVersions = @()
    $satisfiedSupplementalVersions = $supplementalVersions
    $report.batchSelection = "approved_batch_pending_subset; secure_pagination_rpc_present"
  } else {
    if ($supplementalMigrations.Count -eq 0) {
      throw "The secure pagination RPC is missing and its migration is not authorized in this batch."
    }
    $batch = @($approvedBatch + $supplementalMigrations)
    $expectedPendingVersions = @()
    $satisfiedSupplementalVersions = @()
    $report.batchSelection = "approved_migrations_plus_required_pagination_repair"
  }
  $report.selectedMigrationFiles = $batch
  $report.expectedPendingVersions = $expectedPendingVersions
  $report.supplementalMigrationDisposition = if ($paginationRpcVerified) {
    "existing_secure_function_satisfies_requirement; migration version will not be marked applied"
  } else {
    "included_as_a_required_migration"
  }
  Save-PreflightReport

  $historySql = "SELECT version::text FROM supabase_migrations.schema_migrations ORDER BY version;"
  $script:currentExecutionStage = "remote_migration_history"
  $historyResult = Invoke-CapturedNativeCommand {
    & psql $connectionInfo -X -v ON_ERROR_STOP=1 -A -t -c $historySql
  }
  $historyOutput = $historyResult.output
  if ($historyResult.failed) {
    throw "Could not read remote Supabase migration history: $(Protect-Output $historyOutput)"
  }
  $remoteVersions = @(
    $historyOutput -split "\r?\n" |
      ForEach-Object { $_.Trim() } |
      Where-Object { $_ -match '^\d{14}$' } |
      Sort-Object -Unique
  )
  $remotePending = @(
    $localVersions | Where-Object { $remoteVersions -notcontains $_ } | Sort-Object
  )
  $remoteOnly = @(
    $remoteVersions | Where-Object { $localVersions -notcontains $_ } | Sort-Object
  )
  if ($CandidatePreflight) {
    $batch = @(
      $localFiles |
        Where-Object { $remotePending -contains $_.BaseName.Substring(0, 14) } |
        ForEach-Object { $_.Name }
    )
    $expectedPendingVersions = @($remotePending)
    $unexpectedPending = @()
    $expectedNotPending = @()
    $requiredPendingNotPending = @()
    $deferredPending = @()
    $deferredNotPending = @()
    $satisfiedSupplementalVersions = @()
    $report.batchSelection = "all fresh remote-pending local versions; full canonical stream; candidate not authorized"
    $report.selectedMigrationFiles = $batch
    $report.expectedPendingVersions = $expectedPendingVersions
    $report.candidatePreflight = [ordered]@{
      requested = $true
      authorizedForApplication = $false
      status = "candidate_selected_from_fresh_remote_history"
      pendingMigrationCount = $batch.Count
      migrationVersions = $expectedPendingVersions
    }
  } else {
    $authorizedVersions = @($approvedVersions + $supplementalVersions | Sort-Object -Unique)
    $expectedPendingVersions = @(
      $authorizedVersions |
        Where-Object {
          $remotePending -contains $_ -and
          $satisfiedSupplementalVersions -notcontains $_
        } |
        Sort-Object
    )
    $approvedAlreadyAppliedVersions = @(
      $approvedVersions |
        Where-Object { $remoteVersions -contains $_ } |
        Sort-Object
    )
    $report.expectedPendingVersions = $expectedPendingVersions
    $report.approvedAlreadyAppliedVersions = $approvedAlreadyAppliedVersions
    $deferredPending = @(
      $remotePending | Where-Object { $deferredVersions -contains $_ }
    )
    $deferredNotPending = @(
      $deferredVersions | Where-Object { $remotePending -notcontains $_ }
    )
    $unexpectedPending = @(
      $remotePending | Where-Object {
        $expectedPendingVersions -notcontains $_ -and
        $satisfiedSupplementalVersions -notcontains $_ -and
        $deferredVersions -notcontains $_
      }
    )
    $expectedNotPending = @(
      $expectedPendingVersions | Where-Object { $remotePending -notcontains $_ }
    )
    $requiredPendingNotPending = @(
      $mustBePendingVersions | Where-Object { $remotePending -notcontains $_ }
    )
  }
  $report.remoteAppliedVersions = $remoteVersions
  $report.remotePendingVersions = $remotePending
  $report.remoteOnlyVersions = $remoteOnly
  $report.migrationHistoryDiscrepancies = [ordered]@{
    unexpectedLocalPending = $unexpectedPending
    expectedButNotPending = $expectedNotPending
    requiredApprovedVersionsNotPending = $requiredPendingNotPending
    explicitlyDeferredPending = $deferredPending
    deferredButNotPending = $deferredNotPending
    remoteVersionsMissingLocally = $remoteOnly
    supplementalPendingButSatisfiedInSchema = @(
      $remotePending | Where-Object { $satisfiedSupplementalVersions -contains $_ }
    )
  }
  Save-PreflightReport

  $requiredExistingRelations = @(
    "public.youtube_oauth_broadcast_accounts"
  )
  $dependencyValues = ($requiredExistingRelations | ForEach-Object { "('$_')" }) -join ","
  $dependencySql = "SELECT relation_name || '|' || CASE WHEN to_regclass(relation_name) IS NULL THEN 'missing' ELSE 'present' END FROM (VALUES $dependencyValues) AS required(relation_name) ORDER BY relation_name;"
  $script:currentExecutionStage = "remote_migration_dependency_check"
  $dependencyResult = Invoke-CapturedNativeCommand {
    & psql $connectionInfo -X -v ON_ERROR_STOP=1 -A -t -c $dependencySql
  }
  $dependencyOutput = $dependencyResult.output
  if ($dependencyResult.failed) {
    throw "Could not verify required migration dependencies: $(Protect-Output $dependencyOutput)"
  }
  $dependencyResults = @(
    $dependencyOutput -split "\r?\n" | ForEach-Object {
      $parts = $_ -split "\|", 2
      [pscustomobject]@{
        relation = $parts[0]
        status = $parts[1]
      }
    }
  )
  $missingDependencies = @(
    $dependencyResults | Where-Object { $_.status -ne "present" }
  )
  $report.migrationDependencies = [ordered]@{
    status = if ($missingDependencies.Count -eq 0) { "verified" } else { "missing_required_relations" }
    relations = $dependencyResults
    missing = $missingDependencies
  }
  Save-PreflightReport

  $script:currentExecutionStage = "production_catalog_verification"
  $report.productionCatalogVerification = Invoke-ProductionCatalogVerifier -ConnectionInfo $connectionInfo
  Save-PreflightReport

  $script:currentExecutionStage = "production_backup_pg_dump"
  $archiveResult = Invoke-CapturedNativeCommand {
    & pg_dump --dbname $connectionInfo --format=custom --no-owner --no-privileges --file $backupArchive
  }
  $archiveOutput = $archiveResult.output
  if ($archiveResult.failed) {
    throw "Production backup failed at stage $script:currentExecutionStage (command $($archiveResult.command), exit code $($archiveResult.exitCode)). stdout: $(Protect-Output $archiveResult.stdout) stderr: $(Protect-Output $archiveResult.stderr) PowerShell errors: $(Protect-Output $archiveResult.powershellErrors) Invocation error: $(Protect-Output $archiveResult.invocationError)"
  }
  $script:currentExecutionStage = "production_backup_archive_inspection"
  $tocResult = Invoke-CapturedNativeCommand {
    & pg_restore --list $backupArchive
  }
  $tocOutput = $tocResult.output
  if ($tocResult.failed) {
    throw "The database archive failed pg_restore structure validation: $(Protect-Output $tocOutput)"
  }
  $script:currentExecutionStage = "production_backup_schema_extract"
  $schemaResult = Invoke-CapturedNativeCommand {
    & pg_restore --schema-only --no-owner --no-privileges --file $backupSchema $backupArchive
  }
  $schemaOutput = $schemaResult.output
  if ($schemaResult.failed) {
    throw "Could not extract schema from the database archive: $(Protect-Output $schemaOutput)"
  }
  $script:currentExecutionStage = "production_backup_data_extract"
  $dataResult = Invoke-CapturedNativeCommand {
    & pg_restore --data-only --no-owner --no-privileges --file $backupData $backupArchive
  }
  $dataOutput = $dataResult.output
  if ($dataResult.failed) {
    throw "Could not extract data from the database archive: $(Protect-Output $dataOutput)"
  }
  foreach ($path in @($backupArchive, $backupSchema, $backupData)) {
    if (-not (Test-Path -LiteralPath $path) -or (Get-Item -LiteralPath $path).Length -eq 0) {
      throw "A production backup artifact is missing or empty: $path"
    }
  }
  $tableDataEntryCount = @(
    $tocOutput -split "\r?\n" | Where-Object { $_ -match '\bTABLE DATA\b' }
  ).Count
  $schemaHasDumpHeader = Select-String -LiteralPath $backupSchema -Pattern '^-- PostgreSQL database dump' -Quiet
  $dataHasDumpHeader = Select-String -LiteralPath $backupData -Pattern '^-- PostgreSQL database dump' -Quiet
  $schemaObjectCount = @(
    Select-String -LiteralPath $backupSchema -Pattern '^CREATE (TABLE|FUNCTION|TYPE|SCHEMA|VIEW|POLICY)' -CaseSensitive
  ).Count
  $dataCopyStatementCount = @(
    Select-String -LiteralPath $backupData -Pattern '^COPY .+ FROM stdin;$'
  ).Count
  if ($tableDataEntryCount -eq 0 -or
      -not $schemaHasDumpHeader -or
      -not $dataHasDumpHeader -or
      $schemaObjectCount -eq 0 -or
      $dataCopyStatementCount -eq 0) {
    throw "Backup headers or archive structure could not be verified."
  }

  $backupHashes = @(
    @($backupArchive, $backupSchema, $backupData) | ForEach-Object {
      $hash = Get-FileHash -LiteralPath $_ -Algorithm SHA256
      [pscustomobject]@{
        file = [System.IO.Path]::GetFileName($_)
        bytes = (Get-Item -LiteralPath $_).Length
        sha256 = $hash.Hash.ToLowerInvariant()
      }
    }
  )
  $report.backup = [ordered]@{
    status = "created_and_structure_checked"
    directory = $backupDirectory
    tableDataEntryCount = $tableDataEntryCount
    schemaObjectCount = $schemaObjectCount
    dataCopyStatementCount = $dataCopyStatementCount
    artifacts = $backupHashes
  }
  Save-PreflightReport
  $script:currentExecutionStage = "isolated_backup_restore"
  $report.restoreVerification = Invoke-LocalRestoreVerification -ArchivePath $backupArchive
  Save-PreflightReport

  $script:currentExecutionStage = "production_schema_verifier"
  $schemaRun = Invoke-ProductionSchemaVerifier -ScriptPath (Join-Path $root "backend\scripts\verify-supabase-live-schema.js")
  $schemaOutput = $schemaRun.output
  if (-not $schemaRun.failed) {
    try {
      $report.productionSchemaVerification = $schemaOutput | ConvertFrom-Json
    } catch {
      $report.productionSchemaVerification = [ordered]@{
        status = "invalid_verifier_output"
        detail = Protect-Output $schemaOutput
      }
    }
  } else {
    $report.productionSchemaVerification = [ordered]@{
      status = "failed"
      detail = Protect-Output $schemaOutput
    }
  }
  Save-PreflightReport

  $expectedMissingTables = @()
  $expectedMissingRpcs = @()
  $missingSchemaTables = @($report.productionSchemaVerification.missingTables)
  $missingSchemaRpcs = @($report.productionSchemaVerification.missingRpcs)
  $report.schemaVerificationGaps = [ordered]@{
    unexpectedMissingTables = @(
      $missingSchemaTables | Where-Object { $expectedMissingTables -notcontains $_ }
    )
    unexpectedMissingRpcs = @(
      $missingSchemaRpcs | Where-Object { $expectedMissingRpcs -notcontains $_ }
    )
    missingObjectsExpectedFromBatch = [ordered]@{
      tables = @($missingSchemaTables | Where-Object { $expectedMissingTables -contains $_ })
      rpcs = @($missingSchemaRpcs | Where-Object { $expectedMissingRpcs -contains $_ })
    }
  }
  Save-PreflightReport

  $script:currentExecutionStage = "remote_migration_scope_verification"
  if ($unexpectedPending.Count -gt 0 -or
      $expectedNotPending.Count -gt 0 -or
      $requiredPendingNotPending.Count -gt 0 -or
      $remoteOnly.Count -gt 0) {
    throw "Remote migration history does not match the exact approved and explicitly deferred migration scope. See $reportPath. Isolated dry run stopped."
  }

  New-Item -ItemType Directory -Force -Path $isolatedMigrationDir | Out-Null
  Set-Content -LiteralPath (Join-Path $workDir "supabase\config.toml") -Value "project_id = `"$projectRef`"" -Encoding utf8
  foreach ($version in $remoteVersions) {
    $stub = Join-Path $isolatedMigrationDir "$($version)_remote_applied.sql"
    Set-Content -LiteralPath $stub -Value "-- Remote migration $version is already applied; this stub executes no SQL." -Encoding utf8
  }
  foreach ($fileName in $batch) {
    $version = $fileName.Substring(0, 14)
    if ($expectedPendingVersions -contains $version) {
      Copy-Item -LiteralPath (Join-Path $localMigrationDir $fileName) -Destination (Join-Path $isolatedMigrationDir $fileName)
    }
  }

  $script:currentExecutionStage = "isolated_cli_migration_history"
  $migrationListResult = Invoke-CapturedNativeCommand {
    & supabase migration list "--remote=$databaseUrl" "--workdir=$workDir"
  }
  $migrationListOutput = $migrationListResult.output
  if ($migrationListResult.failed) {
    throw "Supabase CLI remote migration listing failed: $(Protect-Output $migrationListOutput)"
  }
  $report.supabaseCliMigrationList = Protect-Output $migrationListOutput
  Save-PreflightReport

  $script:currentExecutionStage = "isolated_migration_dry_run"
  $dryRunResult = Invoke-CapturedNativeCommand {
    & supabase db push "--remote=$databaseUrl" --dry-run --skip-vault "--workdir=$workDir"
  }
  $dryRunOutput = $dryRunResult.output
  if ($dryRunResult.failed) {
    throw "Isolated migration dry run failed: $(Protect-Output $dryRunOutput)"
  }
  $dryRunVersions = @(
    [regex]::Matches($dryRunOutput, '(?<!\d)20\d{12}(?!\d)') |
      ForEach-Object { $_.Value } |
      Sort-Object -Unique
  )
  $report.isolatedDryRun = [ordered]@{
    status = "completed"
    listedVersions = $dryRunVersions
    output = Protect-Output $dryRunOutput
  }
  Save-PreflightReport
  if (($dryRunVersions -join "|") -ne ($expectedPendingVersions -join "|")) {
    throw "Isolated dry run did not list exactly the selected pending migration versions. See $reportPath."
  }

  if ($ApplyApprovedMigrations) {
    $script:currentExecutionStage = "production_apply_preconditions"
    $applyBlockers = @()
    if ($report.backup.status -ne "created_and_structure_checked") {
      $applyBlockers += "A verified production backup is unavailable."
    }
    if ($report.restoreVerification.status -ne "verified") {
      $applyBlockers += "The production backup did not pass isolated restore verification."
    }
    if ($report.migrationDependencies.status -ne "verified") {
      $applyBlockers += "One or more required pre-existing migration dependencies are missing."
    }
    if ($report.productionSchemaVerification.status -notin @("verified_read_only", "incomplete")) {
      $applyBlockers += "The production schema verifier did not return a usable result."
    }
    if ($report.schemaVerificationGaps.unexpectedMissingTables.Count -gt 0 -or
        $report.schemaVerificationGaps.unexpectedMissingRpcs.Count -gt 0) {
      $applyBlockers += "The production schema verifier found missing objects outside this migration batch."
    }
    if ($applyBlockers.Count -gt 0) {
      $report.productionMigrationApplication = "blocked"
      $report.productionMigrationApplicationBlockers = $applyBlockers
      Save-PreflightReport
      throw "Production migration application stopped: $($applyBlockers -join ' ') See $reportPath."
    }

    $script:currentExecutionStage = "production_apply_confirmation"
    $confirmation = Read-Host "Type APPLY $projectRef to apply the exact authorized migration batch"
    if ($confirmation -cne "APPLY $projectRef") {
      $report.productionMigrationApplication = "cancelled_by_operator"
      Save-PreflightReport
      throw "The local production-apply confirmation did not match; no migrations were applied."
    }

    foreach ($checksum in $migrationChecksums) {
      $currentPath = Join-Path $localMigrationDir $checksum.file
      $currentHash = (Get-FileHash -LiteralPath $currentPath -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($currentHash -ne $checksum.sha256) {
        throw "SHA-256 changed after preflight for migration: $($checksum.file). No migrations were applied."
      }
    }

    $report.productionMigrationApplication = "applying"
    Save-PreflightReport
    $script:currentExecutionStage = "production_migration_application"
    $applyResult = Invoke-CapturedNativeCommand {
      & supabase db push "--remote=$databaseUrl" --skip-vault --yes "--workdir=$workDir"
    }
    $applyOutput = $applyResult.output
    $applyExitCode = $applyResult.exitCode
    $report.productionMigrationApplyOutput = Protect-Output $applyOutput

    $postHistoryResult = Invoke-CapturedNativeCommand {
      & psql $connectionInfo -X -v ON_ERROR_STOP=1 -A -t -c $historySql
    }
    $postHistoryOutput = $postHistoryResult.output
    if (-not $postHistoryResult.failed) {
      $postAppliedVersions = @(
        $postHistoryOutput -split "\r?\n" |
          ForEach-Object { $_.Trim() } |
          Where-Object { $_ -match '^\d{14}$' } |
          Sort-Object -Unique
      )
      $postPendingVersions = @(
        $localVersions | Where-Object { $postAppliedVersions -notcontains $_ } | Sort-Object
      )
      $postRemoteOnlyVersions = @(
        $postAppliedVersions | Where-Object { $localVersions -notcontains $_ } | Sort-Object
      )
      $report.remoteAppliedVersionsAfterApply = $postAppliedVersions
      $report.remotePendingVersionsAfterApply = $postPendingVersions
      $report.remoteOnlyVersionsAfterApply = $postRemoteOnlyVersions
      $report.remotePendingSatisfiedByExistingSchemaAfterApply = @(
        $postPendingVersions | Where-Object { $satisfiedSupplementalVersions -contains $_ }
      )
      $report.deferredPendingVersionsAfterApply = @(
        $postPendingVersions | Where-Object { $deferredVersions -contains $_ }
      )
      $postUnresolvedPendingVersions = @(
        Get-UnresolvedPendingMigrationVersions `
          -PendingVersions $postPendingVersions `
          -DeferredVersions $deferredVersions `
          -SatisfiedSupplementalVersions $satisfiedSupplementalVersions
      )
    } else {
      $report.remoteHistoryAfterApplyError = Protect-Output $postHistoryOutput
    }

    if ($applyResult.failed) {
      $report.productionMigrationApplication = "failed"
      Save-PreflightReport
      throw "Supabase CLI migration application failed: $(Protect-Output $applyOutput). Fresh remote history is recorded when available. See $reportPath."
    }
    if ($postHistoryResult.failed) {
      $report.productionMigrationApplication = "applied_history_check_failed"
      Save-PreflightReport
      throw "Migrations were applied but fresh remote migration history could not be verified. See $reportPath."
    }
    if ($postUnresolvedPendingVersions.Count -gt 0 -or $postRemoteOnlyVersions.Count -gt 0) {
      $report.productionMigrationApplication = "applied_history_mismatch"
      Save-PreflightReport
      throw "Migrations were applied but the fresh remote history has discrepancies. See $reportPath."
    }

    $postSchemaRun = Invoke-ProductionSchemaVerifier -ScriptPath (Join-Path $root "backend\scripts\verify-supabase-live-schema.js")
    $postSchemaOutput = $postSchemaRun.output
    if (-not $postSchemaRun.failed) {
      try {
        $report.productionSchemaVerificationAfterApply = $postSchemaOutput | ConvertFrom-Json
      } catch {
        $report.productionSchemaVerificationAfterApply = [ordered]@{
          status = "invalid_verifier_output"
          detail = Protect-Output $postSchemaOutput
        }
      }
    } else {
      $report.productionSchemaVerificationAfterApply = [ordered]@{
        status = "failed"
        detail = Protect-Output $postSchemaOutput
      }
    }
    if ($report.productionSchemaVerificationAfterApply.verified -ne $true) {
      $report.productionMigrationApplication = "applied_schema_incomplete"
      Save-PreflightReport
      throw "Migrations were applied but production schema verification is incomplete. See $reportPath."
    }
    $report.productionMigrationApplication = "applied_and_verified"
    Save-PreflightReport
    Write-Output "The exact authorized migration batch was applied and production schema verification passed."
  } else {
    $report.productionMigrationApplication = "not_requested"
    Save-PreflightReport
    if ($CandidatePreflight) {
      $report.candidatePreflight.status = "read_only_dry_run_completed"
      $report.candidatePreflight.authorizedForApplication = $false
      Save-PreflightReport
      Write-Output "Read-only candidate preflight completed; the candidate is not authorized and no migrations were applied."
    } else {
      Write-Output "Read-only preflight completed; no migrations were applied."
    }
  }
  Write-Output "Connection mode: $connectionMode ($databaseHost`:$databasePort, SSL $sslMode)."
  Write-Output "Secure report and backups: $runDirectory"
  Write-Output "Backup restore verification: $($report.restoreVerification.status)."
} catch {
  $report.failure = Protect-Output $_.Exception.Message
  if ($script:currentExecutionStage -eq "isolated_migration_dry_run" -and
      $report.nativeCommandDiagnostics.Count -gt 0) {
    $lastDiagnostic = $report.nativeCommandDiagnostics[-1]
    $report.isolatedDryRun = [ordered]@{
      status = "failed"
      command = $lastDiagnostic.command
      exitCode = $lastDiagnostic.exitCode
      diagnostics = $lastDiagnostic
    }
  }
  $report.failureContext = [ordered]@{
    stage = $script:currentExecutionStage
    exceptionType = $_.Exception.GetType().FullName
    fullyQualifiedErrorId = $_.FullyQualifiedErrorId
    lastCommand = if ($report.nativeCommandDiagnostics.Count -gt 0) {
      $report.nativeCommandDiagnostics[-1]
    } else {
      $null
    }
    authentication = $report.authentication
    connectionPhase = if ($report.authentication -eq "succeeded") { "after_authentication" } else { "before_or_during_authentication" }
  }
  Save-PreflightReport
  throw
} finally {
  if ($bstr -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
  if ($securePassword) {
    $securePassword.Dispose()
  }
  $plainPassword = $null
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\PGSSLMODE -ErrorAction SilentlyContinue
  Remove-Item Env:\SUPABASE_DB_PASSWORD -ErrorAction SilentlyContinue
}
