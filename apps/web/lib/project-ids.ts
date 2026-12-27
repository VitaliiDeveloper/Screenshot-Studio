// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

// Project, library entry, and project deletion ids the editor mints and accepts. Client and server
// code both import these, so the two sides always validate the same shapes.

/** A managed project: `project_` plus 32 hex digits (catalog id namespace + 64-bit ordinal). */
export const MANAGED_PROJECT_ID_PATTERN = /^project_[0-9a-f]{32}$/;
/** A managed project's recovery file in the recovery root: `<managed project id>.json`. */
export const MANAGED_PROJECT_RECOVERY_FILE_PATTERN = /^project_[0-9a-f]{32}\.json$/;
/** A recent-projects entry for a project opened from a local folder. */
export const RECENT_PROJECT_ID_PATTERN = /^recent_[0-9a-f]{32}$/;
/** A project opened from a local folder: the SHA-256 hex of its path. */
export const LOCAL_PROJECT_ID_PATTERN = /^[0-9a-f]{64}$/;
/** Any project the active session can hold: managed or local. Not for managed-only checks. */
export const ACTIVE_PROJECT_ID_PATTERN = /^(?:project_[0-9a-f]{32}|[0-9a-f]{64})$/;
/** A project library entry: a managed project or a recent-projects entry. */
export const LIBRARY_ENTRY_ID_PATTERN = /^(?:project|recent)_[0-9a-f]{32}$/;
/** A managed project deletion operation. */
export const PROJECT_DELETION_OPERATION_ID_PATTERN = /^operation_[0-9a-f]{32}$/;
