# Contributing to Screenshot Studio

Thanks for helping improve Screenshot Studio. Small, focused changes are easiest to review and the
render/export parity contract takes priority over convenience in any one shell.

## Set up the repository

You need Node.js 22.13+ and pnpm 12.10.1, the version pinned in `package.json`. Install pnpm once
with `npm install -g pnpm@12.10.1`; an existing Corepack setup also works.

```bash
git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git
cd Screenshot-Studio
./run.sh
```

On Windows, run `.\run.ps1` in PowerShell 5.1 or 7 instead; Git Bash and WSL are not needed.
`run` installs or refreshes the pinned dependencies and the Playwright Chromium builds used for
export when they are missing or outdated (a quick no-op otherwise), then starts Screenshot Studio.

| Task | macOS and Linux | Windows (PowerShell) |
|---|---|---|
| Start | `./run.sh` | `.\run.ps1` |
| Update | `git pull && ./run.sh` | `git pull; .\run.ps1` |
| Prepare without starting | `./install.sh` | `.\install.ps1` |
| Recover from a stale build cache | `./clean.sh && ./run.sh` | `.\clean.ps1; .\run.ps1` |

None of these scripts removes projects or exports.

### Windows

Windows PowerShell 5.1 and PowerShell 7 run the native counterparts `run.ps1`, `install.ps1`, and
`clean.ps1`, which behave like the `.sh` scripts. Git Bash or WSL are not required, though the `.sh`
scripts also work there.

| Task | Command |
|---|---|
| Open one project file in place | `$env:PROJECT_PATH = "$PWD\fixtures\sample\app-store-screenshots.json"; .\run.ps1` |
| Show what a script does | `Get-Help .\run.ps1 -Detailed` |

`$env:PROJECT_PATH` stays set for the rest of that PowerShell session; clear it with
`Remove-Item Env:PROJECT_PATH`. Windows client editions block local scripts by default. If
PowerShell reports that running scripts is disabled, run a script for that one process with
`powershell -ExecutionPolicy Bypass -File .\run.ps1`, or allow local scripts for your account with
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

The repository checks text out with LF line endings on every platform (see `.gitattributes`), so
keep editors from converting authored files to CRLF.

## Run from source

Open [http://localhost:3000](http://localhost:3000), then choose **New project** and a built-in
starter, or use **Import** to create a managed copy of an existing Folder, project ZIP, or complete
`app-store-screenshots.json` project.

In a source checkout, run the CLI as `pnpm screenshots <command>` from the repository root instead
of the installed `screenshots`. To open the bundled sample directly in place, or export it:

```bash
PROJECT_PATH="$PWD/fixtures/sample/app-store-screenshots.json" pnpm dev
pnpm screenshots export --project "$PWD/fixtures/sample/app-store-screenshots.json"
```

The sample appears in **Recent projects** and opens directly in Workspace. Editor saves update the
fixture in place, so copy it to a separate directory before experimenting with changes you do not
want to keep.

## Build local packages

To build and install local packages from a checkout:

```bash
pnpm build:cli-package
pnpm --dir packages/cli/package pack
pnpm --dir packages/editor/package pack
pnpm add --global ./packages/cli/package/screenshot-studio-cli-0.3.1.tgz ./packages/editor/package/screenshot-studio-editor-0.3.1.tgz
```

Building or verifying a local package does not create an npm publication, Git tag, GitHub release,
or announcement. Publication requires explicit owner authorization under
[`docs/releasing.md`](docs/releasing.md).

## Find your way around

[`docs/architecture-map.md`](docs/architecture-map.md) shows where each part of the codebase lives,
and [`docs/architecture.md`](docs/architecture.md) has diagrams of the package structure,
render/export parity, sessions and persistence, and trust boundaries.
[`docs/graph/index.html`](docs/graph/index.html) is an interactive graph of the same areas with the
imports and runtime links between them, generated from the code by `pnpm graph:architecture`. Open
it in a browser from a clone. The image below is a snapshot and may lag behind the code.

![Snapshot of the Screenshot Studio architecture graph](docs/images/readme/architecture-graph.png)

- `packages/core` — strict model, project operations, renderer mapping, export, resources, and store
  specifications.
- `packages/cli` — the `screenshots` command, its MCP server, and its loopback render host.
- `packages/editor` — the published package that carries the built editor web host.
- `apps/web` — Projects, Project details, Workspace, API routes, and the shared `/render` target.
- `fixtures` — sample and behavior-specific regression projects.
- `examples` — editable before and after sets, a connected panorama, and an RTL project.
- `skills` — the optional agent skill.
- `e2e` — focused Playwright/Vitest workflow and render-parity gates.
- `docs` — user guides, plus durable architecture, interaction, testing, safety, and release
  contracts.

## Make a change

Before changing the project, read `AGENTS.md`, `RULES.md`, and only the architecture or tracked
contract section relevant to your change. Keep project JSON inside the enforced schema and keep UI
and CLI pixels on the shared browser renderer.

1. Open an issue for behavior that changes the schema, renderer, export, or documented product contract.
2. Keep the patch to one concern and add the smallest practical regression test.
3. Add `SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0` to new authored `.ts`, `.tsx`, and `.mjs` source files.
   Do not add text headers to JSON, media, vendored/generated files, lockfiles, or third-party fonts.
4. Start with the narrow package test that covers the changed behavior. Add or run an exact E2E
   file only when that behavior requires a real browser, render host, or packed consumer. Do not run
   the full browser suite locally; CI owns `pnpm test:e2e` for the integration PR from `dev` into
   `main`. The leaf-group ownership and cost matrix lives in [`docs/testing.md`](docs/testing.md).
5. Update public documentation when the user-visible behavior or install path changes. The README
   stays a short overview: put details in the guide page under `docs/` that owns the topic, and
   link it from the README's feature table or documentation map.
6. Add a line under `Unreleased` in `CHANGELOG.md` for a user-visible change.

```bash
pnpm test          # full unit suite
pnpm test:core     # core unit tests
pnpm test:cli      # CLI unit tests
pnpm test:web      # web unit tests
pnpm typecheck     # all packages
pnpm lint          # repository lint
```

Commit subjects use `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `build:`, `chore:`, `style:`, or
`perf:` followed by a concise imperative description. Do not add agent attribution trailers.

## License

Read section 6 of the [Screenshot Studio Community License 1.0](LICENSE) before submitting
changes. Anyone can build, modify and test the project to contribute, including people at
companies. That permission only covers contribution work.

You keep ownership of your contribution. By submitting it for inclusion you grant Vitalii
Lavreniuk the rights to modify, distribute, sublicense and sell it as part of Screenshot Studio
and its derivatives, including under commercial terms. Make sure you have the right to grant
these permissions, including any employer approval. Preserve third-party licenses and notices.
