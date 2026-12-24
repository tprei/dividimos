#!/usr/bin/env node
/**
 * Renders the iOS home-screen launch images: the first frame of the boot splash
 * (the 108px mark centred on the splash colour) at every iPhone screen size.
 *
 * Run: node scripts/generate-launch-images.mjs
 */
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import sharp from "sharp";

const SCREENS = JSON.parse(readFileSync("src/shared/device/boot-splash-screens.json", "utf8"));
const OUT = "public/images/launch";
const SPLASH = "#FEA101";
const MARK_SIZE = 108;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const { width, height, scale } of SCREENS) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${SPLASH}"/>
  <g fill="#fff" transform="translate(${width / 2} ${height / 2}) scale(${MARK_SIZE / 24})">
    <rect x="-2.5" y="-8" width="5" height="16" rx="2.5"/>
    <circle cx="-8" r="3"/>
    <circle cx="8" r="3"/>
  </g>
</svg>`;
  const path = `${OUT}/${width * scale}x${height * scale}.png`;
  await sharp(Buffer.from(svg)).png({ palette: true, compressionLevel: 9 }).toFile(path);
  console.log(`✓ ${path}`);
}
