# Screenshot Studio editor

The local editor for [Screenshot Studio](https://github.com/VitaliiDeveloper/Screenshot-Studio).
It has no command of its own: `screenshots` (or `ss-studio`) from `@screenshot-studio/cli` starts it.
Install both at the same version, with Node.js 22.13+:

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
ss-studio
```

`screenshots export`, `check`, and the other project commands render through the CLI alone, so
machines that only export (CI, agents) can skip this package. Without it, `screenshots`,
`screenshots launch`, and `screenshots dev` print the install command instead of starting the editor,
and they refuse an editor whose version differs from the CLI's.

The package holds the editor's prebuilt standalone web host (`runtime/web.zip`), which the CLI unpacks
into a temporary folder for each run. See the
[project README](https://github.com/VitaliiDeveloper/Screenshot-Studio#readme) for usage.
