import type { MetadataRoute } from "next";
import { BRAND } from "@/shared/kernel/brand";
import { INSTALL_THEME_COLOR } from "@/shared/device/theme";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "ai.dividimos.app",
    name: `${BRAND.name} — ${BRAND.tagline}`,
    short_name: "Dividimos",
    description:
      "Divida a conta do restaurante e liquide via Pix em segundos.",
    start_url: "/app",
    display: "fullscreen",
    background_color: INSTALL_THEME_COLOR,
    theme_color: INSTALL_THEME_COLOR,
    orientation: "portrait",
    categories: ["finance", "utilities"],
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-256.png", sizes: "256x256", type: "image/png" },
      { src: "/icon-384.png", sizes: "384x384", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    screenshots: [
      {
        src: "/screenshots/narrow.png",
        sizes: "540x960",
        type: "image/png",
        form_factor: "narrow",
      },
    ],
    // Puts the installed app among the ones an image can be shared with. public/sw.js answers the post.
    share_target: {
      action: "/app/share/receive",
      method: "post",
      enctype: "multipart/form-data",
      params: { files: [{ name: "image", accept: ["image/*"] }] },
    },
    shortcuts: [
      {
        name: "Dividir conta",
        short_name: "Dividir",
        url: "/app",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Meus grupos",
        short_name: "Grupos",
        url: "/app/groups",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
    ],
  };
}
