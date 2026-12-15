import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Skin check | Aloe & Ember",
  description: "Upload a selfie and get a simple daily skincare routine featuring Aloe & Ember Glow Face Oil.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
