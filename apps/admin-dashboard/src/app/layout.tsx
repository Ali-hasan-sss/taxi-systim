import localFont from "next/font/local";
import "./globals.css";
import "leaflet/dist/leaflet.css";

/** خطوط محلية — لا تحتاج اتصال Google أثناء البناء على السيرفر */
const cairo = localFont({
  src: [
    { path: "./fonts/cairo-arabic.woff2", weight: "400", style: "normal" },
    { path: "./fonts/cairo-latin.woff2", weight: "400", style: "normal" },
    { path: "./fonts/cairo-latin-ext.woff2", weight: "400", style: "normal" }
  ],
  display: "swap",
  variable: "--font-cairo",
  fallback: ["Segoe UI", "Tahoma", "Arial", "sans-serif"]
});

export const metadata = {
  title: "Taxi Bro — لوحة الإدارة",
  description: "إدارة شركة التكسي — الطلبات والسائقون والمالية"
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover"
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ar" dir="rtl" className={cairo.variable}>
      <body className={cairo.className}>{children}</body>
    </html>
  );
}
