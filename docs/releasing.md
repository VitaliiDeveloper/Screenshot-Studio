# Release and publication

The `0.4.0` candidate includes two packages at the same version: `@screenshot-studio/cli`
(commands, render host, render page, fonts) and `@screenshot-studio/editor` (the prebuilt editor web
host the CLI starts for `screenshots` without a command and for `dev`). Versions up to `0.1.1` were
the CLI package alone.
No npm publication, Git tag, GitHub release, or announcement is implied by a successful local build
or CI run.

## Build and inspect the candidate

Start from a clean checkout with Node.js 22.13+ and pnpm 12.10.1:

```bash
pnpm install --frozen-lockfile
pnpm check:release-candidate
mkdir -p artifacts
pnpm --dir packages/cli/package pack --pack-destination ../../../artifacts
pnpm --dir packages/editor/package pack --pack-destination ../../../artifacts
npm publish ./artifacts/screenshot-studio-cli-0.4.0.tgz --access public --dry-run --json
npm publish ./artifacts/screenshot-studio-editor-0.4.0.tgz --access public --dry-run --json
```

`check:release-candidate` builds the shared standalone host, generates each package's third-party
notices, packs temporary tarballs of both packages, and audits their files, runtime dependencies,
licenses, sizes (the CLI under 4 MiB packed, the editor under 64 MiB with its host under 96 MiB),
portability, shared version, and public documentation. The retained artifacts are
`artifacts/screenshot-studio-cli-0.4.0.tgz` and `artifacts/screenshot-studio-editor-0.4.0.tgz`. The
final commands are inspection-only: their JSON reports each retained tarball’s npm SHA-512 SRI and
packed size without publishing it.

`pnpm check:vulnerabilities` runs `pnpm audit --prod --audit-level high` against the lockfile and
fails on any high or critical advisory in production dependencies. It queries the npm registry, so it
needs network access and is a separate command from the offline-capable `check:release-candidate`.
Treat a failure as a release blocker; resolving it (upgrade or override) is an owner decision.

## Verify a clean local installation

```bash
pnpm add --global ./artifacts/screenshot-studio-cli-0.4.0.tgz ./artifacts/screenshot-studio-editor-0.4.0.tgz
screenshots setup
screenshots init --dir ./my-app-screenshots
screenshots dev --project ./my-app-screenshots/app-store-screenshots.json
screenshots export --project ./my-app-screenshots/app-store-screenshots.json
```

Then run `screenshots` with no command: it must open the project library at
`http://localhost:4747`, a second `screenshots` while it runs must reopen the same editor without
starting another, and a project created with **New project** must still be listed after Ctrl+C and
a new launch. `ss-studio` must run the same CLI: in `./my-app-screenshots`, `ss-studio .` must open
that project in the running editor, and with no editor running it must start one and open the
project. In a non-empty folder without a project, `ss-studio .` must offer to create one in
`./screenshot-studio`, and a second `ss-studio .` there must open it without asking.

With only the CLI tarball installed, `screenshots export` must still work, and `screenshots`
without a command and `screenshots dev` must exit printing
`npm install --global @screenshot-studio/editor@<version>` instead of starting an editor.

`screenshots setup` installs the Chromium headless shell with the exact Playwright version in the
package manifest; it is idempotent. The package has no `postinstall` script. In a clean consumer also
confirm the first-run behaviour with an empty browser cache (`PLAYWRIGHT_BROWSERS_PATH=$(mktemp -d)`):
`screenshots export` without a TTY must exit non-zero printing the install command and download
nothing, in a terminal it must ask before downloading (offering an installed Chrome or Edge as the
alternative), and an export from the editor must show the `screenshots setup` command.

Linux machines may require Playwright's documented system packages before Chromium can launch. The
browser download uses the machine or user cache and is not embedded in the package.

Interactive runs make one optional request per 24 hours to
`https://registry.npmjs.org/@screenshot-studio/cli/latest` and print a one-line notice when a newer
version exists (the result is cached in the user cache directory). Any network or registry failure
is ignored. Verify the opt-outs `SCREENSHOTS_NO_UPDATE_CHECK=1` and
`NO_UPDATE_NOTIFIER=1`; the check is also skipped when `CI` is set or output is not a terminal.

## Release gate

For the exact commit and artifact proposed for publication:

