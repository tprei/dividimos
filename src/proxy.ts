import { type NextRequest } from "next/server";
import { updateSession } from "@/shared/backend/proxy-session";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|images|icons|item-icons/|guest-animals/|screenshots/|sw.js|sw-preview.js|manifest.webmanifest|robots.txt|sitemap.xml|offline.html|(?:[^/]+/)?opengraph-image|[^/]+\\.(?:svg|png|ico|jpg|jpeg|webp)$).*)",
  ],
};
