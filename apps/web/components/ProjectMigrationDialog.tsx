// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useState } from "react";
import { DialogShell } from "./editor-ui/DialogShell.js";
import { StatusMessage } from "./editor-ui/StatusMessage.js";
import { editorUi } from "./editor-ui/styles.js";
import { migrateActiveProject, type ProjectMigrationNotice } from "@web/lib/clients/project-migration-client";

/**
 * Asks before a project saved with an older schema version is rewritten. Nothing is written until the
 * person chooses Update project; leaving returns to Projects with the file untouched.
 */
export function ProjectMigrationDialog({
  notice,
  onUpdated,
  onLeave,
  migrate = migrateActiveProject,
}: {
  notice: ProjectMigrationNotice;
  /** Called after the update was written, or when the file changed first: either way, load it again. */
  onUpdated: () => void;
  onLeave: () => void;
  migrate?: typeof migrateActiveProject;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { fromVersion, toVersion, steps } = notice.plan;

  const update = async () => {
    setBusy(true);
    setError(null);
    try {
      await migrate(notice);
      onUpdated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  };

  return (
    <DialogShell
      title="Update project file"
      description={`This project was saved in schema version ${fromVersion}. This version of Screenshot Studio opens version ${toVersion}.`}
      closeLabel="Back to Projects"
      closeDisabled={busy}
      initialFocus="heading"
      widthClass="max-w-md"
      onClose={onLeave}
    >
      <div className="space-y-3 text-sm text-[color:var(--editor-color-text-default)]">
        <p>Updating rewrites app-store-screenshots.json in the new version:</p>
        <ul className="list-disc space-y-1 pl-5">
          {steps.map((step) => (
            <li key={step.from}>Version {step.from} to {step.to}: {step.description}</li>
          ))}
        </ul>
        <p className="text-[color:var(--editor-color-text-secondary)]">
          The file stays exactly as it is until you choose Update project. To keep a copy of the old
          version, commit the project first. <code>screenshots migrate --dry-run</code> lists every
          changed field.
        </p>
        {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={editorUi.buttonSecondary} disabled={busy} onClick={onLeave}>
            Back to Projects
          </button>
          <button type="button" className={editorUi.buttonPrimary} disabled={busy} onClick={() => void update()}>
            {busy ? "Updating project…" : "Update project"}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}
