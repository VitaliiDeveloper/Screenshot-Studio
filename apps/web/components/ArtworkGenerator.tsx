// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, ImagePlus, LoaderCircle, Sparkles } from "lucide-react";
import {
  ARTWORK_MODEL,
  ARTWORK_OUTPUT_COST,
  ARTWORK_SIZE,
  MAX_ARTWORK_PROMPT,
  MAX_REFERENCE_BYTES,
  type ArtworkQuality,
} from "@web/lib/artwork";
import { projectJsonRequest } from "@web/lib/clients/project-api-client";
import { projectRequestHeaders, resolveActiveProjectAssetUrl } from "@web/lib/clients/save-project";
import { responseError } from "@web/lib/json-response";
import type { ProjectImageAsset } from "@web/lib/project-assets";
import { cx, DialogShell, editorUi, MenuSelect, SegmentedControl, StatusMessage } from "./editor-ui";

const note = "text-xs leading-5 text-[color:var(--editor-color-text-secondary)]";
const label = "text-xs font-semibold text-[color:var(--editor-color-text-strong)]";

function LocalPreview({ image, alt }: { image: Blob; alt: string }) {
  const element = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const source = URL.createObjectURL(image);
    if (element.current) element.current.src = source;
    return () => URL.revokeObjectURL(source);
  }, [image]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={element} alt={alt} className="size-full object-contain" />;
}

