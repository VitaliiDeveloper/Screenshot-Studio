// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type Konva from "konva";
import { stringToArray } from "konva/lib/shapes/Text.js";
import type { TextFragment } from "@screenshot-studio/core/model";

// Colour fragments are drawn over Konva's stock line breaking: wrapping, Fit text and overflow stay
// exactly Konva's, and only the paint of each line changes. The per-line draw below mirrors
// `Konva.Text._sceneFunc` (Konva 10.3, non-legacy text rendering); `text-fragments-parity` proves a
// fragment in the base colour paints the same pixels as no fragment.

type TextLine = Konva.Text["textArr"][number];

export interface LineSpan {
  start: number;
  end: number;
}

/**
 * Content offsets (UTF-16) of each wrapped line, or null for a line that cannot be located. Konva
 * splits paragraphs on "\n" and trims the spaces at a wrap point, so every line is a substring of
 * `content` found in order.
 */
export function lineSpans(content: string, lines: readonly TextLine[]): Array<LineSpan | null> {
  const spans: Array<LineSpan | null> = [];
  let cursor = 0;
  for (const line of lines) {
    const start = content.indexOf(line.text, cursor);
    if (start < 0) {
      spans.push(null);
      continue;
    }
    spans.push({ start, end: start + line.text.length });
    cursor = start + line.text.length;
    if (line.lastInParagraph) {
      const newline = content.indexOf("\n", cursor);
      cursor = newline < 0 ? content.length : newline + 1;
    }
  }
  return spans;
}

export interface FragmentColumn {
  line: number;
  x0: number;
  x1: number;
  color: string;
}

/**
 * Horizontal extent of each fragment piece on each line, in the node's local space. A logical prefix
 * width stands in for a visual position: exact on a single-direction line, wrong when an edge falls
 * inside a run of the other direction, which the Issues engine blocks (`fragmentPlacementReasons`).
 */
export function fragmentColumns(
  measure: (text: string) => number,
  lines: readonly TextLine[],
  spans: ReadonlyArray<LineSpan | null>,
  lineXs: readonly number[],
  fragments: readonly TextFragment[],
  direction: "ltr" | "rtl",
): FragmentColumn[] {
  const columns: FragmentColumn[] = [];
  lines.forEach((line, index) => {
    const span = spans[index];
    if (!span) return;
    const lineX = lineXs[index]!;
    const lineWidth = direction === "rtl" ? measure(line.text) : 0;
    for (const fragment of fragments) {
      const a = Math.max(fragment.start, span.start) - span.start;
      const b = Math.min(fragment.end, span.end) - span.start;
      if (a >= b) continue;
      const before = measure(line.text.slice(0, a));
      const through = measure(line.text.slice(0, b));
      const [x0, x1] = direction === "rtl"
        ? [lineX + lineWidth - through, lineX + lineWidth - before]
        : [lineX + before, lineX + through];
      columns.push({ line: index, x0, x1, color: fragment.color });
    }
  });
  return columns;
}

// Clip rectangles and the off-canvas shadow pass need a distance beyond any artboard.
const FAR = 1e6;
const NO_SHADOW = "rgba(0, 0, 0, 0)";

/**
 * Konva `sceneFunc` for a text node with colour fragments. Each line that holds part of a fragment
 * is drawn in clip passes: the base colour outside the fragment columns, each fragment colour inside
 * its column. Every pass shapes the whole line, so joining and kerning across an edge survive. A
 * shadow is drawn once per line first, with the glyphs moved off-canvas and the shadow offset
 * compensated, so a colour edge never cuts it.
 */