1. Confirm the workspace/package versions, release notes, `SECURITY.md`, and intended Git tag agree.
   `CHANGELOG.md` must have a dated entry for the version being released, with the `Unreleased`
   items moved under it.
2. Install with `pnpm install --frozen-lockfile`; do not change dependency resolutions during the
   release gate.
3. Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm check:community`, `pnpm check:spdx`,
   `pnpm check:vulnerabilities`, and `pnpm check:release-candidate`.
4. Run `pnpm test:e2e:package`. Let the `dev` to `main` integration CI own the complete browser gate,
   and require the package matrix on the exact candidate SHA to pass the supported OS/Node matrix.
5. Record each tarball’s SHA-512 SRI (`sha512-…`) and size from the pack result, then install those
   exact files into a clean temporary consumer and repeat the init, project-management, editor
   launch, and exact-export smoke. After publication, compare it with `npm view … dist.integrity`; do not treat
   a separate SHA-256 checksum as equivalent.
6. Review `THIRD_PARTY_NOTICES.md`, runtime dependency licenses, current Apple, Google, and
   Microsoft Store rules, `SECURITY.md`, and the limitations below. Confirm the rights to
   distribute contributions under both the [community and paid terms](../LICENSE). Use a new
   version for the first Community License release. The published 0.3.1 packages remain Apache-2.0.
   Keep the Homebrew tap's license metadata in sync when updating its package pin.
7. Confirm control of the `@screenshot-studio` npm scope, registry authentication, public access,
   release notes, rollback ownership, and announcement timing.

Any changed code, dependency resolution, generated host, package manifest, or tarball invalidates
the earlier artifact hash and requires a fresh gate.

## Publication boundary

Tagging, creating a GitHub release, authenticating to npm, running a non-dry-run `npm publish`, and
announcing a release each requires explicit owner authorization. The local `npm publish --dry-run
--json` inspection command above is the only publish-command exception and cannot publish a package.
A green build or CI result grants no publication authority.

### Release workflow

`.github/workflows/release.yml` publishes to npm through
[trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token exists in the
repository, its secrets, or any agent environment, and each version gets a provenance attestation
linking it to the workflow run and commit. It has only a `workflow_dispatch` trigger and never runs
on its own. Dispatching it, approving its environment, and pushing the tag it reads are each
publication steps that need the same explicit owner authorization as a manual publish; agents never
dispatch or approve it.

Given an existing tag `v<version>`, its `gate` job checks that the tag is on `main`, matches the
workspace version, and has a dated `CHANGELOG.md` entry, then runs gate steps 2 to 4 on the tagged
commit (`pnpm install --frozen-lockfile`, lint, typecheck, unit tests, `check:community`,
`check:spdx`, `check:vulnerabilities`, `test:e2e:package`, and `check:release-candidate`), packs both
tarballs, and records their SHA-512 SRI and size in the run summary. The manual gate steps 1, 5, 6,
and 7 and the green package matrix on the candidate SHA stay the owner's to confirm before approving.
The `publish` job runs in the `npm-publish` environment with only `contents: read` and
`id-token: write`, waits for a required reviewer, re-checks each downloaded tarball against the gated
SRI, publishes the editor and then the CLI with `npm publish --provenance`, and compares the registry
`dist.integrity` with the gated SRI. Then complete the registry-install smoke below.

Each package's publish is idempotent. The job reads the full registry packument (with a cache-busting
query, because registry reads lagged by minutes after 0.2.0 and 0.3.0) and skips a version whose `dist.integrity`
already equals the gated SRI, fails on a version present with a different integrity, and otherwise
publishes. If `npm publish` fails, it checks the packument again for five minutes and counts the
publish as done only if the gated integrity appears. The final comparison polls for up to 15 minutes
because the registry lagged 8 to 10 minutes for 0.2.0 and 0.3.0.

If the `publish` job fails after the editor is published, **re-run the failed jobs of the same run**
(this needs the same owner authorization and environment approval as the first run). The rerun reuses
that run's gated tarballs and integrity outputs, which the artifact keeps for 30 days, skips what is
already on the registry, and publishes the rest. A fresh dispatch packs and builds again, and those
builds are not proven reproducible: it recovers a partial release only if the new tarball's integrity
equals the one already published. Otherwise the publish job fails with the mismatch, and the
already-published version stays as it is (see the rollback rule below). A rerun that fails because the
registry still does not list a version it accepted is retried the same way once the lag has passed.

`npm publish` moves `latest` as soon as a version lands, so a CLI publish that fails after the
editor's leaves the editor on `latest` ahead of the CLI until the rerun. This is loud, not silent: the
CLI refuses a mismatched editor and prints the install command. Separating "upload" from "make
`latest`" was checked against npm's documentation (read 13 December 2026) and is not implemented,
because it needs an owner-side setting:

- Under trusted publishing, `npm dist-tag` needs npm 11.21.0 or later on the 11 line, or 12.2.0 or
  later ([Trusted publishing, "Managing dist-tags"](https://docs.npmjs.com/trusted-publishers); the
  npm CLI changelogs list "dist-tag: support OIDC authentication" under
  [11.21.0](https://github.com/npm/cli/blob/release/v11/CHANGELOG.md) and
  [12.2.0](https://github.com/npm/cli/blob/latest/CHANGELOG.md)). The pinned 11.6.2 is too old.
- Each trusted publisher must opt in with **Allow npm dist-tag**, which is off by default. An
  existing connection cannot be edited, so enabling it means deleting and recreating the connection
  for both packages, and a new connection expires unless its first publish succeeds within two days
  ([Trusted publishing, "Configuring" and "Managing"](https://docs.npmjs.com/trusted-publishers)).
- Provenance is generated automatically for an OIDC publish of a public package from a public repository
  ([same page, "Automatic provenance generation"](https://docs.npmjs.com/trusted-publishers)). The
  documentation ties it to the publish, not to the dist-tag; nothing says `--tag` changes it, but that
  has not been tested.
- Staged publishing (`npm stage publish`, npm 11.15.0 or later) is always allowed for a trusted
  publisher, but a maintainer must approve each staged version with 2FA, and `npm stage list`, `view`,
  `approve` and `reject` cannot use OIDC ([Staged publishing](https://docs.npmjs.com/staged-publishing),
  [`npm stage`](https://docs.npmjs.com/cli/v11/commands/npm-stage)). The workflow could not check what
  is already staged on a rerun, so it does not fit the idempotent publish above.

The design that fits is: publish both packages under a non-`latest` tag with provenance, verify both
gated integrities, then `npm dist-tag add` both to `latest`. Every step is safe to repeat, and
`latest` stays on the previous release until both packages are verified. It is not atomic across two
packages: if the second promotion fails, `latest` is mismatched until the rerun. Before adopting it,
the owner enables **Allow npm dist-tag** on both trusted publishers (best when they are created) and
the workflow's npm pin moves to 11.21.0 or later. Promoting by hand with 2FA, after the registry-install
smoke below, needs neither.

One-time owner setup, before the first workflow release:

1. On npmjs.com, for each of `@screenshot-studio/cli` and `@screenshot-studio/editor`, open
   **Settings → Trusted publishing** and add a GitHub Actions publisher with owner
   `VitaliiDeveloper`, repository `Screenshot-Studio`, workflow filename `release.yml`, and
   environment `npm-publish`. Under **Allowed actions**, allow `npm publish`: connections created
   after 3 September 2026 default to staging only ([Trusted publishing, "Configuring"](https://docs.npmjs.com/trusted-publishers)).
2. In the GitHub repository settings, create the `npm-publish` environment, add the owner (and only
   other people allowed to publish) as required reviewers, enable **Prevent self-review** if more
   than one reviewer exists, and limit deployment branches to `main`. Dispatch the workflow from
   `main`: an environment rule checks the ref the workflow runs from, not the tag input, and the
   gate also refuses any other ref.
3. After the first successful workflow release, set each package's publishing access on npmjs.com
   to require two-factor authentication and disallow tokens, and revoke any automation tokens, so the
   workflow is the only publishing path.

Until that setup exists, or if the workflow is unavailable, publish manually as follows.

After authorization, publish the already-hashed tarballs rather than rebuilding them. Publish the
editor first, so a CLI that names `@screenshot-studio/editor@<version>` never points at a missing
version:

```bash
npm publish ./artifacts/screenshot-studio-editor-<version>.tgz --access public
npm publish ./artifacts/screenshot-studio-cli-<version>.tgz --access public
npm view @screenshot-studio/editor@<version> dist.integrity dist.tarball
npm view @screenshot-studio/cli@<version> dist.integrity dist.tarball
npm install --global @screenshot-studio/cli@<version> @screenshot-studio/editor@<version>
screenshots init --dir ./registry-install-smoke
```

Compare the registry metadata with the reviewed artifact and complete a clean registry-install
smoke. If the digest, manifest, or smoke differs, stop promotion and record the failure. Never
overwrite or silently rebuild a published version; use the registry's deprecation mechanism and a
new reviewed patch version when remediation is required.

### Verify the public walkthrough

After both npm packages are available, follow the [Paceway demo](agents.md#follow-the-paceway-demo)
from a clean directory. Confirm the editor and CLI are the intended version. Use the public
GitHub skill installer in a fresh Codex session, check the German edit and compare the four
exported PNGs with the finished project. The editor chat and the skill must work without MCP.

Once the production site serves the matching demo, verify its video, downloads and agent setup
links. Use [the production URL](https://screenshot-studio-b1v.pages.dev/) for the GitHub About
website field when the owner approves the public update. Keep preview URLs out of that field.

## Homebrew tap

`brew install vitaliideveloper/tap/screenshot-studio` installs the npm tarballs through
`Formula/screenshot-studio.rb` in [`VitaliiDeveloper/homebrew-tap`](https://github.com/VitaliiDeveloper/homebrew-tap).
From the first two-package version the formula must install both: the CLI tarball as its `url` and
the editor tarball as a `resource` installed into the same `node_modules`, so the CLI resolves it.
The tap only follows a version that is already on npm. Pushing to it is publication, so each update
needs the same explicit owner authorization. Point `url` at the registry tarball and set `sha256`
from that downloaded file, after checking the file against the registry integrity:

```bash
curl -fsSLO https://registry.npmjs.org/@screenshot-studio/cli/-/cli-<version>.tgz
shasum -a 256 cli-<version>.tgz
echo "sha512-$(openssl dgst -sha512 -binary cli-<version>.tgz | base64)"
npm view @screenshot-studio/cli@<version> dist.integrity
```

Before pushing, run `brew install --build-from-source`, `brew test`, and `brew audit --strict --online`
for `vitaliideveloper/tap/screenshot-studio`. The formula pins `node@24` and sets
`SCREENSHOTS_NO_UPDATE_CHECK=1` because the update notice names the npm command. Move the pin to the
next Node.js LTS before Homebrew deprecates `node@24`.

Keep the formula description consistent with the product, for example
`Create product marketing screenshots for app stores and the web`.
Include this optional step in the formula's `caveats` alongside the
Chromium setup command. Keep agent configuration under the user's control.

```text
Optional Screenshot Studio skill for external coding agents
  npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -g
