#!/usr/bin/env node
/**
 * Renders the picture a chat shows under a shared link, one per kind of link,
 * from the landing's art and lettering. Chats draw it about 270px wide, so a
 * card has two or three words and one big prop.
 *
 * Run it again when that art changes: node scripts/generate-link-cards.mjs
 */
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const ART = "src/marketing/ui/art";
const SIZE = { width: 1200, height: 630 };
/** WhatsApp asks for under 600 KB, and many sites report the picture missing from about 300 KB. */
const MAX_BYTES = 300_000;

const SIGN = { ink: "#fff", line: "#8a3f0c", edge: "#5c2706" };
const POPS = {
  magenta: { ink: "oklch(0.56 0.24 350)", line: "#fff", edge: "#7a0050" },
  green: { ink: "#04a56c", line: "#fff", edge: "#035c3f" },
  blue: { ink: "#0b7fc0", line: "#fff", edge: "#0a4468" },
};

const CARDS = [
  {
    out: "src/app",
    sign: { text: "Bora", size: 204, top: 150 },
    pop: { text: "rachar?", size: 186, gap: -10, tilt: -3, color: "magenta" },
    prop: { art: "mesa-topo", left: 628, top: -248, width: 846 },
  },
  {
    out: "src/app/join",
    sign: { text: "Entra", size: 206, top: 122 },
    pop: { text: "aí!", size: 232, gap: 4, tilt: -5, color: "green" },
    prop: { art: "kombi", left: 658, top: 8, width: 540 },
    shadow: { left: 690, top: 520, width: 520, height: 76, tilt: -9 },
  },
  {
    out: "src/app/room",
    sign: { text: "Marca", size: 212, top: 146 },
    pop: { text: "o seu", size: 212, gap: -6, tilt: -3, color: "green" },
    prop: { art: "caramelo", left: 764, top: 34, width: 392 },
    shadow: { left: 740, top: 566, width: 460, height: 100 },
  },
  {
    out: "src/app/claim",
    sign: { text: "Sua", size: 222, top: 138 },
    pop: { text: "parte", size: 222, gap: -14, tilt: -3, color: "magenta" },
    prop: { art: "maquininha", left: 806, top: 30, width: 340, tilt: 6 },
    shadow: { left: 790, top: 556, width: 400, height: 100 },
  },
  {
    out: "src/app/u",
    sign: { text: "Me", size: 212, top: 146 },
    pop: { text: "chama!", size: 200, gap: -4, tilt: -3, color: "blue" },
    prop: { art: "orelhao", left: 762, top: 24, width: 404 },
    shadow: { left: 760, top: 560, width: 420, height: 80 },
  },
];

function dataUrl(file) {
  const type = file.endsWith(".svg") ? "svg+xml" : "webp";
  return `data:image/${type};base64,${readFileSync(`${ART}/${file}`, "base64")}`;
}

/** The landing's sign lettering: an outline all around, then the same outline stacked below it as the edge. */
function lettering({ ink, line, edge }) {
  const ring = (color, drop) =>
    Array.from({ length: 32 }, (_, step) => {
      const angle = (step / 32) * 2 * Math.PI;
      return `${(0.066 * Math.cos(angle)).toFixed(4)}em ${(0.066 * Math.sin(angle) + drop).toFixed(4)}em ${color}`;
    });
  const shadows = [...ring(line, 0), ...ring(edge, 0.032), ...ring(edge, 0.063), ...ring(edge, 0.094)];
  return `color:${ink};text-shadow:${shadows.join(",")}`;
}

const box = ({ left, top, width, height, tilt = 0 }) =>
  `left:${left}px;top:${top}px;width:${width}px;${height ? `height:${height}px;` : ""}transform:rotate(${tilt}deg)`;

const SEA = [["raso", 18], ["onda", 18], ["meio", -26], ["fundo", -60]]
  .map(([layer, top]) => `<i class="sea" style="top:${top}px;background-image:url(${dataUrl(`mar-${layer}-day.svg`)})"></i>`)
  .join("");

const STYLE = `
  * { margin: 0 }
  body { width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; background: url(${dataUrl("chao-largo-day.webp")}) 0 -150px / 1900px auto }
  i, img, p { position: absolute }
  .sea { left: -120px; right: -120px; height: 140px; background-size: 1200px 100% }
  .shadow { background: radial-gradient(closest-side, rgb(60 35 10 / 0.3), transparent) }
  p { left: 56px; font: 900 1px/0.98 Nunito; letter-spacing: -0.012em; white-space: nowrap }
  span { display: block; width: max-content; transform-origin: 0 80% }
`;

function page({ sign, pop, prop, shadow }) {
  return `<!doctype html>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito:wght@900&display=block">
    <style>${STYLE}</style>
    ${SEA}
    ${shadow ? `<i class="shadow" style="${box(shadow)}"></i>` : ""}
    <img src="${dataUrl(`${prop.art}-day.webp`)}" style="${box(prop)}">
    <p style="top:${sign.top}px">
      <span style="font-size:${sign.size}px;${lettering(SIGN)}">${sign.text}</span>
      <span style="font-size:${pop.size}px;margin-top:${pop.gap}px;transform:rotate(${pop.tilt}deg);${lettering(POPS[pop.color])}">${pop.text}</span>
    </p>`;
}

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: SIZE });
for (const card of CARDS) {
  await tab.setContent(page(card), { waitUntil: "load" });
  const fonts = await tab.evaluate(async () => (await document.fonts.load("900 100px Nunito")).length);
  if (fonts === 0) throw new Error("Nunito did not load from Google Fonts");
  const path = `${card.out}/opengraph-image.jpg`;
  const { size } = await sharp(await tab.screenshot())
    .jpeg({ quality: 86, mozjpeg: true, chromaSubsampling: "4:4:4" })
    .toFile(path);
  if (size > MAX_BYTES) throw new Error(`${path} has ${size} bytes, over ${MAX_BYTES}`);
  console.log(`✓ ${path} (${Math.round(size / 1000)} KB)`);
}
await browser.close();
