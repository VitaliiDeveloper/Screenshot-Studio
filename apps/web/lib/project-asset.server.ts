// SPDX-License-Identifier: Apache-2.0
// Asset serving lives with the shared render host so every /render host answers assets identically.
export { serveProjectAssetPath, withPrivateAssetPolicy } from "@screenshot-studio/cli/project-asset";
