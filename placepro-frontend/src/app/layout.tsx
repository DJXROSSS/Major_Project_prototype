import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import RegistrationImportProgress from "@/components/placepro/admin/registration-import-progress";
import { Toaster } from "@/components/ui/toaster";
import { initializeTheme } from "@/lib/placepro/theme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PlacePro — Student Management & Placement Intelligence",
  description:
    "PlacePro is a centralized placement intelligence platform for universities: student performance, assessments, readiness classification and company shortlisting.",
  keywords: ["PlacePro", "placements", "university", "student management", "placement readiness"],
  icons: {
    icon:
      "data:image/svg+xml," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#245C45"/><text x="16" y="22.5" font-family="Arial, sans-serif" font-size="17" font-weight="700" fill="#ffffff" text-anchor="middle">P</text></svg>',
      ),
  },
};

/**
 * Provide the root document, application metadata, theme initialization, and shared layout.
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: initializeTheme }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <RegistrationImportProgress />
        <Toaster />
      </body>
    </html>
  );
}
