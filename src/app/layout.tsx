import type { Metadata } from "next";
import localFont from "next/font/local";
import { pageLanguage } from "@/i18n/request";
import { translate } from "@/i18n";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Hermes3D",
    description: translate(await pageLanguage(), "Focused operator studio for the Hermes gateway."),
  };
}

const display = localFont({
  src: "./fonts/bebas-neue.woff2",
  variable: "--font-display",
  weight: "400",
  display: "swap",
});

const sans = localFont({
  src: "./fonts/ibm-plex-sans.woff2",
  variable: "--font-sans",
  weight: "400 700",
  display: "swap",
});

const mono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-400.woff2", weight: "400" },
    { path: "./fonts/ibm-plex-mono-500.woff2", weight: "500" },
    { path: "./fonts/ibm-plex-mono-600.woff2", weight: "600" },
  ],
  variable: "--font-mono",
  display: "swap",
});

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang={await pageLanguage()} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('theme');var m=window.matchMedia('(prefers-color-scheme: dark)').matches;var d=t?t==='dark':m;document.documentElement.classList.toggle('dark',d);}catch(e){}})();",
          }}
        />
      </head>
      <body className={`${display.variable} ${sans.variable} ${mono.variable} antialiased`}>
        <main className="h-screen w-screen overflow-hidden bg-background">{children}</main>
      </body>
    </html>
  );
}
