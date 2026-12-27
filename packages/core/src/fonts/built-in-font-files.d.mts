// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
export type BuiltInFontContentType = "font/ttf" | "font/woff2";

export declare const BUILT_IN_FONT_URL_PREFIX: "/fonts/";
export declare const BUILT_IN_FONTS_DIRECTORY: string;
export declare function builtInFontContentType(name: string): BuiltInFontContentType | undefined;
export declare function readBuiltInFont(
  name: string,
  directory?: string,
): Promise<{ bytes: Buffer; contentType: BuiltInFontContentType } | undefined>;
export declare function builtInFontResponse(name: string, directory?: string): Promise<Response>;
export declare function builtInFontDistributionFiles(directory?: string): Promise<string[]>;
