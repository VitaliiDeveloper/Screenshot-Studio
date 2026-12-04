# SPDX-License-Identifier: Apache-2.0

<#
.SYNOPSIS
Removes Screenshot Studio build and test caches.

.DESCRIPTION
Windows PowerShell counterpart of clean.sh. It runs scripts/clean.mjs, which owns the list of
generated paths and never removes projects or exports.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

& node (Join-Path $PSScriptRoot 'scripts/clean.mjs')
exit $LASTEXITCODE
