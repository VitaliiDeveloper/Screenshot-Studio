# Contributing to Screenshot Studio

Thanks for helping improve Screenshot Studio. Small, focused changes are easiest to review and the
render/export parity contract takes priority over convenience in any one shell.

## Set up the repository

Requirements are Node.js 22.13+ and pnpm 12.10.1 (`npm install -g pnpm@12.10.1`).

```bash
git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git
cd Screenshot-Studio
./run.sh
```

`./run.sh` installs the pinned dependencies and the Playwright Chromium builds used by export tests,
then starts the editor. Use `./install.sh` to prepare without starting.

### Windows

Windows PowerShell 5.1 and PowerShell 7 run the native counterparts `run.ps1`, `install.ps1`, and
`clean.ps1`, which behave like the `.sh` scripts. Git Bash or WSL are not required, though the `.sh`
scripts also work there.

```powershell
git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git
cd Screenshot-Studio
.\run.ps1
```

| Task | Command |
|---|---|
| Start | `.\run.ps1` |
| Prepare without starting | `.\install.ps1` |
| Recover from a stale build cache | `.\clean.ps1; .\run.ps1` |
| Open one project file in place | `$env:PROJECT_PATH = "$PWD\fixtures\sample\app-store-screenshots.json"; .\run.ps1` |
| Show what a script does | `Get-Help .\run.ps1 -Detailed` |

`$env:PROJECT_PATH` stays set for the rest of that PowerShell session; clear it with
`Remove-Item Env:PROJECT_PATH`. Windows client editions block local scripts by default. If
PowerShell reports that running scripts is disabled, run a script for that one process with
`powershell -ExecutionPolicy Bypass -File .\run.ps1`, or allow local scripts for your account with
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

The repository checks text out with LF line endings on every platform (see `.gitattributes`), so
keep editors from converting authored files to CRLF.

Before changing the project, read `AGENTS.md`, `RULES.md`, and only the architecture or tracked
contract section relevant to your change. Keep project JSON inside the enforced schema and keep UI
and CLI pixels on the shared browser renderer.

## Make a change

1. Open an issue for behavior that changes the schema, renderer, export, or documented product contract.
2. Keep the patch to one concern and add the smallest practical regression test.
3. Add `SPDX-License-Identifier: Apache-2.0` to new authored `.ts`, `.tsx`, and `.mjs` source files.
   Do not add text headers to JSON, media, vendored/generated files, lockfiles, or third-party fonts.
4. Start with the narrow package test that covers the changed behavior. Add or run an exact E2E
   file only when that behavior requires a real browser, render host, or packed consumer. Do not run
   the full browser suite locally; CI owns `pnpm test:e2e` for the integration PR from `dev` into
   `main`. The leaf-group ownership and cost matrix lives in `docs/testing.md`.
5. Update public documentation when the user-visible behavior or install path changes.
6. Add a line under `Unreleased` in `CHANGELOG.md` for a user-visible change.

Commit subjects use `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `build:`, `chore:`, `style:`, or
`perf:` followed by a concise imperative description. Do not add agent attribution trailers.

## License

The project is licensed under Apache-2.0. Unless you explicitly state otherwise, a contribution
intentionally submitted for inclusion is provided under that same license, as described in
`LICENSE`. Preserve applicable notices and keep third-party license texts with their assets.
