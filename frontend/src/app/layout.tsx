import type { Metadata } from "next";
import localFont from "next/font/local";
import { AccessNotice } from "@/components/access-notice";
import { AppHeader } from "@/components/app-header";
import { Appearance } from "@/components/appearance";
import { ChatProvider } from "@/components/chat-context";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

// IBM Plex Sans: an engineering-documentation typeface, fitting a citation tool (and not the default Inter).
// Bundled with the app (SIL Open Font License, see fonts/OFL.txt), so building needs no internet
// and the desktop app never fetches a font.
const plex = localFont({
  src: [
    { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "DocuRAG",
  description: "Ask questions about your documents, with citations.",
};

// The shell (background glow + header) is shared by every page, and the chat
// state lives above the pages, so switching tabs keeps everything loaded.
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${plex.variable} font-sans antialiased`}>
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
          <ChatProvider>
            <Appearance />
            <AccessNotice />
            <div className="relative h-dvh overflow-clip">
              <div
                aria-hidden
                className="pointer-events-none absolute -top-36 -left-24 h-[440px] w-[440px] rounded-full opacity-20 blur-[100px]"
                style={{ background: "var(--glow-a)" }}
              />
              <div
                aria-hidden
                className="pointer-events-none absolute -bottom-44 -right-28 h-[500px] w-[500px] rounded-full opacity-[0.18] blur-[110px]"
                style={{ background: "var(--glow-b)" }}
              />
              <div className="relative z-10 flex h-full flex-col">
                <AppHeader />
                {children}
              </div>
            </div>
          </ChatProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
