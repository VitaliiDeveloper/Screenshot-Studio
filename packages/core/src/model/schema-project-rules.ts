// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";
import { fontIdentityKey, type FontIdentity } from "./font-identity.js";
import type { Element } from "./schema-elements.js";
import type { DesignLayout, LayoutDirection } from "./schema-layouts.js";

// Cross-field project rules that a per-field Zod shape cannot express: layout-local and
// project-global identities, variant pairing, screen-set policies, locale directions, and text
// fragment ranges.

/** The parsed project fields the cross-field rules inspect. */
interface ProjectRuleInput {
  fonts: readonly FontIdentity[];
  preferredExportLayoutId: string;
  layouts: readonly DesignLayout[];
}

function validateVariants(layout: DesignLayout, layoutIndex: number, ctx: z.RefinementCtx): void {
  const screenIds = new Set<string>();
  layout.screens.forEach((screen, index) => {
    if (screenIds.has(screen.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate screen id: "${screen.id}"`,
        path: ["layouts", layoutIndex, "screens", index, "id"],
      });
    } else {
      screenIds.add(screen.id);
    }
  });

  const screensById = new Map(layout.screens.map((screen) => [screen.id, screen] as const));
  const variantKeys = new Set<string>();
  layout.screens.forEach((screen, index) => {
    const hasVariantRoot = screen.variantOf !== undefined;
    const hasStoreTarget = screen.storeTargetId !== undefined;
    if (hasVariantRoot && !hasStoreTarget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "variantOf requires storeTargetId",
        path: ["layouts", layoutIndex, "screens", index],
      });
      return;
    }
    // Independent exact-target sets may contain standalone screens. They intentionally have a
    // storeTargetId without a primary-size partner. Synchronized policies reject that state below.
    if (!hasVariantRoot || !screen.variantOf || !screen.storeTargetId) return;

    const root = screensById.get(screen.variantOf);
    if (!root) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `variant root "${screen.variantOf}" does not exist`,
        path: ["layouts", layoutIndex, "screens", index, "variantOf"],
      });
      return;
    }
    if (root.variantOf !== undefined || root.storeTargetId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `variant root "${screen.variantOf}" must be a root screen`,
        path: ["layouts", layoutIndex, "screens", index, "variantOf"],
      });
    }
    if (
      root.platform !== screen.platform
      || root.device !== screen.device
      || root.locale !== screen.locale
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "variant platform, device, and locale must match its root screen",
        path: ["layouts", layoutIndex, "screens", index],
      });
    }

    const key = `${screen.variantOf}\u0000${screen.storeTargetId}`;
    if (variantKeys.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate store target variant "${screen.storeTargetId}" for root "${screen.variantOf}"`,
        path: ["layouts", layoutIndex, "screens", index, "storeTargetId"],
      });
    } else {
      variantKeys.add(key);
    }
  });
}

function validateLocaleDirections(layout: DesignLayout, layoutIndex: number, ctx: z.RefinementCtx): void {
  const directionByLocale = new Map<string, LayoutDirection>();
  layout.screens.forEach((screen, index) => {
    const direction = directionByLocale.get(screen.locale);
    if (direction !== undefined && direction !== screen.direction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `all screens in locale "${screen.locale}" must use direction "${direction}"`,
        path: ["layouts", layoutIndex, "screens", index, "direction"],
      });
    } else {
      directionByLocale.set(screen.locale, screen.direction);
    }
  });
}