export function fragmentSceneFunc(fragments: readonly TextFragment[]) {
  return function sceneFunc(context: Konva.Context, shape: Konva.Shape): void {
    const node = shape as Konva.Text;
    const content = node.text();
    if (!content) return;
    const ctx = context._context as CanvasRenderingContext2D;
    const lines = node.textArr;
    const fontSize = node.fontSize();
    const lineHeightPx = node.lineHeight() * fontSize;
    const padding = node.padding();
    const align = node.align();
    const totalWidth = node.width();
    const letterSpacing = node.letterSpacing();
    const direction = node.direction() === "rtl" ? "rtl" : "ltr";
    const perGrapheme = direction !== "rtl" && letterSpacing !== 0;
    const base = String(node.fill());

    const metrics = node.measureSize("M");
    const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
    const baseline = (ascent - descent) / 2 + lineHeightPx / 2;
    let alignY = 0;
    if (node.verticalAlign() === "middle") alignY = (node.height() - lines.length * lineHeightPx - padding * 2) / 2;
    else if (node.verticalAlign() === "bottom") alignY = node.height() - lines.length * lineHeightPx - padding * 2;

    ctx.save();
    if (direction === "rtl") ctx.direction = "rtl";
    ctx.font = node._getContextFont();
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.translate(padding, alignY + padding);

    // Measures exactly what drawLine paints, so a column edge lands where the glyphs are.
    const measure = (text: string): number => {
      if (perGrapheme) {
        return stringToArray(text).reduce((width, letter) => width + node.measureSize(letter).width + letterSpacing, 0);
      }
      ctx.save();
      if (letterSpacing !== 0) ctx.letterSpacing = `${letterSpacing}px`;
      const width = ctx.measureText(text).width;
      ctx.restore();
      return width;
    };
    const lineXs = lines.map((line) => {
      if (align === "right") return totalWidth - line.width - padding * 2;
      if (align === "center") return (totalWidth - line.width - padding * 2) / 2;
      return 0;
    });
    const lineY = (index: number) => baseline + (lines.length > 1 ? index * lineHeightPx : 0);
    const columns = fragmentColumns(measure, lines, lineSpans(content, lines), lineXs, fragments, direction);

    const drawLine = (index: number, color: string) => {
      const line = lines[index]!;
      const y = lineY(index);
      ctx.fillStyle = color;
      if (perGrapheme) {
        let x = lineXs[index]!;
        for (const letter of stringToArray(line.text)) {
          ctx.fillText(letter, x, y);
          x += node.measureSize(letter).width + letterSpacing;
        }
        return;
      }
      ctx.save();
      if (letterSpacing !== 0) ctx.letterSpacing = `${letterSpacing}px`;
      ctx.fillText(line.text, lineXs[index]!, y);
      ctx.restore();
    };
    const clipTo = (rects: ReadonlyArray<readonly [number, number]>, rule: CanvasFillRule) => {
      ctx.beginPath();
      if (rule === "evenodd") ctx.rect(-FAR, -FAR, 2 * FAR, 2 * FAR);
      for (const [x0, x1] of rects) ctx.rect(x0, -FAR, x1 - x0, 2 * FAR);
      ctx.clip(rule);
    };

    const shadowOn = ctx.shadowColor !== NO_SHADOW
      && (ctx.shadowBlur > 0 || ctx.shadowOffsetX !== 0 || ctx.shadowOffsetY !== 0);
    lines.forEach((_, index) => {
      const mine = columns.filter((column) => column.line === index);
      if (mine.length === 0) {
        drawLine(index, base);
        return;
      }
      if (shadowOn) {
        // The shadow offset is in device pixels and ignores the transform, so the glyphs move
        // off-canvas in local space and the offset moves the shadow back by the same device distance.
        const m = ctx.getTransform();
        ctx.save();
        ctx.shadowOffsetX += FAR * m.a;
        ctx.shadowOffsetY += FAR * m.b;
        ctx.translate(-FAR, 0);
        drawLine(index, base);
        ctx.restore();
      }
      ctx.save();
      ctx.shadowColor = NO_SHADOW;
      ctx.save();
      clipTo(mine.map((column) => [column.x0, column.x1] as const), "evenodd");
      drawLine(index, base);
      ctx.restore();
      for (const column of mine) {
        ctx.save();
        clipTo([[column.x0, column.x1]], "nonzero");
        drawLine(index, column.color);
        ctx.restore();
      }
      ctx.restore();
    });
    ctx.restore();
  };
}
