import type { Metadata, Viewport } from "next";
import { Anybody, IBM_Plex_Mono, Newsreader } from "next/font/google";
import "./globals.css";

/* what is printed on the pieces. its width axis is what lets a title fill a
   spine; until it arrives nothing else can stand in, so it blocks, briefly */
const anybody = Anybody({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-anybody",
  display: "block",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  axes: ["opsz"],
  variable: "--font-newsreader",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "canon. — the content that made you",
  description:
    "a personal curated content network. the content that shaped you, with a line on why, and where to watch it where you are.",
  openGraph: {
    title: "canon.",
    description: "the content that made you",
    type: "website",
  },
};

export const viewport: Viewport = {
  // --paper, by daylight and by lamplight
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#a9c3b0" },
    { media: "(prefers-color-scheme: dark)", color: "#17271f" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${anybody.variable} ${newsreader.variable} ${plexMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
