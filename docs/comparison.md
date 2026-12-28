# How Screenshot Studio compares

Screenshot Studio turns product captures into marketing screenshots for app stores and the web.
An agent can draft a set, a designer can refine it on the canvas, and a release script can
export the next version. All three work on the same local project.

The comparison below focuses on store listings, where upload and localization matter.

## At a glance

| | Screenshot Studio | fastlane frameit | Figma templates | Hosted generators | Agent or MCP generators |
|---|---|---|---|---|---|
| How you design | Visual editor, CLI, or a coding agent | Config file around captured images | Visual design tool | Visual web app | Prompts to a model |
| Where the project lives | One JSON file in your folder or repository | Config and images in your repository | The design tool's cloud | The vendor's account | Depends on the generator |
| Needs an account | No | No | Yes | Usually | Usually a model provider |
| Runs offline | Yes, after the one-time Chromium download or with an installed Chrome or Edge | Yes | No | No | Depends on the generator |
| Open source | No. [Source available](../README.md#license), free for individuals and companies of up to 3 people on their own projects, paid for larger companies and client work | Yes (MIT) | No | Usually not | Varies |
| Screen capture | One screen at a time from a booted iOS Simulator or Android device | `snapshot` and `screengrab` run your UI tests | No | Usually not; you upload images | Depends on the generator |
| Localized copy | Per-locale job files with fit checks, no service needed | Per-language `.strings` title files | By hand or with plugins | Varies | Depends on the model |
| Direct store upload | App Store Connect, Google Play, and Microsoft Store | App Store Connect and Google Play (`deliver`, `supply`) | Not built in | Varies | Depends on the generator |

"Usually", "Depends on the generator", and "Varies" mean the answer differs between products in
that group.

## fastlane snapshot, screengrab, and frameit

[fastlane](https://docs.fastlane.tools/) automates app-store work. `snapshot` (iOS) and `screengrab`
(Android) capture screenshots by running your UI tests, `frameit` places captured images in device
frames with a title and background, and `deliver` and `supply` upload them.

- **Use fastlane for scripted capture.** Screenshot Studio does not run your app or its UI tests.
  `screenshots capture` takes the screen a booted iOS Simulator or Android device shows right now,
  one screen per command, and `screenshots import` brings in a folder of PNG captures (both with
  `--refresh` to swap in new pixels), so fastlane's test-driven capture and Screenshot Studio work
  together.
- **Use Screenshot Studio for the marketing layout.** frameit composes one framed image per capture
  from a config file. Screenshot Studio is a full layout editor: multiple elements per screen,
  panoramas that cross screen edges, per-locale screens, right-to-left languages, and exact store
  sizes from one project, editable visually or from the CLI.
- **Hand off to fastlane for upload.** `screenshots export --profile fastlane` writes the folder
  layout that `deliver` and `supply` upload from. Screenshot Studio can also upload directly
  (`screenshots upload`) to App Store Connect, Google Play, and the Microsoft Store.

## Figma and other design-tool templates

Design tools are strong for free-form visual work and real-time collaboration between designers.

- A design file lives in the tool's service, so a change is reviewed there rather than as a diff in
  your repository. Screenshot Studio keeps the campaign in one strict, validated JSON file next to
  your code.
- Exporting every size and locale from a design file is done by hand or with plugins. Screenshot
  Studio exports the whole set at exact store sizes with one command, the same way locally and in CI,
  and `screenshots check` blocks a release on missing screens or fonts, and flags overflowing text (a
  failure with `--strict`).
- Screenshot Studio has no real-time multi-user editing. Teams collaborate through git, as with code.

## Hosted screenshot generators

Hosted web apps such as AppScreens and AppLaunchpad offer templates, device frames, and an editor in
the browser, with no install.

- Projects are stored in the vendor's account and automation is limited to what the vendor exposes.
  Screenshot Studio runs on your machine or CI runner, keeps files in your folder, and needs no
  account.
- A hosted service may offer templates, frames, or integrations that Screenshot Studio does not.
  Screenshot Studio bundles brand-neutral vector device frames, not official vendor device artwork;
  you can place a screenshot in artwork you supply yourself (`screenshots element bezel`).
- Screenshot Studio needs Node.js, and exporting needs a one-time Chromium download or an installed
  Chrome or Edge; a hosted service needs only a browser.

## Agent and MCP-based generators

Some tools let a language model produce screenshots directly, for example through an MCP server or
generated HTML that is then captured.

- Screenshot Studio is agent-optional: everything works without a model. When you do use an agent,
  it edits the project through the same `screenshots` CLI you use, or through `screenshots mcp`, an
  MCP server whose tools call the same CLI functions. Either way every write is validated and takes
  the project lock, and the result opens in the visual editor for manual changes. Neither path can
  upload to a store.
- Output comes from the same browser renderer as the editor preview, so a re-export of an unchanged
  project gives the same pixels with the pinned Chromium. Generators that render each request anew
  may not offer that.
- Translation does not need a model either: `screenshots translate export` writes a job file that a
  person, an agency, or an agent fills in, and `translate import` reports text that does not fit its
  box ([Localization](localization.md)).
- Screenshot Studio does not ship or require a model, provider SDK, or API key. You bring your own
  agent ([Work with your own agent](agents.md#work-with-your-own-agent)), or run Claude Code or
  Codex from the editor's Agent panel (Codex only on Windows,
  [details](agents-windows.md)).

## When something else fits better

- You need many screens captured automatically from UI tests: use fastlane `snapshot` or
  `screengrab`, or your platform's UI-test tooling, then import the captures.
- Your designers already work in a design tool and need live co-editing: stay there.
- You cannot install Node.js: a hosted generator avoids the install.
- You need official vendor device artwork bundled with the tool: Screenshot Studio does not ship it,
  so you download it yourself under its maker's terms ([Device frames](device-frames.md)).
