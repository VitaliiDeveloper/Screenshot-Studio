# Microsoft Store upload

`screenshots upload --store microsoft` replaces the Windows screenshots of an existing Microsoft Store
app listing through the
[Microsoft Store submission API](https://learn.microsoft.com/en-us/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services)
(Partner Center). It follows the same contract as the Google Play and App Store Connect uploads: it
is a human-only command, it renders through the ordinary bundle export, `--dry-run` prints the plan
offline, and keys never enter the project, git, logs, or an agent's environment.

## Before the first upload

The submission API has prerequisites that only Partner Center can satisfy:

1. The app exists in Partner Center and has at least one **published** submission, including the
   age ratings questionnaire. The API never creates an app or a first submission.
2. Your Partner Center account is associated with an Azure AD (Microsoft Entra ID) directory, and an
   Azure AD application is added under **Account settings → Users** with the **Manager** role.
3. From that application's page you have the **Tenant ID**, the **Client ID**, and a **Key** (the
   client secret, shown only once when you create it).
4. Every language you upload screenshots for already has a Store listing in Partner Center. The
   upload changes images only; it never creates a listing, because a listing also needs its
   description and other text.

Put the three values in a JSON file **outside every project folder**:

```json
{ "tenantId": "00000000-0000-0000-0000-000000000000", "clientId": "00000000-0000-0000-0000-000000000000", "clientSecret": "<key from Partner Center>" }
```

`tenantId` is the tenant GUID (a verified domain such as `contoso.onmicrosoft.com` is also accepted);
`clientId` is the application GUID.

## Commands

Set the app's **Store ID** (Partner Center → Product identity, 12 characters such as `9NBLGGH4R315`).
This is an identifier, not a key, so an agent may set it:

```bash
screenshots publishing set --microsoft-store-id 9NBLGGH4R315
screenshots publishing clear microsoft
```

Review the plan. It reads the project only and needs no key:

```bash
screenshots upload --store microsoft --dry-run
```

Upload, with the credentials file given explicitly (a flag or `MICROSOFT_STORE_CREDENTIALS_PATH`):

```bash
screenshots upload --store microsoft --credentials /path/to/msstore.json
```

Or save the key once and upload without key flags. The saved file is copied into the per-user key
folder (`0600` in a `0700` folder, next to the other store keys), and an upload that uses it shows
the plan and waits for you to type `yes` in an interactive terminal:

```bash
screenshots store-key save --store microsoft --credentials /path/to/msstore.json
screenshots upload --store microsoft
screenshots store-key remove --store microsoft
```

Common options: `--project <path>`, `--layout <id>`, `--store-specs <path>`, `--json`. Both `upload`
and `store-key` refuse to run when `SCREENSHOT_STUDIO_AGENT` is set, `--dry-run` included. Never put
`MICROSOFT_STORE_CREDENTIALS_PATH` in a shell profile, where agents would inherit it.

## What gets uploaded

| Project family (`windows/…`) | Listing image type | Most per listing |
|---|---|---|
| `desktop` | `Screenshot` (desktop; also shown on Surface Hub) | 10 |
| `xbox` | `XboxScreenshot` | 8 |
| `holographic` | `HoloLensScreenshot` | 8 |

- Screens are uploaded in project order. Each touched slot (listing and image type) is replaced as a
  whole; every other slot, every other image type (logos, promotional art, trailers), and every other
  listing is left as it is.
- A slot shows each screen once. When a family exports several sizes of the same screen, the family's
  lead size from `store-specs.json` is uploaded (then the root screen) and the others are reported as
  skipped.
- Project locales are matched to the app's listing keys: `en_US` and `en-US` both match the `en-us`
  listing, and a bare `de` matches the only `de-*` listing. A bare `en`, `es`, or `fr` with several
  regional listings uses `en-us`, `es-es`, or `fr-fr` when that listing exists. An unmatched,
  ambiguous, or colliding locale stops the upload before rendering.
- A screenshot larger than the store's 50 MB limit stops the upload before Partner Center is changed.
- The dry run cannot know the listing keys or current images, so it shows normalized locales and says
  "replaces every current image". The confirmation of a saved-key upload shows the real listings and
  how many images each slot replaces.

## How the upload runs

1. Exchange the client credentials for an Azure AD token
   (`POST https://login.microsoftonline.com/<tenant>/oauth2/token`, `resource=https://manage.devcenter.microsoft.com`).
   A rejected key fails here, before anything is rendered. The token is exchanged again five minutes
   before its 60-minute lifetime ends.
2. Read the app (`GET /v1.0/my/applications/<storeId>`). An app with an in-progress submission is
   refused: the upload never deletes or edits a submission it did not create. Commit or delete that
   submission in Partner Center and run the upload again.
3. Read the last published submission and plan against its listings.
4. Render through the ordinary bundle export into a temporary folder and build one ZIP archive with
   the PNGs at the archive root (`en-us-Screenshot-01.png`, …).
