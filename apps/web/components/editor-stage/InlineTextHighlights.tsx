// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import type { CSSProperties, Ref } from "react";
import type { LayoutDirection, TextFragment } from "@screenshot-studio/core/model";
import { highlightSegments } from "./inline-text-editing-model";

/**
 * The inline editor's text with its highlights painted, laid over the textarea, whose own text is
 * transparent. It wraps like the textarea (same box, font, border and pre-wrap), so each word sits
 * on its glyphs and the textarea's caret and selection show through. Editor-only: it never reaches
 * the renderer, and the canvas draws the committed highlights through the shared node config.
 */
export function InlineTextHighlights({
  content,
  fragments,
  direction,
  style,
  mirrorRef,
}: {
  content: string;
  fragments: readonly TextFragment[];
  direction: LayoutDirection;
  style: CSSProperties;
  mirrorRef: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={mirrorRef}
      aria-hidden="true"
      dir={direction}
      data-testid="inline-text-highlights"
      className="pointer-events-none absolute z-[11] overflow-hidden whitespace-pre-wrap border border-transparent p-0 [overflow-wrap:break-word]"
      style={style}
    >
      {highlightSegments(content, fragments).map((segment, index) => (
        <span key={index} style={segment.color ? { color: segment.color } : undefined}>{segment.text}</span>
      ))}
      {/* A trailing line break needs a character after it to take its line, as in the textarea. */}
      {"\u{200B}"}
    </div>
  );
}
