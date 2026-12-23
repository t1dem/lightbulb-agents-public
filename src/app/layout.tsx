import type { Metadata } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import "./globals.css";

const sans = Schibsted_Grotesk({ variable: "--font-schibsted", subsets: ["latin"] });

const title = "How many AI agents does it take to change a lightbulb?";
const description = "7 agents, 16 steps and one full rotation of the house. One lightbulb, all twelve Inngest primitives.";
const image = { url: "/og.jpg", width: 1200, height: 630, alt: "A ceiling bulb and a string of twelve small bulbs, all lit" };

export const metadata: Metadata = {
  // Link previews need absolute addresses
  metadataBase: new URL("https://lightbulb-agents.t1demdev.workers.dev"),
  title,
  description,
  openGraph: { type: "website", url: "/", title, description, images: [image] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} h-full antialiased`}>
      <body className="h-full font-sans">{children}</body>
    </html>
  );
}
