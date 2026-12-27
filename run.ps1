# SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

<#
.SYNOPSIS
Installs or refreshes Screenshot Studio, then starts the editor at http://localhost:3000.

.DESCRIPTION
Windows PowerShell counterpart of run.sh. It runs install.ps1 first, which is a quick no-op when
nothing changed, then starts the web package. Set $env:PROJECT_PATH beforehand to open one project
file in place.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

# Dot-sourced to reuse the pnpm command it resolves. Its `exit` leaves only install.ps1, and every
# exit path sets $LASTEXITCODE, so a failed install stops here before the editor starts.
. (Join-Path $PSScriptRoot 'install.ps1')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$previousTelemetry = $env:NEXT_TELEMETRY_DISABLED
Push-Location -LiteralPath $PSScriptRoot
try {
  $env:NEXT_TELEMETRY_DISABLED = '1'
  Write-Output 'Starting Screenshot Studio at http://localhost:3000 ...'
  # Call the web package directly: the root "dev" script shells out to a bare `pnpm`,
  # which is not on PATH when pnpm comes from Corepack.
  Invoke-StudioPnpm --filter '@screenshot-studio/web' dev
} finally {
  # Scripts share the caller's session environment, unlike a bash child process.
  $env:NEXT_TELEMETRY_DISABLED = $previousTelemetry
  Pop-Location
}
