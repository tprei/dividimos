import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AboutTheApp } from "@/marketing/ui/about-the-app";
import { metadata as authMetadata } from "./auth/layout";
import { metadata as joinMetadata } from "./join/[token]/page";
import { metadata as landingMetadata } from "./page";
import robots from "./robots";
import { metadata as roomMetadata } from "./room/[roomId]/page";
import sitemap from "./sitemap";
import { generateMetadata as profileMetadata } from "./u/[handle]/page";

describe("what search engines are told", () => {
  it("lets every crawler read the pages and points them to the sitemap", () => {
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: "/api/" },
      sitemap: "https://www.dividimos.ai/sitemap.xml",
    });
  });

  it("lists the public pages on the address the site redirects to", () => {
    expect(sitemap().map(({ url }) => url)).toEqual([
      "https://www.dividimos.ai",
      "https://www.dividimos.ai/suporte",
      "https://www.dividimos.ai/privacy",
      "https://www.dividimos.ai/terms",
    ]);
  });

  it("names one address for the landing page", () => {
    expect(landingMetadata.alternates?.canonical).toBe("/");
  });

  it.each([
    ["sign-in", authMetadata],
    ["a group invitation", joinMetadata],
    ["a room", roomMetadata],
  ])("keeps %s out of search results", (_page, metadata) => {
    expect(metadata.robots).toEqual({ index: false });
  });

  it("keeps people's profiles out of search results", async () => {
    const metadata = await profileMetadata({ params: Promise.resolve({ handle: "carla" }) });
    expect(metadata.robots).toEqual({ index: false });
  });

  it("describes a free app in Portuguese that runs on the web and on iPhone", () => {
    const { container } = render(<AboutTheApp />);
    const script = container.querySelector('script[type="application/ld+json"]');
    const graph: unknown = JSON.parse(script?.textContent ?? "null");
    expect(graph).toMatchObject({
      "@graph": [
        { "@type": "Organization", name: "Dividimos" },
        { "@type": "WebSite", inLanguage: "pt-BR" },
        {
          "@type": ["MobileApplication", "WebApplication"],
          operatingSystem: "iOS, Web",
          offers: { price: "0", priceCurrency: "BRL" },
        },
      ],
    });
  });
});
