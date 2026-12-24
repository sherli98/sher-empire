import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import "@fontsource-variable/schibsted-grotesk";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sher Empire", description: "Paper trading run by a council of 12 agents",
  appleWebApp: { capable: true, title: "Sher Empire", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#09090f", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function Layout({ children }: { children: ReactNode }) {
  await headers(); // rendered per request, so each page gets its own CSP nonce
  return <html lang="en" dir="ltr"><body>{children}</body></html>;
}