For MCP client setup, run screenshots mcp --help.
```

## Upgrade or uninstall

Upgrade with `npm install --global @screenshot-studio/cli@latest @screenshot-studio/editor@latest`
and remove both with `npm uninstall --global @screenshot-studio/cli @screenshot-studio/editor`, or
use `brew upgrade screenshot-studio` and `brew uninstall screenshot-studio`. Candidate tarballs
installed for verification are removed with
`pnpm remove --global @screenshot-studio/cli @screenshot-studio/editor`.

The CLI accepts only the complete strict schema v1 document; historical internal development formats
are unsupported. Back up project JSON in Git and test future schema-changing versions against a copy
before upgrading.

Uninstalling the CLI does not remove projects, exports, or Playwright's shared browser cache.

## Current limitations

- Export is intentionally Chromium-only; Firefox and WebKit are editor smoke targets, not alternate
  pixel-parity renderers.
- Node.js 22.13+ is required on Linux, macOS, and Windows.
- On Windows the editor starts Codex only where its MXC sandbox passes the readiness check
  (Windows 11 24H2 build 26100.9278, 25H2 build 26200.9278, or later), and never starts Claude Code,
  whose sandbox does not run on native Windows; see [agents-windows.md](agents-windows.md). A user's
  own agent can still drive a project through the CLI and the agent skill.
- Only presets in `store-specs.json` are supported.
- Groups are one level, do not clip children, and cannot nest.
- Rendered fonts must be bundled built-ins or registered project assets; export rejects
  machine-dependent fallback fonts.
- Background removal handles edge-connected flat or near-uniform colours, not complex photographic
  segmentation.
- The editor and CLI are local-first. There is no hosted collaboration, cloud storage, telemetry,
  or bundled AI provider. The only automatic network calls are the one-time Chromium download
  you approve and the optional daily update check described above.
