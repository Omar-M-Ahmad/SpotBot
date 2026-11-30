import type { Metadata, Viewport } from "next";
import { Geist_Mono, IBM_Plex_Sans_Arabic } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

const arabicFont = IBM_Plex_Sans_Arabic({
  variable: "--font-arabic",
  subsets: ["arabic", "latin"],
  weight: ["300", "400", "500", "600", "700"],
});

const monoFont = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "SpotBot — بوت التداول الفوري الذكي",
  description:
    "SpotBot: بوت تداول فوري بمحرك استراتيجيات حقيقي واختبار رجعي شفاف على بيانات Binance الفعلية. لوحة تحكم متكاملة، مؤشرات فنية، وتحليل بالذكاء الاصطناعي.",
  keywords: ["SpotBot", "تداول", "بوت تداول", "ذكاء اصطناعي", "Binance", "اختبار رجعي", "سبوت"],
  authors: [{ name: "SpotBot Team" }],
};

export const viewport: Viewport = {
  themeColor: "#070b14",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" className="dark" suppressHydrationWarning>
      <body className={`${arabicFont.variable} ${monoFont.variable} antialiased bg-background text-foreground`}>
        {children}
        <Toaster position="bottom-center" richColors closeButton />
      </body>
    </html>
  );
}
