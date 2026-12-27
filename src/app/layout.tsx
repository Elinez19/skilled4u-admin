import type { Metadata } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { ScrollProgressBar } from "@/components/motion/scroll-progress-bar";
import { ScrollToTopButton } from "@/components/motion/scroll-to-top-button";
import "./globals.css";

const bricolageDisplay = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: ["700", "800"],
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://skilled4u.ng";

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    default: "Skilled4U — Book Verified Skilled Artisans in Minutes",
    template: "%s | Skilled4U",
  },
  description:
    "Connect with top-rated NIN-verified plumbers, electricians, carpenters, AC technicians, and cleaners across Abuja and Nigeria with 100% escrow protection.",
  openGraph: {
    type: "website",
    locale: "en_NG",
    siteName: "Skilled4U",
    title: "Skilled4U — Book Verified Skilled Artisans in Minutes",
    description:
      "Book NIN-verified skilled artisans across Abuja and Nigeria with escrow payment protection.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Skilled4U — Book Verified Skilled Artisans in Minutes",
    description:
      "Book NIN-verified skilled artisans across Abuja and Nigeria with escrow payment protection.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${bricolageDisplay.variable} ${geistSans.variable} ${geistMono.variable} h-full antialiased scroll-smooth`}
    >
      <body className="min-h-full flex flex-col bg-surface-pearl text-ink-primary">
        <ScrollProgressBar />
        {children}
        <ScrollToTopButton />
      </body>
    </html>
  );
}
