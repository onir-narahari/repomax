import type { Metadata } from "next";
import { Fraunces, Instrument_Sans, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  style: ["normal", "italic"],
});

const instrumentSans = Instrument_Sans({
  variable: "--font-instrument-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "700"],
});

export const metadata: Metadata = {
  title: "RepoMax — GitHub Repo Score & Interview Prep",
  description:
    "Paste a public GitHub repo. Get a Repo Score across 6 categories, see what's weak, and learn to explain your own code in an interview.",
  openGraph: {
    title: "RepoMax — GitHub Repo Score & Interview Prep",
    description: "Score your GitHub repo across 6 categories and learn to explain your own code in an interview.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "RepoMax — GitHub Repo Score & Interview Prep",
    description: "Score your GitHub repo across 6 categories and learn to explain your own code in an interview.",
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
      className={`${fraunces.variable} ${instrumentSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-dash-bg">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
