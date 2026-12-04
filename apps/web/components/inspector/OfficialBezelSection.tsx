// SPDX-License-Identifier: Apache-2.0
"use client";

import { useId, useState } from "react";
import { Smartphone } from "lucide-react";
import { loadProjectImage } from "@screenshot-studio/core/assets";
import { BezelScreenDetectionError } from "@screenshot-studio/core/model";
import { cx, editorUi } from "@web/components/editor-ui";
import { resolveActiveProjectAssetUrl } from "@web/lib/clients/save-project";
import { editorStore } from "@web/lib/editor/editor-store";
import { mutateAndSave } from "@web/lib/editor/mutate-and-save";
import {
  detectOfficialBezelScreen,
  readBezelRaster,
  type OfficialBezelCandidate,
} from "@web/lib/editor/editor-official-bezel";
import { NumberField } from "./inspector-fields";
import { InspectorSection as Section } from "./InspectorSection";

const HELP = "text-[11px] leading-4 text-[color:var(--editor-color-text-secondary)]";

/**
 * Multi-selection action for one image and one screenshot: treats the image as an official device
 * bezel with a transparent screen, and composes the same group as `screenshots element bezel`.
 */
export function OfficialBezelSection({ candidate }: { candidate: OfficialBezelCandidate }) {
  const errorId = useId();
  const [status, setStatus] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [screenRadius, setScreenRadius] = useState(0);

  const compose = async () => {
    setStatus({ busy: true, error: null });
    const assetUrl = candidate.bezel.assetUrl;
    try {
      const image = await loadProjectImage(assetUrl, resolveActiveProjectAssetUrl);
      if (!image) throw new BezelScreenDetectionError(`The bezel image ${assetUrl} could not be loaded`);
      const raster = readBezelRaster(image);
      const screenArea = detectOfficialBezelScreen(raster);
      mutateAndSave(() => editorStore.getState().composeSelectedBezel({
        bezelAssetUrl: assetUrl,
        bezelSize: { width: raster.width, height: raster.height },
        screenArea,
        screenRadius,
      }));
      setStatus({ busy: false, error: null });
    } catch (error) {
      setStatus({ busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <Section title="Device bezel">
      <p className={HELP}>
        Use the selected image as a device bezel: its transparent screen is detected and the screenshot is
        fitted into it, under the bezel, as one group in the image&apos;s place.
      </p>
      <NumberField label="Screen radius" value={screenRadius} onChange={setScreenRadius} min={0} suffix="px" />
      <p className={HELP}>
        Rounds the screenshot&apos;s corners, in bezel image pixels, like --screen-radius of screenshots element
        bezel. Keep 0 when the frame around the screen is opaque.
      </p>
      <button
        type="button"
        className={cx(editorUi.buttonSecondary, "!justify-start")}
        disabled={status.busy}
        aria-describedby={status.error ? errorId : undefined}
        onClick={() => { void compose(); }}
      >
        <Smartphone size={14} /> {status.busy ? "Detecting screen…" : "Compose bezel"}
      </button>
      {status.error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[11px] leading-4 text-[color:var(--editor-color-danger-text)]"
        >
          {status.error}
        </p>
      ) : null}
    </Section>
  );
}
