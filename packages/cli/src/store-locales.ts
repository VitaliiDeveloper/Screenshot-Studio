// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { BundleEntry } from "@screenshot-studio/core/export";
import { throwIfAny } from "./store-upload-plan-core.js";

export type Store = "App Store Connect" | "Google Play";

interface StoreLocaleCodes {
  codes: readonly string[];
  /** Bare language codes whose store has several regional folders and one conventional default. */
  defaults: Record<string, string>;
}

const STORE_LOCALE_CODES: Record<Store, StoreLocaleCodes> = {
  "App Store Connect": {
    // fastlane 2.241: FastlaneCore::Languages::ALL_LANGUAGES (deliver language folders).
    codes: [
      "ar-SA", "bn-BD", "ca", "cs", "da", "de-DE", "el", "en-AU", "en-CA", "en-GB", "en-US", "es-ES",
      "es-MX", "fi", "fr-CA", "fr-FR", "gu-IN", "he", "hi", "hr", "hu", "id", "it", "ja", "kn-IN", "ko",
      "ml-IN", "mr-IN", "ms", "nl-NL", "no", "or-IN", "pa-IN", "pl", "pt-BR", "pt-PT", "ro", "ru", "sk",
      "sl-SI", "sv", "ta-IN", "te-IN", "th", "tr", "uk", "ur-PK", "vi", "zh-Hans", "zh-Hant",
    ],
    defaults: { en: "en-US", es: "es-ES", fr: "fr-FR" },
  },
  "Google Play": {
    // fastlane 2.241: Supply::Languages::ALL_LANGUAGES, in the hyphenated form the Play API expects.
    codes: [
      "af", "am", "ar", "az-AZ", "be", "bg", "bn-BD", "ca", "cs-CZ", "da-DK", "de-DE", "el-GR", "en-AU",
      "en-CA", "en-GB", "en-IN", "en-SG", "en-US", "en-ZA", "es-419", "es-ES", "es-US", "et", "eu-ES",
      "fa", "fi-FI", "fil", "fr-CA", "fr-FR", "gl-ES", "hi-IN", "hr", "hu-HU", "hy-AM", "id", "is-IS",
      "it-IT", "iw-IL", "ja-JP", "ka-GE", "km-KH", "kn-IN", "ko-KR", "ky-KG", "lo-LA", "lt", "lv",
      "mk-MK", "ml-IN", "mn-MN", "mr-IN", "ms", "ms-MY", "my-MM", "ne-NP", "nl-NL", "no-NO", "pl-PL",
      "pt-BR", "pt-PT", "rm", "ro", "ru-RU", "si-LK", "sk", "sl", "sr", "sv-SE", "sw", "ta-IN", "te-IN",
      "th", "tr-TR", "uk", "vi", "zh-CN", "zh-HK", "zh-TW", "zu",
    ],
    defaults: { en: "en-US", es: "es-ES", fr: "fr-FR", he: "iw-IL" },
  },
};

/**
 * Map a project locale to a store locale code: exact match (case-insensitive, `_` read as `-`), then a
 * bare language with exactly one store code, then the explicit defaults. Anything else is an error, so
 * every output segment comes from the allowlist above.
 */
export function storeLocale(locale: string, store: Store): string {
  const { codes, defaults } = STORE_LOCALE_CODES[store];
  const wanted = locale.replace(/_/g, "-").toLowerCase();
  const exact = codes.find((code) => code.toLowerCase() === wanted);
  if (exact) return exact;
  if (/^[a-z]{2,3}$/.test(wanted)) {
    const candidates = codes.filter((code) => code.toLowerCase().startsWith(`${wanted}-`));
    if (candidates.length === 1) return candidates[0]!;
    if (Object.hasOwn(defaults, wanted)) return defaults[wanted]!;
    if (candidates.length > 1) {
      throw new Error(
        `Locale "${locale}" matches several ${store} locales (${candidates.join(", ")}); rename it to one of them`,
      );
    }
  }
  throw new Error(`Locale "${locale}" has no ${store} locale code`);
}

export function appStoreConnectLocale(locale: string): string {
  return storeLocale(locale, "App Store Connect");
}

export function googlePlayLocale(locale: string): string {
  return storeLocale(locale, "Google Play");
}

/**
 * Maps entry locales for a whole bundle: unmapped locales are collected so `assertMapped` lists them
 * all at once, and two project locales that land on one store locale fail immediately.
 */
export function createStoreLocaleMapper() {
  const owners = new Map<string, string>();
  const unmapped = new Set<string>();
  return {
    map(entry: BundleEntry, store: Store): string | undefined {
      let code: string;
      try {
        code = storeLocale(entry.screen.locale, store);
      } catch (error) {
        unmapped.add(error instanceof Error ? error.message : String(error));
        return undefined;
      }
      const ownerKey = `${store}\u0000${code}`;
      const owner = owners.get(ownerKey);
      if (owner !== undefined && owner !== entry.screen.locale) {
        throw new Error(`Locales "${owner}" and "${entry.screen.locale}" both map to ${store} locale "${code}"`);
      }
      owners.set(ownerKey, entry.screen.locale);
      return code;
    },
    assertMapped(): void {
      throwIfAny(unmapped);
    },
  };
}
