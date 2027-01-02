import type { MetadataRoute } from "next";
import { BRAND } from "@/shared/kernel/brand";

const PAGES = ["", "/suporte", "/privacy", "/terms"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((path) => ({ url: `https://www.${BRAND.domain}${path}` }));
}
