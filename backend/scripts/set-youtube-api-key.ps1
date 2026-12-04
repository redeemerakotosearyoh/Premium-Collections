$ErrorActionPreference = "Stop"

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$environmentPath = Join-Path $repositoryRoot "backend\.env"
$relativeEnvironmentPath = "backend/.env"

if (-not (Test-Path -LiteralPath $environmentPath -PathType Leaf)) {
  throw "Create backend/.env from backend/.env.example before configuring YouTube."
}

& git -C $repositoryRoot check-ignore --quiet -- $relativeEnvironmentPath
if ($LASTEXITCODE -ne 0) {
  throw "backend/.env must be ignored by Git before saving the YouTube API key."
}

$secureInput = $null
$keyPointer = [IntPtr]::Zero
$key = $null

try {
  $secureInput = Read-Host "YouTube API key (input hidden)" -AsSecureString
  if ($secureInput.Length -eq 0) {
    throw "Enter a non-empty YouTube API key."
  }

  $keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureInput)
  $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer)
  if ($key -notmatch "\A[A-Za-z0-9_-]+\z") {
    throw "The key contains unsupported characters; no value was saved."
  }

  $environmentText = [IO.File]::ReadAllText($environmentPath)
  $keyPattern = "(?m)^[ `t]*YOUTUBE_API_KEY[ `t]*=[^\r\n]*"
  if ([regex]::IsMatch($environmentText, $keyPattern)) {
    $replacement = [System.Text.RegularExpressions.MatchEvaluator]{
      param($match)
      "YOUTUBE_API_KEY=$key"
    }
    $environmentText = [regex]::Replace(
      $environmentText,
      $keyPattern,
      $replacement,
      1
    )
  } else {
    $newline = if ($environmentText.Contains("`r`n")) { "`r`n" } else { "`n" }
    if (
      $environmentText.Length -gt 0 -and
      -not $environmentText.EndsWith("`n") -and
      -not $environmentText.EndsWith("`r")
    ) {
      $environmentText += $newline
    }
    $environmentText += "YOUTUBE_API_KEY=$key$newline"
  }

  $utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)
  [IO.File]::WriteAllText($environmentPath, $environmentText, $utf8WithoutBom)

  $savedText = [IO.File]::ReadAllText($environmentPath)
  $savedEntry = [regex]::Match(
    $savedText,
    "(?m)^[ `t]*YOUTUBE_API_KEY[ `t]*=(?<value>[^\r\n]*)"
  )
  if (-not $savedEntry.Success -or $savedEntry.Groups["value"].Value -cne $key) {
    throw "The YouTube API key could not be verified after saving."
  }

  Write-Output "YOUTUBE_API_KEY saved and verified (value hidden)."
} finally {
  if ($keyPointer -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer)
  }
  if ($null -ne $secureInput) {
    $secureInput.Dispose()
  }
  Remove-Variable key -ErrorAction SilentlyContinue
}
