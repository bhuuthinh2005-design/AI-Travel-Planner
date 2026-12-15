import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Travel Planner — Ho Chi Minh City",
  description:
    "Group trip planner for Ho Chi Minh City with checked place data, personal spending caps, two confirmations, and a backend validator.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
