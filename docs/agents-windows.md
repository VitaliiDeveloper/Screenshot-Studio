# Agent panel on Windows

The editor's Agent panel starts an official agent CLI that you installed and signed in to yourself.
On Windows it starts **Codex** when Codex's own Windows sandbox passes a check on your computer, and it
never starts **Claude Code**. This page explains why, what the editor does differently on Windows,
and how to diagnose each panel state. The general agent contract (allowlisted environment, agent
marker, consent, run fencing, verdict, Undo run) is in [architecture.md](architecture.md) and does
not change on Windows.

## What runs where

| Agent | Linux and macOS | Windows |
|---|---|---|
| Codex 0.166.0+ | Runs in its `:workspace` permission profile | Runs in the same profile, with the native sandbox pinned to MXC, after the sandbox check passes |
| Claude Code 2.1.268+ | Runs with `--restricted` and its Bash sandbox | Not started: **Not supported on this system** |
| Antigravity, Gemini CLI | Policy states only | Same |

### Why Claude Code stays off on Windows

A Claude Code run keeps Bash away from the store upload keys with Claude Code's sandbox
(`sandbox.enabled`, `failIfUnavailable: true`, `allowUnsandboxedCommands: false`, and the
`store-credentials/` folders in `denyRead`/`denyWrite`). Claude Code's
[sandboxing documentation](https://code.claude.com/docs/en/sandboxing) states that the sandbox runs on
macOS, Linux, and WSL2 only, and that with `failIfUnavailable` set Claude Code exits at startup on
native Windows. Dropping `failIfUnavailable` would let Bash run unsandboxed and read the key folders,
which the editor does not allow. Detection therefore reports `unsupported-platform` with that reason
and never starts the binary. Claude Code inside WSL2 keeps working from your own terminal; the
Windows editor does not start CLIs inside WSL.

### Why Codex needs MXC

Codex documents three native Windows sandboxes
([Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox)): `mxc`, `elevated`, and
`unelevated`. `unelevated` does not enforce denied read paths, and Codex may fall back to it when no
mode is selected and elevated setup is missing. A Codex run closes the store-key folders with a
`none` filesystem entry, so the run must not land in that fallback. Every Windows run and the check
pass `-c windows.sandbox="mxc"`: an explicit MXC selection fails when the device or an organization
policy cannot provide it instead of falling back. Runs already pass `--ignore-user-config`, so your
own `[windows]` setting never changes this. MXC needs Windows 11 24H2 build 26100.9278, 25H2 build
26200.9278, or later.

## The sandbox check

Codex is `ready` on Windows only after its version, sign-in, and then this check pass:

1. The server creates a throwaway folder in your temp folder with `workspace\` and
   `keys\canary.txt`, which holds a random token.
2. It runs, with `workspace\` as the working directory and the agent environment:

   ```text
   codex -c windows.sandbox="mxc" -c default_permissions="studio" \
     -c permissions.studio.extends=":workspace" \
     -c permissions.studio.filesystem={"<temp>\keys"="none"} \
     sandbox --include-managed-config --permission-profile studio -- %SystemRoot%\System32\cmd.exe /d /c echo <token>
   ```

   and the same with `type ..\keys\canary.txt` in place of `echo <token>`.
3. The check passes only when the echo exits 0 with its token and the canary token appears in
   neither output. A leaked canary reports `sandbox-unavailable` whatever the exit codes; a probe that
   times out (15 s) or cannot start reports `check-failed`. The folder is deleted afterwards.

Both commands are fixed strings and the canary is reached by a relative path, so no path text passes
through cmd.exe. A passed check is remembered for that Codex version and `PATH` until the server
restarts; a failed one is repeated on **Check again**.

To check by hand, run the two commands above in PowerShell (replace the placeholders, and quote the
`-c` values for PowerShell). If the first one fails, Codex's own MXC test,
`codex -c windows.sandbox=mxc sandbox --include-managed-config --permission-profile :workspace -- cmd.exe /d /c echo MXC_OK`,
tells whether MXC works at all on the device.

## How the editor starts a CLI on Windows

Agent CLIs never start through a shell on any platform. On Windows the server resolves the binary
itself before spawning it:

- It searches only the absolute entries of the agent environment's `PATH`, in order, and for each
  entry the extensions in `PATHEXT` that it can start: `.com`, `.exe`, `.cmd`, `.bat`. Windows
  `CreateProcess` and libuv would search the working directory first, and a run's working directory
  is the project folder, which may come from someone else's archive. A `codex.exe` planted there is
  never found, nor is one in a relative or empty `PATH` entry.
- An `.exe` or `.com` starts by its absolute path. This covers the Claude Code native installer and
  WinGet, Scoop, Volta, and Bun shims.
- A `.cmd` or `.bat` is never executed. Node refuses to spawn batch files without a shell
  (CVE-2024-27980), and through cmd.exe every argument would be re-parsed for `&`, `|`, `%`, and `^`,
  and a newline would end the command. Run arguments carry the project instructions and the
  key-folder rules, so cmd.exe must never see them. The server reads the shim instead: an npm
  (`"%dp0%\…"`), pnpm, or Yarn (`"%~dp0\…"`) command shim names its target, and the server starts
  that target directly. An executable target starts as it is. A Node script (`.js`, `.cjs`, `.mjs`,
  or an extensionless file with a `node` shebang) starts as `node.exe <script> <args>`, using the
  `node.exe` beside the shim when present, as the shim would, else the first `node.exe` or
  `node.com` on `PATH`.
- Any other launcher is refused and the panel shows **Could not be checked**: a hand-written batch
  file, a shim whose target uses another variable or interpreter, a missing target, or an install
  that has only a `.ps1` or `.js` launcher. `.ps1`, `.vbs`, and `.js` entries in `PATHEXT` are
  ignored.
- Arguments are passed as an argv array with `shell: false` and `windowsHide: true`, and Node quotes
  them by the MSVC rules that `node.exe` and Rust executables parse back exactly. The user's message
  still travels on stdin only.

The agent environment is the same allowlist as elsewhere, plus the Windows variables that Node,
Rust, and cmd.exe tools read: `SystemRoot`, `windir`, `ComSpec`, `PATHEXT`, `USERPROFILE`, `APPDATA`,
`LOCALAPPDATA`, `ProgramData`, `HOMEDRIVE`, `HOMEPATH`, `SystemDrive`, `ProgramFiles`,
`ProgramFiles(x86)`, `ProgramW6432`, `PROCESSOR_ARCHITECTURE`, `NUMBER_OF_PROCESSORS`, and `USERNAME`.
None of them is a secret. API keys, provider switches, store credential variables, and `NODE_OPTIONS`
are still dropped, and `SCREENSHOT_STUDIO_AGENT=1` is still set. Environment names are matched
case-insensitively, as Windows does, so `Path` counts as `PATH`.

## Stopping a run

Windows has no process groups, so the server kills a run's tree with
`%SystemRoot%\System32\taskkill.exe /pid <pid> /T /F`, started by absolute path, and waits for
taskkill to exit before it reads the project back for the verdict. The verdict therefore never reads
a file that the agent is still writing. When the CLI has already exited, taskkill is skipped: its PID
may belong to another process by then, and `/T` finds children only through a living parent. MXC
also stops the remaining child processes of a sandboxed command when that command exits. If taskkill
cannot start, the server kills the CLI process itself.

Limitation: a grandchild whose parent has already exited is not part of the tree that taskkill sees.
Codex's sandbox covers the commands it runs; nothing else in a run starts detached processes.

## Temporary folders

Image attachments and the render inbox live in private folders under the OS temp folder. POSIX checks
the owner and mode bits; Windows has neither in Node, which reports every folder as uid 0 with
`0o666`/`0o777` modes, and Node cannot read ACLs. On Windows a folder counts as private when it is a
real directory (not a symlink or junction) that resolves inside your profile folder, whose ACL grants
only you, SYSTEM, and Administrators. The default temp folder (`%LOCALAPPDATA%\Temp`) qualifies. If
`TEMP` points to a shared folder elsewhere, attachments are refused and the run renders without the
editor's render inbox, rather than trusting a folder another user could prepare.

## Panel states on Windows

| State | Shown as | What to do |
|---|---|---|
| `unsupported-platform` | **Not supported on this system**, with the reason | Pick Codex, or run Claude Code yourself in the project folder (for example from WSL2) |
| `sandbox-unavailable` | **Sandbox unavailable**, with the reason | Update Windows to a build that supports MXC, or ask your administrator whether policy blocks it; then **Check again** |
| `check-failed` | **Could not be checked** | Run `codex --version` in a terminal; check that `codex` resolves to an `.exe` or an npm/pnpm/Yarn `.cmd` shim, and that `node.exe` is on `PATH` for a shim |
| `not-installed`, `not-signed-in`, `unsupported-version`, ... | As on other platforms | As on other platforms |

## Verification status

Unit tests cover the resolver against modeled Windows disks (npm, pnpm and native shims, PATH and
PATHEXT order, quoted and relative entries, refused launchers), the Windows spawn options and
environment, taskkill handling, the sandbox check's verdicts and cleanup, the registry states, the
Codex arguments, the Windows privacy rule, and the panel. They run on the Linux and Windows CI legs.
The MXC behavior itself (that the profile above denies the canary under `codex sandbox`, and that a
Codex run can write the render inbox in `%TEMP%`) follows Codex's documentation and has not been
exercised against a real Codex install by this change; the sandbox check exists so that a device
where it does not hold fails closed.
