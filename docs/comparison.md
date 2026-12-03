# How Screenshot Studio compares

Store screenshots can be made in several ways. This page describes where Screenshot Studio fits next
to the common alternatives so you can pick the right tool, or combine them. It sticks to how each
approach works rather than feature counts or prices, which change; check each product's own
documentation for its current details.

## At a glance

| | Screenshot Studio | fastlane frameit | Figma templates | Hosted generators | Agent or MCP generators |
|---|---|---|---|---|---|
| How you design | Visual editor, CLI, or a coding agent | Config file around captured images | Visual design tool | Visual web app | Prompts to a model |
| Where the project lives | One JSON file in your folder or repository | Config and images in your repository | The design tool's cloud | The vendor's account | Depends on the generator |
| Needs an account | No | No | Yes | Usually | Usually a model provider |
| Runs offline | Yes, after the one-time Chromium download | Yes | No | No | Depends on the generator |
| Open source | Yes (Apache-2.0) | Yes (MIT) | No | Usually not | Varies |

"Usually", "Depends on the generator", and "Varies" mean the answer differs between products in
that group.

## fastlane snapshot, screengrab, and frameit

[fastlane](https://docs.fastlane.tools/) automates app-store work. `snapshot` (iOS) and `screengrab`
(Android) capture screenshots by running your UI tests, `frameit` places captured images in device
frames with a title and background, and `deliver` and `supply` upload them.

- **Use fastlane for capture.** Screenshot Studio does not run your app or capture screens. It
  imports PNG captures (`screenshots import`, with `--refresh` to swap in new captures), so the two
  work together.
- **Use Screenshot Studio for the marketing layout.** frameit composes one framed image per capture
  from a config file. Screenshot Studio is a full layout editor: multiple elements per screen,
  panoramas that cross screen edges, per-locale screens, right-to-left languages, and exact store
  sizes from one project, editable visually or from the CLI.
- **Hand off to fastlane for upload.** `screenshots export --profile fastlane` writes the folder
  layout that `deliver` and `supply` upload from. Screenshot Studio can also upload directly
  (`screenshots upload`).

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
  Screenshot Studio bundles brand-neutral vector device frames, not official vendor device artwork.
- Screenshot Studio needs Node.js and a one-time Chromium download; a hosted service needs only a
  browser.

## Agent and MCP-based generators

Some tools let a language model produce screenshots directly, for example through an MCP server or
generated HTML that is then captured.

- Screenshot Studio is agent-optional: everything works without a model. When you do use an agent,
  it edits the project through the same `screenshots` CLI you use, which validates every write and
  takes the project lock, and the result opens in the visual editor for manual changes.
- Output comes from the same browser renderer as the editor preview, so a re-export of an unchanged
  project gives the same pixels with the pinned Chromium. Generators that render each request anew
  may not offer that.
- Screenshot Studio does not ship or require a model, provider SDK, or API key. You bring your own
  agent ([Work with your own agent](../README.md#work-with-your-own-agent)), or, on macOS and Linux,
  run one from the editor's Agent panel.

## When something else fits better

- You need screenshots captured from the running app: use fastlane `snapshot` or `screengrab`, or
  your platform's UI-test tooling, then import the captures.
- Your designers already work in a design tool and need live co-editing: stay there.
- You cannot install Node.js or download Chromium: a hosted generator avoids the install.
- You need official vendor device artwork: Screenshot Studio does not bundle it.
