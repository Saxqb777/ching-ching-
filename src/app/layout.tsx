import type { Metadata, Viewport } from "next";
import { Big_Shoulders, Schibsted_Grotesk, Reem_Kufi } from "next/font/google";
import "./globals.css";

const display = Big_Shoulders({ subsets: ["latin"], variable: "--font-display", display: "swap", axes: ["opsz"] });
const body = Schibsted_Grotesk({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const arabic = Reem_Kufi({ subsets: ["arabic"], variable: "--font-arabic", display: "swap" });

export const metadata: Metadata = {
  title: "Who Will Be Ching Ching",
  description: "Fifteen questions between you and a million dirhams, in a gold vault above Abu Dhabi. Your host is made of gold and is not on your side.",
  openGraph: {
    title: "Who Will Be Ching Ching",
    description: "Fifteen questions. One million dirhams. A host made of gold.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#0A1220",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${arabic.variable}`}>
      <body>{children}</body>
    </html>
  );
}