export function ArtworkGenerator({ initialPrompt, assets, saving, importError, onSave, onBack, onClose }: {
  initialPrompt: string;
  assets: ProjectImageAsset[];
  saving: boolean;
  importError: string | null;
  onSave: (file: File) => Promise<ProjectImageAsset | undefined>;
  onBack: () => void;
  onClose: () => void;
}) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [quality, setQuality] = useState<ArtworkQuality>("medium");
  const [reference, setReference] = useState<{ path: string; image: Blob } | null>(null);
  const [loadingReference, setLoadingReference] = useState(false);
  const [preview, setPreview] = useState<Blob | null>(null);
  const [filename, setFilename] = useState("illustration");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [approved, setApproved] = useState(false);
  const [pending, setPending] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const locked = pending || saving || !!preview;
  const validPrompt = prompt.trim().length > 0 && prompt.length <= MAX_ARTWORK_PROMPT;

  useEffect(() => {
    const lookup = new AbortController();
    void projectJsonRequest<{ available: boolean }>("/api/artwork", {
      errorFallback: "Could not check the artwork provider", signal: lookup.signal,
    }).then(({ body }) => setAvailable(body.available === true)).catch(() => {
      if (!lookup.signal.aborted) setError("Could not check the artwork provider. Reopen this dialog to try again.");
    });
    return () => {
      lookup.abort();
      controller.current?.abort();
    };
  }, []);

  const chooseReference = async (path: string) => {
    setApproved(false);
    setReference(null);
    setError(null);
    if (!path) return;
    setLoadingReference(true);
    try {
      const result = await fetch(resolveActiveProjectAssetUrl(path));
      if (!result.ok) throw new Error("Could not read the selected project image.");
      const image = await result.blob();
      if (image.size > MAX_REFERENCE_BYTES) throw new Error("Choose a reference up to 10 MB.");
      setReference({ path, image });
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setLoadingReference(false);
    }
  };

  const generate = async () => {
    if (!approved || !available || !validPrompt || loadingReference || locked || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setApproved(false);
    setError(null);
    try {
      const body = new FormData();
      body.set("approval", "generate-one");
      body.set("prompt", prompt.trim());
      body.set("quality", quality);
      if (reference) body.set("reference", reference.image, "reference");
      const response = await fetch("/api/artwork", {
        method: "POST", headers: projectRequestHeaders({ conditional: true }), body, signal: request.signal,
      });
      if (!response.ok) throw await responseError(response, "Artwork generation failed. Check usage before trying again.");
      const image = await response.blob();
      if (image.type !== "image/png" || !image.size) throw new Error("No usable preview returned. Check API usage.");
      setPreview(image);
    } catch (problem) {
      setError(request.signal.aborted ? "Stopped waiting. OpenAI may still bill this request." : (problem as Error).message);
    } finally {
      controller.current = null;
      setPending(false);
    }
  };

  const save = async (reuse: boolean) => {
    if (!preview || !filename.trim() || saving) return;
    const asset = await onSave(new File([preview], filename.trim() + ".png", { type: "image/png" }));
    if (!asset) return;
    if (!reuse) return onBack();
    setReference({ path: asset.path, image: preview });
    setPreview(null);
    setFilename("illustration");
    setPrompt("");
    setCopied(false);
  };

  return (
    <DialogShell
      title="Generate artwork"
      description="Create one transparent illustration at a time. Save it as a project image or reuse it in the next scene."
      widthClass="max-w-4xl"
      closeDisabled={locked}
      onClose={onClose}
    >
      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between">
            <label htmlFor="artwork-prompt" className={label}>Illustration prompt</label>
            <button type="button" className={editorUi.buttonGhost} disabled={!prompt.trim()} onClick={async () => {
              try {
                await navigator.clipboard.writeText(prompt);
                setCopied(true);
              } catch {
                setError("Select the prompt and copy it manually.");
              }
            }}>
              <Copy size={14} aria-hidden="true" /> {copied ? "Copied" : "Copy prompt"}
            </button>
          </div>
          <textarea
            id="artwork-prompt"
            className={cx(editorUi.textarea, "min-h-28 text-sm")}
            value={prompt}
            disabled={locked}
            maxLength={MAX_ARTWORK_PROMPT}
            placeholder="Describe the subject, pose, palette and texture. Leave out text, app UI and devices."
            onChange={(event) => { setPrompt(event.target.value); setCopied(false); setApproved(false); }}
          />
          {prompt.length > MAX_ARTWORK_PROMPT ? (
            <StatusMessage tone="warning">Shorten the prompt to {MAX_ARTWORK_PROMPT} characters before generating.</StatusMessage>
          ) : null}
          <span className={label}>Reference image · optional</span>
          <div className="flex items-center gap-2">
            {reference ? <span className="size-12 shrink-0 rounded-lg border border-[var(--editor-color-border)]"><LocalPreview image={reference.image} alt="Selected reference" /></span> : null}
            <MenuSelect
              ariaLabel="Reference image"
              className="min-w-0 flex-1"
              disabled={locked || loadingReference}
              value={reference?.path ?? ""}
              options={[{ value: "", label: "No reference" }, ...assets.map(({ path, name }) => ({ value: path, label: path, triggerLabel: name }))]}
              onChange={(path) => void chooseReference(path)}
            />
          </div>
          <p className={note}>{loadingReference ? "Loading reference…" : "Pick a character or scene to guide the next image. Import local files in Project images."}</p>
          <span className={label}>Quality · {ARTWORK_SIZE} × {ARTWORK_SIZE} PNG</span>
          <SegmentedControl<ArtworkQuality>
            label="Artwork quality"
            value={quality}
            fill
            options={([
              { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" },
            ] as const).map((option) => ({ ...option, disabled: locked }))}
            onChange={(value) => { setQuality(value); setApproved(false); }}
          />
          <p className={note}>
            OpenAI · {ARTWORK_MODEL}<br />
            Estimated output <strong>${ARTWORK_OUTPUT_COST[quality].toFixed(5)}</strong> plus prompt and reference tokens.{" "}
            <a className="underline" href="https://developers.openai.com/api/docs/guides/image-generation#calculating-costs" target="_blank" rel="noreferrer">Pricing</a>
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="grid min-h-44 flex-1 place-items-center overflow-hidden rounded-xl border border-[var(--editor-color-border)] bg-[var(--editor-color-surface-muted)]">
            {preview ? (
              <div className="h-64 w-full bg-[conic-gradient(var(--editor-color-surface)_25%,transparent_0_50%,var(--editor-color-surface)_0_75%,transparent_0)] bg-[length:16px_16px]">
                <LocalPreview image={preview} alt="Generated artwork preview" />
              </div>
            ) : (
              <div className={cx(note, "flex max-w-64 flex-col items-center gap-2 p-5 text-center")} role="status">
                {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Sparkles aria-hidden="true" size={26} />}
                {pending ? "Generating one illustration…" : "Review the image here before saving it to your project."}
              </div>
            )}
          </div>
          {preview ? (
            <>
              <label className={label}>Image name
                <input className={cx(editorUi.field, "mt-1")} value={filename} disabled={saving} maxLength={80}
                  onChange={(event) => setFilename(event.target.value)} />
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={editorUi.buttonGhost} disabled={saving} onClick={() => setPreview(null)}>Discard</button>
                <button type="button" className={editorUi.buttonSecondary} disabled={saving || !filename.trim()} onClick={() => void save(true)}>Save & reuse</button>
                <button type="button" className={editorUi.buttonPrimary} disabled={saving || !filename.trim()} onClick={() => void save(false)}>
                  <ImagePlus size={14} aria-hidden="true" /> {saving ? "Saving…" : "Save artwork"}
                </button>
              </div>
            </>
          ) : available === false ? (
            <p className={note}>To enable generation, launch the editor with <code className="break-all">SCREENSHOT_STUDIO_OPENAI_API_KEY</code> set on the server. You can also copy the prompt and import your artwork.</p>
          ) : pending ? (
            <button type="button" className={editorUi.buttonSecondary} onClick={() => controller.current?.abort()}>Stop waiting</button>
          ) : available ? (
            <>
              <label className={cx(note, "flex items-start gap-2")}>
                <input type="checkbox" className="mt-1" checked={approved} disabled={loadingReference} onChange={(event) => setApproved(event.target.checked)} />
                Send {reference ? "this prompt and the selected image" : "only this prompt"} to OpenAI for one paid request. API usage is billed separately from my subscription.
              </label>
              <button type="button" className={editorUi.buttonPrimary} disabled={!approved || !validPrompt || loadingReference} onClick={() => void generate()}>Generate 1 image</button>
            </>
          ) : null}
        </div>
      </div>
      {error || importError ? <StatusMessage className="mt-3" tone="error">{error ?? importError}</StatusMessage> : null}
      <button type="button" className={cx(editorUi.buttonGhost, "mt-3")} disabled={locked} onClick={onBack}>Back to project images</button>
    </DialogShell>
  );
}
