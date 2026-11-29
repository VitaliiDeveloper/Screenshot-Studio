// SPDX-License-Identifier: Apache-2.0
// esbuild's text loader inlines this stylesheet into the render page bundle as a string.
declare module "@screenshot-studio/core/fonts/built-in-fonts.css" {
  const css: string;
  export default css;
}
