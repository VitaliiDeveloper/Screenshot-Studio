// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useState } from "react";
import { CheckCircle2, ImagePlus } from "lucide-react";
import { cx, DialogShell, editorUi } from "@web/components/editor-ui";
import { agentButton, hint } from "./agent-panel-styles";
import type { ArtChoice, CreativeConcept } from "./creative-concepts";

export function ConceptPicker({ concepts, disabled, onChoose, canIllustrate }: {
  canIllustrate: boolean;
  concepts: CreativeConcept[];
  disabled: boolean;
  onChoose: (concept: CreativeConcept, choice: ArtChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const concept = concepts[selected]!;
  const offerCodex = canIllustrate && Boolean(concept.artwork);
  const choose = (choice: ArtChoice) => {
    setOpen(false);
    onChoose(concept, choice);
  };

  return (
    <div className="flex flex-col gap-2">
      <p className={hint} role="status">{concepts.length} concepts ready. Comparing did not edit the project.</p>
      {concepts.map((item, index) => (
        <button
          key={index}
          type="button"
          className={cx(editorUi.buttonSecondary, "!h-auto !justify-start !whitespace-normal py-2 text-left")}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => { setSelected(index); setOpen(true); }}
        >
          <Palette colors={item.palette} />
          <span className="min-w-0 break-words">{item.title}</span>
        </button>
      ))}
      <p className={hint}>Select a concept to compare directions and prepare your next message.</p>
      {open ? (
        <DialogShell
          title="Choose a creative direction"
          description="Compare the first impression, headline and proof. You can edit the brief before sending it."
          initialFocus="heading"
          widthClass="max-w-4xl"
          onClose={() => setOpen(false)}
        >
          <fieldset className={cx("grid items-stretch gap-3", concepts.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3")}>
            <legend className="sr-only">Creative directions</legend>
            {concepts.map((option, index) => (
              <label
                key={index}
                className={cx("relative flex min-w-0 cursor-pointer flex-col gap-3 rounded-xl border p-4 text-left focus-within:ring-2 focus-within:ring-[var(--editor-color-agent)]",
                  index === selected ? "border-[var(--editor-color-agent)] bg-[var(--editor-color-agent-surface)]" : "border-[var(--editor-color-border)]")}
              >
                <input type="radio" name="concept" checked={selected === index} aria-label={option.title} onChange={() => setSelected(index)} className="sr-only" />
                <span className="flex items-center justify-between">
                  <Palette colors={option.palette} large />
                  {selected === index ? <CheckCircle2 size={18} aria-hidden="true" className="text-[var(--editor-color-agent)]" /> : null}
                </span>
                <span className="break-words text-base font-semibold leading-5 text-[color:var(--editor-color-text-strong)]">{option.title}</span>
                <span className="break-words text-[13px] leading-5 text-[color:var(--editor-color-text-secondary)]">{option.idea}</span>
              </label>
            ))}
          </fieldset>
          {concept.artwork ? (
            <details className="mt-4 text-xs leading-5 text-[color:var(--editor-color-text-secondary)]">
              <summary className="cursor-pointer font-semibold">Suggested illustration prompt</summary>
              <p className="mt-1 select-text break-words">{concept.artwork}</p>
            </details>
          ) : null}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={editorUi.buttonSecondary} onClick={() => choose("captures")}>Captures only</button>
            <button type="button" className={concept.artwork ? editorUi.buttonSecondary : agentButton} onClick={() => choose("project")}>Use project images</button>
            <button type="button" className={concept.artwork && !offerCodex ? agentButton : editorUi.buttonSecondary} onClick={() => choose("generate")}>
              <ImagePlus size={15} aria-hidden="true" /> Generate artwork…
            </button>
            {offerCodex ? (
              <button type="button" className={agentButton} onClick={() => choose("codex")}>Illustrate with Codex</button>
            ) : null}
          </div>
          <p className={cx(hint, "mt-2 text-right")}>{offerCodex
            ? "Illustrate with Codex uses your Codex allowance for the full edit. Generate artwork opens a separate API preview."
            : "Generation is optional. Review the prompt and cost before making a paid request."}</p>
        </DialogShell>
      ) : null}
    </div>
  );
}

function Palette({ colors, large }: { colors: string[]; large?: boolean }) {
  if (!colors.length) return null;
  return (
    <span aria-hidden="true" className="flex shrink-0 -space-x-1">
      {colors.map((color, index) => (
        <span key={index} className={cx("rounded-full border border-[var(--editor-color-border)]", large ? "size-8" : "size-3.5")} style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}
