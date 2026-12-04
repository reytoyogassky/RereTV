import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "RereTv — TV Online",
  description:
    "RereTv: nonton 500+ channel TV seperti TV beneran. Ganti channel dengan keyboard, daftar channel dan panduan langsung di layar. Mendukung HLS, DASH, dan DRM.",
  applicationName: "RereTv",
  keywords: ["IPTV", "RereTv", "streaming", "HLS", "DASH", "Next.js"],
  // Mode "Add to Home Screen": tampil layar penuh seperti aplikasi.
  appleWebApp: { capable: true, title: "RereTv", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Isi sampai ke tepi layar (notch / home indicator); jarak aman diatur lewat CSS.
  viewportFit: "cover",
  // Keyboard layar mengecilkan halaman, jadi kolom cari tidak tertutup.
  interactiveWidget: "resizes-content",
  themeColor: "#050711",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={sans.variable}>
      <body>{children}</body>
    </html>
  );
}
