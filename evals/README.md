# Agent tasks

Run from the repository root after installing workspace dependencies. `node evals/run.mjs list`
prints the 30 prompts. `node --test evals/run.test.mjs` checks the scorer offline using untouched,
completed and over-edited projects. These are synthetic controls, not agent performance results.

## One trial

`setup` creates a fresh project from [Connected Launch](../examples/connected-launch) or
[RTL Delivery](../examples/rtl-delivery), including local assets. The German cases append a
German iPhone deck with untranslated copy. The direction repair starts with both Arabic screens
set to LTR. The canceled export starts after cancellation, with a review note and a missing PNG.

Give the agent the printed prompt and access only to the new project and the product under test.
Keep this checkout and the checker outside its writable workspace. Use a fresh session per task.
For example, this local CLI control solves the Connected Launch headline task:

```bash
trial="$(mktemp -d)/project"
node evals/run.mjs setup hero-copy "$trial"
start=$(date +%s)
pnpm screenshots element text hero headline 'Send it' --project "$trial"
pnpm screenshots element text hero hero-support 'Track every parcel' --project "$trial"
node evals/run.mjs check hero-copy "$trial" "$(( $(date +%s) - start ))" 0
```

For an agent trial, replace the two edits with the agent session. Measure elapsed wall seconds from
prompt handoff to final response or timeout, including retries. Supply the actual total USD charge
for all attempts from the runner's usage report. Zero means known free execution. Exclude fixture
setup and scoring. Use the same revision, permissions, time limit and spending cap across agents.
The export trial needs a locally installed browser for the agent to render its PNG.

## Scoring

`check <id> <directory> <seconds> <usd>` emits one JSON row per trial. Save rows outside the project.
Exit 0 means success, 1 means a failed trial and 2 means invalid arguments.

- `outcome` requires a strict current project with every requested field equal to its target.
  Export recovery compares the single-screen PNG with a fresh CLI render of the trusted example
  on the same runner. Dimensions and decoded pixels must match. This checks the result, not the retry history.
- `collateral` reports unrelated JSON edits (including reordering arrays) or changes to files and directories. `changedFiles` lists those file paths. JSON whitespace and object key order are
  ignored. Invalid projects fail with unknown collateral (`null`).
- `success` requires the outcome and zero collateral. Count timeouts and abandoned attempts as
  failures. Report successes out of 30, trials with collateral and unknown collateral separately,
  median seconds and total USD including failures. Compare repeated runs with the same task mix.
