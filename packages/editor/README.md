# Screenshot Studio editor

Turn product screenshots into marketing visuals for app stores and the web in the local
[Screenshot Studio](https://github.com/VitaliiDeveloper/Screenshot-Studio) editor.
Ask an agent to draft a set or start on the canvas. You can adjust each headline, image
and device frame before exporting the PNGs.

The Screenshot Studio Community License 1.0 in `LICENSE` allows individuals and companies of up
to 3 people to use the editor for their own projects for free, including paid apps. Larger
companies and client work require a paid business license. For a quote or separate rights to embed
or redistribute the software, email [lavreniuk.vitalii@gmail.com](mailto:lavreniuk.vitalii@gmail.com).

It has no command of its own: `screenshots` (or `ss-studio`) from `@screenshot-studio/cli` starts it.
Install both at the same version, with Node.js 22.13+:

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
ss-studio
```

The Agent panel uses your signed-in Codex or Claude Code CLI and loads Screenshot Studio's
design, critique, and translation guides from the matching CLI package. You can use the panel
without installing a global skill or registering an MCP server. For an agent outside the editor,
see [agent setup](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/agents.md)
or [MCP clients](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/mcp.md).

`screenshots export`, `check`, and the other project commands render through the CLI alone, so
machines that only export (CI, agents) can skip this package. Without it, `screenshots` without a
command and `screenshots dev` print the install command instead of starting the editor,
and they refuse an editor whose version differs from the CLI's.

The package holds the editor's prebuilt standalone web host (`runtime/web.zip`), which the CLI unpacks
into a temporary folder for each run. See the
[project README](https://github.com/VitaliiDeveloper/Screenshot-Studio#readme) for usage.