function validateScreenSetPolicies(
  layout: DesignLayout,
  layoutIndex: number,
  ctx: z.RefinementCtx,
): void {
  const keys = new Set<string>();
  for (const [policyIndex, policy] of (layout.screenSetPolicies ?? []).entries()) {
    const key = `${policy.platform}\u0000${policy.device}\u0000${policy.locale}`;
    if (keys.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate screen set policy for ${policy.platform}/${policy.device}/${policy.locale}`,
        path: ["layouts", layoutIndex, "screenSetPolicies", policyIndex],
      });
      continue;
    }
    keys.add(key);

    const roots = layout.screens.filter((screen) =>
      screen.storeTargetId === undefined
      && screen.platform === policy.platform
      && screen.device === policy.device
      && screen.locale === policy.locale
    );
    if (roots.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `screen set policy has no matching output family`,
        path: ["layouts", layoutIndex, "screenSetPolicies", policyIndex],
      });
      continue;
    }
    if (policy.mode !== "synchronized") continue;

    const rootIds = roots.map((screen) => screen.id);
    const targetIds = Array.from(new Set(layout.screens
      .filter((screen) =>
        screen.platform === policy.platform
        && screen.device === policy.device
        && screen.locale === policy.locale
        && screen.storeTargetId !== undefined
      )
      .map((screen) => screen.storeTargetId!)));
    for (const targetId of targetIds) {
      const variants = layout.screens.filter((screen) =>
        screen.platform === policy.platform
        && screen.device === policy.device
        && screen.locale === policy.locale
        && screen.storeTargetId === targetId
      );
      const variantRootIds = variants.map((screen) => screen.variantOf);
      if (
        variantRootIds.length !== rootIds.length
        || variantRootIds.some((rootId, index) => rootId !== rootIds[index])
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `synchronized screen set target "${targetId}" must match the root screen count and order`,
          path: ["layouts", layoutIndex, "screenSetPolicies", policyIndex, "mode"],
        });
      }
    }
  }
}

export function splitsSurrogatePair(text: string, edge: number): boolean {
  if (edge <= 0 || edge >= text.length) return false;
  const before = text.charCodeAt(edge - 1);
  const after = text.charCodeAt(edge);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function validateElementIds(layout: DesignLayout, layoutIndex: number, ctx: z.RefinementCtx): void {
  layout.screens.forEach((screen, screenIndex) => {
    const ids = new Set<string>();
    const register = (id: string, path: (string | number)[]) => {
      if (ids.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate element id within screen: "${id}"`,
          path: ["layouts", layoutIndex, "screens", screenIndex, ...path, "id"],
        });
      } else {
        ids.add(id);
      }
    };
    const checkNativeInsets = (element: Element, path: Array<string | number>): void => {
      if (element.type === "screenshot" && element.nativeInsets && element.fit !== "native") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "nativeInsets requires fit \"native\"",
          path: ["layouts", layoutIndex, "screens", screenIndex, ...path, "nativeInsets"],
        });
      }
    };
    const checkFragments = (element: Element, path: Array<string | number>): void => {
      if (element.type !== "text" || !element.fragments) return;
      const { content } = element;
      const issue = (index: number, message: string) => ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message,
        path: ["layouts", layoutIndex, "screens", screenIndex, ...path, "fragments", index],
      });
      element.fragments.forEach((fragment, index) => {
        if (fragment.start >= fragment.end) issue(index, "fragment start must be less than end");
        if (fragment.end > content.length) issue(index, `fragment end exceeds content length (${content.length})`);
        const previous = element.fragments![index - 1];
        if (previous && fragment.start < previous.end) {
          issue(index, "fragments must be sorted by start and must not overlap");
        }
        if ([fragment.start, fragment.end].some((edge) => splitsSurrogatePair(content, edge))) {
          issue(index, "fragment edge splits a surrogate pair");
        }
      });
    };
    screen.elements.forEach((element, elementIndex) => {
      register(element.id, ["elements", elementIndex]);
      checkNativeInsets(element, ["elements", elementIndex]);
      checkFragments(element, ["elements", elementIndex]);
      if (element.type === "group") {
        element.children.forEach((child, childIndex) => {
          register(child.id, ["elements", elementIndex, "children", childIndex]);
          checkNativeInsets(child, ["elements", elementIndex, "children", childIndex]);
          checkFragments(child, ["elements", elementIndex, "children", childIndex]);
        });
      }
    });
  });
}

function validateFontIdentities(proj: ProjectRuleInput, ctx: z.RefinementCtx): void {
  const fontIdentityIndexes = new Map<string, number>();
  proj.fonts.forEach((font, i) => {
    const key = fontIdentityKey(font);
    const existingIndex = fontIdentityIndexes.get(key);
    if (existingIndex !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate font family and weight: "${font.family}" ${font.weight}`,
        path: ["fonts", i],
      });
    } else {
      fontIdentityIndexes.set(key, i);
    }
  });
}

function validateLayouts(proj: ProjectRuleInput, ctx: z.RefinementCtx): void {
  const layoutIds = new Set<string>();
  const layoutNames = new Set<string>();
  proj.layouts.forEach((layout, layoutIndex) => {
    if (layoutIds.has(layout.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate layout id: "${layout.id}"`,
        path: ["layouts", layoutIndex, "id"],
      });
    } else {
      layoutIds.add(layout.id);
    }

    const trimmedName = layout.name.trim();
    if (trimmedName !== layout.name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "layout name must not have leading or trailing whitespace",
        path: ["layouts", layoutIndex, "name"],
      });
    }
    const normalizedName = trimmedName.toLowerCase();
    if (layoutNames.has(normalizedName)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate layout name: "${layout.name}"`,
        path: ["layouts", layoutIndex, "name"],
      });
    } else {
      layoutNames.add(normalizedName);
    }

    validateVariants(layout, layoutIndex, ctx);
    validateScreenSetPolicies(layout, layoutIndex, ctx);
    validateLocaleDirections(layout, layoutIndex, ctx);
    validateElementIds(layout, layoutIndex, ctx);
  });

  if (!layoutIds.has(proj.preferredExportLayoutId)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `preferred export layout "${proj.preferredExportLayoutId}" does not exist`,
      path: ["preferredExportLayoutId"],
    });
  }
}

/** Adds an issue to `ctx` for every cross-field rule `proj` violates. */
export function validateProjectRules(proj: ProjectRuleInput, ctx: z.RefinementCtx): void {
  validateLayouts(proj, ctx);
  validateFontIdentities(proj, ctx);
}
