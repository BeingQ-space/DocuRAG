import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { AppHeader } from "@/components/app-header";
import { ChatProvider } from "@/components/chat-context";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });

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
      <body className={`${inter.variable} font-sans antialiased`}>
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
          <ChatProvider>
            <div className="relative h-dvh overflow-hidden">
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
