// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Screenshot Studio",
  description: "Design product marketing screenshots for app stores and the web.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
