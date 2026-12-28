# In CI

The [license](../README.md#license) also applies to the GitHub Action and automated runs.
Individuals and companies of up to 3 people can use CI for their own apps for free. Larger
companies and client projects require a paid business license.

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

## Review only the changed screenshots

Check out the PR merge commit and its base in separate folders. Pass both project paths
to the same action so the CLI, browser, layout and profile match. See the
[copyable workflow](../examples/ci/screenshot-studio.yml). On the PR's **Checks** tab,
open the workflow run and click **Download screenshot review** in its summary. Extract the archive and open
`index.html` offline. Click either preview for the original PNG. The report is informational
and requires only read access to repository contents.

The report pairs PNGs by relative export path, including locale and size. Renames appear
as a removal and an addition. The review compares decoded RGBA pixels and dimensions, ignoring compression
and metadata differences. The ordinary export artifact still contains every current screen. Both versions
are visible to artifact readers, so use projects with shareable assets.

Use a new output directory for each comparison. If a baseline path is supplied, a missing
project or failed baseline render fails the job. For a first project, omit the baseline
until it exists on the base branch. To compare two existing exports locally from this repo after installing workspace dependencies:

```bash
node scripts/visual-review.mjs before/ after/ new-report/
```

## Inputs and outputs

| Input | Default | What it does |
|---|---|---|
| `project` | Required | The JSON file or its folder |
| `baseline-project` | Empty | Optional project folder or JSON file in a second checkout. Adds a review artifact named `<artifact-name>-review` |
| `layout` | The layout `export` ships | Which layout to check and export |
| `profile` | `default` | `default` or `fastlane` |
| `fail-on-warning` | `false` | `true` runs `check --strict`, so warnings fail the job too |
| `out` | `screenshots-export` | Export folder. A second invocation in the same job whose `out` resolves to the same folder (`out`, `./out`, `out/`, and the default included) fails with an error, because an export keeps files an earlier project left in the folder and the artifacts would mix. Set a distinct `out` on each invocation |
| `artifact-name` | `screenshots-<job id>` | Artifact names must be unique in a run, so a matrix or a job that runs the action twice sets one per entry, together with a distinct `out` |

Outputs: `review-path` (empty unless comparing), `out`, `check-log` (a file of its own for each invocation) and `cache-hit`.

## What the action does

The action supports Linux runners only. It installs `@screenshot-studio/cli` from npm at the version
in `packages/cli/package.json` at the ref you pin, so a commit between releases runs the last
release's CLI, and a commit whose version is not on npm yet fails at the install step. It caches the
Playwright Chromium, installs Playwright's system packages and fonts on every run (moving apt sources
from `packages.microsoft.com` aside meanwhile), sets up Node 22 for the rest of the job, and installs
the CLI into a private temporary folder, not your project.

To upload from CI, pass the store key through environment variables as described in
[Upload to a store](upload.md#from-the-cli).
