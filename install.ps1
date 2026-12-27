# SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

<#
.SYNOPSIS
Installs the pinned Screenshot Studio dependencies and the Chromium builds used for export.

.DESCRIPTION
Windows PowerShell counterpart of install.sh. It requires Node.js 22.13+, prefers pnpm on PATH and
falls back to Corepack, runs a frozen-lockfile install, and checks the Playwright Chromium builds.
Both steps are a quick no-op when nothing changed. It never removes projects or exports.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

function Write-StudioError([string]$Message) {
  [Console]::Error.WriteLine($Message)
}

# Native commands do not honor $ErrorActionPreference in Windows PowerShell 5.1, so every pnpm call
# checks its exit code to match the fail-fast behavior of install.sh.
function Invoke-StudioPnpm {
  $command, $prefix = $script:StudioPnpm
  $prefix = @($prefix | Where-Object { $_ })
  & $command @prefix @args
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

if (-not (Get-Command node -CommandType Application -ErrorAction SilentlyContinue)) {
  Write-StudioError 'Node.js 22.13+ is required.'
  exit 1
}

$nodeVersion = [string](& node -p 'process.versions.node')
$nodeParts = $nodeVersion.Trim().Split('.')
$nodeMajor = [int]$nodeParts[0]
$nodeMinor = [int]$nodeParts[1]
if ($nodeMajor -lt 22 -or ($nodeMajor -eq 22 -and $nodeMinor -lt 13)) {
  Write-StudioError "Node.js 22.13+ is required; found v$($nodeVersion.Trim())."
  exit 1
}

Push-Location -LiteralPath $PSScriptRoot
try {
  # Prefer pnpm on PATH; Corepack is only a fallback because Node.js 25+ no longer bundles it.
  # Corepack resolves the pinned pnpm from package.json in the current directory.
  if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    $script:StudioPnpm = @('pnpm')
  } elseif (Get-Command corepack -ErrorAction SilentlyContinue) {
    $script:StudioPnpm = @('corepack', 'pnpm')
  } else {
    $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json
    $pinned = $manifest.packageManager.Split('+')[0]
    Write-StudioError "pnpm is required. Install it once with: npm install -g $pinned"
    exit 1
  }

  Write-Output 'Installing Screenshot Studio dependencies...'
  Invoke-StudioPnpm install --frozen-lockfile

  Write-Output 'Checking the Chromium builds used for screenshot export...'
  Invoke-StudioPnpm exec playwright install chromium chromium-headless-shell

  Write-Output 'Screenshot Studio is ready.'
} finally {
  Pop-Location
}
