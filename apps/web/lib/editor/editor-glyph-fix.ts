// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { FontIdentity } from "@screenshot-studio/core/model";
import { editorStore } from "./editor-store";
import { mutateAndSave } from "./mutate-and-save";

/**
 * Set one text layer in the font a missing-glyphs Fix chose, as one undo step on that screen only.
 * Any open edit group is closed first so earlier typing stays a separate step.
 */
export function applyMissingGlyphsFix(screenId: string, elementId: string, font: FontIdentity): void {
  const store = editorStore.getState();
  mutateAndSave(() => {
    store.endHistoryGroup();
    store.patchElement({
      id: elementId,
      screenId,
      type: "text",
      patch: { fontFamily: font.family, weight: font.weight },
    });
    store.endHistoryGroup();
  });
}
