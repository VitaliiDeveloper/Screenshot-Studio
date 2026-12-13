# In CI

The repository root is a composite GitHub Action. It runs `screenshots check --render`, so a pull
request fails with the readable issue list in the job log, and only when the check passes runs
`screenshots export` and uploads the export folder as a workflow artifact. Copy
[`examples/ci/screenshot-studio.yml`](../examples/ci/screenshot-studio.yml):

```yaml
jobs:
  screenshots:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: VitaliiDeveloper/Screenshot-Studio@<commit-sha>
        with:
          project: screenshots/app-store-screenshots.json
```

## Inputs and outputs

| Input | Default | What it does |
|---|---|---|
| `project` | Required | The JSON file or its folder |
| `layout` | The layout `export` ships | Which layout to check and export |
| `profile` | `default` | `default` or `fastlane` |
| `fail-on-warning` | `false` | `true` runs `check --strict`, so warnings fail the job too |
| `out` | `screenshots-export` | Export folder. A second invocation in the same job whose `out` resolves to the same folder (`out`, `./out`, `out/`, and the default included) fails with an error, because an export keeps files an earlier project left in the folder and the artifacts would mix. Set a distinct `out` on each invocation |
| `artifact-name` | `screenshots-<job id>` | Artifact names must be unique in a run, so a matrix or a job that runs the action twice sets one per entry, together with a distinct `out` |

Outputs: `out`, `check-log` (a file of its own for each invocation) and `cache-hit`.

## What the action does

The action supports Linux runners only. It installs `@screenshot-studio/cli` from npm at the version
in `packages/cli/package.json` at the ref you pin, so a commit between releases runs the last
release's CLI, and a commit whose version is not on npm yet fails at the install step. It caches the
Playwright Chromium, installs Playwright's system packages and fonts on every run (moving apt sources
from `packages.microsoft.com` aside meanwhile), sets up Node 22 for the rest of the job, and installs
the CLI into a private temporary folder, not your project.

To upload from CI, pass the store key through environment variables as described in
[Upload to a store](upload.md#from-the-cli).