5. Ask for `yes` when a saved key is used.
6. Create a submission (`POST …/submissions`), a copy of the last published one. In its listings,
   the touched slots' current images get `fileStatus: "PendingDelete"` and the new screenshots are
   appended as `PendingUpload`; the whole submission resource is sent back with `PUT`, so pricing,
   packages, listing text, and every untouched image stay exactly as Partner Center returned them.
7. Upload the ZIP archive to the submission's SAS URI as a block blob (`Put Block` per 4 MiB, then
   `Put Block List`). Block uploads work on every Azure Storage service version, including the old
   `sv=2014-02-14` the API documentation shows, where one `Put Blob` is capped at 64 MiB. The Azure AD
   token is never sent to the blob host, and the SAS URI must be HTTPS.
8. Commit (`POST …/commit`) and poll the status every 5 seconds for up to 10 minutes, until it leaves
   `CommitStarted`. `PreProcessing` or any later state means Partner Center accepted the submission.

After the commit the submission goes through certification and is published according to the
publish mode it copied from the last published submission (`Immediate`, `Manual`, or
`SpecificDate`); the report and the confirmation name that mode. Screenshot-only submissions still
pass certification before they are live.

## Failures

- Any failure before the commit (update, archive upload) deletes the created submission, so the live
  listing never changes part-way. If the delete fails too, the message names the submission to delete
  in Partner Center.
- A commit rejected with a response, or a status that turns to `CommitFailed`, deletes the submission
  and reports Partner Center's status codes (for example `MissingFiles` or `InvalidParameterValue`).
- A commit without a response, a status read that fails after the commit, or a commit still in
  `CommitStarted` after 10 minutes is reported as an unknown outcome: the submission is left alone,
  and you check Partner Center before uploading again.
- A committed submission that later reports a failed or canceled state is reported, not deleted.
- Every request times out after 60 seconds (a 4 MiB block after 5 minutes); nothing is retried.
- Error messages carry the HTTP status and the service's own message or code. They never include the
  client secret, the access token, the SAS signature, request bodies, or the API host.

Do not edit a submission in Partner Center while the upload runs: Microsoft documents that a
submission created through the API and then changed in Partner Center can no longer be changed or
committed through the API.

## Known limits

These are deliberate scope limits or behaviors the official documentation does not let us confirm:

- **Packaged (MSIX) apps only.** MSI/EXE apps use a different API
  (`api.store.microsoft.com/submission/v1/…`) with its own listing-asset flow; it is not implemented.
- **Apps Partner Center keeps away from the API.** Apps with mandatory updates or Store-managed
  consumable add-ons get a `409` from every call; apps on Pricing Version 2 read an unknown price
  tier, which the upload sends back unchanged as Microsoft documents. Use Partner Center for those.
- **No captions.** New screenshots have no `description`, so they show no caption; existing captions
  of replaced screenshots are not carried over to the new images.
- **Windows 8.x platform overrides** (`platformOverrides` images) are left untouched.
- **Archive paths.** The documentation says image `fileName` values are the name and relative path of
  the file in the ZIP archive without specifying the separator, so the upload keeps every file at the
  archive root to avoid the question.
- **The editor.** **Stores** sets the Store ID and saves the tenant id, client id, and client secret
  as the same `microsoft-store.json`, checked with this command's parser; key values are never shown
  again. **Upload to store** in the Export dialog offers the Microsoft Store with the same offline plan
  as `--dry-run`, and the confirmed upload runs this command with the stored file as `--credentials`
  and the same submission rules. Confirming the reviewed plan in the editor takes the place of typing
  `yes`; each confirmation allows one attempt, and the upload is refused while an editor-started agent
  runs ([editor.md](editor.md)).
- **Not verified against a live Partner Center account.** All behavior is covered by tests against a
  mocked API that follows the documented requests and responses.

## Sources

- [Create and manage submissions](https://learn.microsoft.com/en-us/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services)
  (prerequisites, Azure AD token, unsupported apps)
- [Manage app submissions](https://learn.microsoft.com/en-us/windows/uwp/monetize/manage-app-submissions)
  (workflow, submission and image resources, status codes)
- [Get an app](https://learn.microsoft.com/en-us/windows/uwp/monetize/get-an-app),
  [Create](https://learn.microsoft.com/en-us/windows/uwp/monetize/create-an-app-submission),
  [Update](https://learn.microsoft.com/en-us/windows/uwp/monetize/update-an-app-submission),
  [Commit](https://learn.microsoft.com/en-us/windows/uwp/monetize/commit-an-app-submission), and
  [Delete](https://learn.microsoft.com/en-us/windows/uwp/monetize/delete-an-app-submission) an app submission
- [App screenshots and images (MSIX)](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)
  (device families, counts, 50 MB limit)
- Azure Storage [Put Blob](https://learn.microsoft.com/en-us/rest/api/storageservices/put-blob)
  (size limits per service version), Put Block, and Put Block List
