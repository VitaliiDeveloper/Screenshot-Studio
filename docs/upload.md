# Upload to a store

`screenshots upload` replaces the current screenshots of every store slot it touches. Uploading is a
human-only action: the command refuses to run in an agent the editor started, even with `--dry-run`,
and the generated project guidance tells other agents not to run it.

| Store | App identifier (`publishing set`) | Key |
|---|---|---|
| App Store Connect | `--apple-app-id <id>` | `--key-id`, `--issuer-id`, and `--key-path` (`.p8` file) |
| Google Play | `--google-package <name>` | `--service-account <path>` (JSON key) |
| Microsoft Store | `--microsoft-store-id <id>` | `--credentials <path>` (JSON with tenant, client id, and secret) |

## From the CLI

Set the app identifier once, look at the plan, then upload:

```bash
screenshots publishing set --apple-app-id 1234567890 --project ./my-app-screenshots
screenshots upload --store apple --project ./my-app-screenshots --dry-run
screenshots upload --store apple --project ./my-app-screenshots \
  --key-id KEY_ID --issuer-id ISSUER_ID --key-path ./AuthKey.p8
```

The dry run is offline and needs no key. Keep key files outside the project. In CI, pass the key
through the store's environment variables instead of flags, and do not export those variables in a
shell profile, where agents started from that shell would inherit them. To stop passing the key, save
it once with `screenshots store-key save`; an upload with a saved key shows the plan and uploads only
after you type `yes` in an interactive terminal.

## From the editor

The editor supports Google Play, App Store Connect and Microsoft Store uploads. Open **Stores**
in the tool rail, set up the app and key, and export a **PNG bundle**. Choose **Upload to store**
and review the selected store's plan before confirming. The plan covers the active layout, even
if you selected only some sizes or languages for export.

## Per-store details

Each store's plan, limits, and failure behavior differ (an App Store Connect upload is not atomic; a
Google Play or Microsoft Store upload commits once). The
[CLI reference](../packages/cli/README.md#upload-to-google-play) covers all three, and
[Microsoft Store upload](microsoft-store-upload.md) covers the Partner Center setup. How saved keys
are stored on each system is in [SECURITY.md](../SECURITY.md#store-key-storage).
