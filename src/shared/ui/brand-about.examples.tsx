import type { ExampleSet } from "@/shared/ui/example";
import { BrandAbout } from "@/shared/ui/brand-about";

export const brandAboutExamples: ExampleSet = {
  slug: "brand-about",
  name: "BrandAbout",
  group: "shared",
  source: "src/shared/ui/brand-about.tsx",
  useWhen:
    "Use it on any page someone can open without an account, so they learn whose page it is and what the app does, and use Logo alone on screens for people already signed in.",
  examples: [
    { id: "start", title: "At the start of a page", render: () => <BrandAbout /> },
    { id: "center", title: "Under an invite", render: () => <BrandAbout align="center" /> },
  ],
};
