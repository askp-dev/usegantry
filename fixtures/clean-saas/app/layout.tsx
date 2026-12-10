import type { Metadata } from "next";
import { Analytics } from "@/components/Analytics";
import { Footer } from "@/components/Footer";

export const metadata: Metadata = {
  title: { default: "Clean SaaS", template: "%s · Clean SaaS" },
  description: "A well-built SaaS used as Gantry's false-positive guard.",
  openGraph: { images: ["/og.png"] },
  twitter: { card: "summary_large_image" },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Clean SaaS",
  applicationCategory: "BusinessApplication",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  publisher: { "@type": "Organization", name: "Northwind Labs", url: "https://clean-saas.example" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        {children}
        <Footer />
        <Analytics />
      </body>
    </html>
  );
}
