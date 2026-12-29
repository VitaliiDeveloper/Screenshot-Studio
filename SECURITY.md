# Security policy

## Supported code

Security fixes are prepared on `main` and ship in a new patch release of the latest published minor
version of `@screenshot-studio/cli` and `@screenshot-studio/editor`, which release together.

| Code | Supported |
|------|-----------|
| Latest published release of `@screenshot-studio/cli` and `@screenshot-studio/editor` | Yes |
| Current `main` branch | Yes |
| Earlier releases, commits, feature branches, and unpublished artifacts | No |

## Report a vulnerability

Use GitHub's private
[security advisory form](https://github.com/VitaliiDeveloper/Screenshot-Studio/security/advisories/new).
Do not include exploit details, secrets, personal data, or a proof of concept in a public issue.
If the private form is unavailable, open a minimal public issue asking the maintainer for a private
contact route without disclosing the vulnerability.

Include the affected package version or commit, operating system and Node version, impact, reproduction steps, and any
safe mitigation you know. Reports are triaged privately; response, remediation, and coordinated
disclosure timing depend on impact and reproducibility.

## Scope

Reports about project-file path traversal, packaged-host extraction, local asset access, generated
output integrity, dependency or archive substitution, and renderer process isolation are in scope.
Ordinary product bugs without a confidentiality, integrity, or availability impact belong in the
public issue tracker.

## Store key storage

Upload keys saved with `screenshots store-key save` or the editor's **Stores** are plain, unencrypted
files in `store-credentials/` under the editor data folder: `SCREENSHOT_STUDIO_DATA_ROOT` when set,
otherwise the per-user data folder for the installed editor, or `.screenshot-studio/` under the launch
folder for an editor run from a repository checkout. The folder holds a `*` `.gitignore`, and saving
is refused when it would be inside the active project. Every save first makes the folder private to
your account and saves nothing when it cannot:

- **Linux and macOS.** The data folder and every folder above it must belong to you or root and must
  not be writable by other users, except with the sticky bit (as `/tmp`). Group write is accepted on
  your own folders only on Linux, where each user normally has a private group; on macOS, where every
  local user shares the `staff` group, it is refused. The key folder must be a real folder, not a symbolic link, owned by you; one
  that already exists with a looser mode is tightened to `0700`. Key files are written as `0600`.
- **Windows.** POSIX modes do not apply, so the key folder's ACL is replaced with a single full-control
  entry for your account's SID, with inheritance from the parent removed, using the system `whoami`
  and `icacls` without a shell. Your account then becomes the folder's owner, so an account that
  created the folder earlier cannot grant itself access again. Files inside inherit only that entry.
  A save is refused when the folder is a symbolic link or junction, or when another entry remains
  afterwards. SYSTEM and Administrators lose their entries, although an administrator can still take
  ownership. A data folder on a drive without file permissions, such as a FAT32 or exFAT USB drive or
  some network shares, cannot be restricted, so saving there is refused.
- **Every system.** Removing a key is refused when the key folder is a symbolic link or junction, so
  a planted link never makes the editor delete files elsewhere. On Linux and macOS a data folder on a
  file system that reports every file as writable by everyone (such as FAT, or `/mnt/c` under WSL) is
  refused by the check above.

On every system, any program running as your user, and any administrator or root, can read the keys.
Delete a saved key with `screenshots store-key remove` when you no longer need it, and revoke it in the
store console if it may have been exposed.

`SCREENSHOT_STUDIO_AGENT` is advisory. The editor sets it for agents it starts, and `screenshots
upload` and `screenshots store-key` refuse to run under it, but it only prevents an accidental run: a
process can unset it, and an agent started outside the editor does not carry it. It is not a security
boundary and does not stop a program running as your user from reading the key files.
