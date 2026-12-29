// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// The store upload plan: how a bundle's entries fill each store's screenshot slots. Each store plans
// in its own module over a shared core; this entry point keeps one import path for all of them.
export { skippedFamilies, type PlannedImage, type RemoteImage } from "./store-upload-plan-core.js";
export * from "./store-locales.js";
export * from "./google-play-upload-plan.js";
export * from "./app-store-upload-plan.js";
export * from "./microsoft-store-upload-plan.js";
