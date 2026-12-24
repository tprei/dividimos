import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entryPath = resolve(repoRoot, "src/notifications/infrastructure/preview-worker.ts");
const bundlePath = resolve(repoRoot, "public/sw-preview.js");

export async function buildPreviewWorkerBundle() {
  const built = await build({
    root: repoRoot,
    configFile: false,
    mode: "production",
    logLevel: "warn",
    resolve: { alias: { "@": resolve(repoRoot, "src") } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      minify: false,
      sourcemap: false,
      target: "es2020",
      lib: {
        entry: entryPath,
        formats: ["iife"],
        name: "DividimosPushPreview",
        fileName: () => "sw-preview.js",
      },
    },
  });
  const [result] = Array.isArray(built) ? built : [built];
  const output = result.output;
  if (output.length !== 1 || output[0].type !== "chunk") {
    throw new Error("expected exactly one iife chunk for the push preview worker");
  }
  const code = output[0].code;
  if (typeof code !== "string" || code.length === 0) {
    throw new Error("push preview worker bundle is empty");
  }
  return code;
}

async function main() {
  const check = process.argv.includes("--check");
  const code = await buildPreviewWorkerBundle();
  if (!check) {
    writeFileSync(bundlePath, code);
    console.log(`wrote public/sw-preview.js (${code.length} bytes)`);
    return;
  }
  let current = null;
  try {
    current = readFileSync(bundlePath, "utf8");
  } catch {
    current = null;
  }
  if (current !== code) {
    console.error("public/sw-preview.js is missing or stale; run: node scripts/build-push-preview-worker.mjs");
    process.exitCode = 1;
    return;
  }
  console.log(`public/sw-preview.js matches the current build (${code.length} bytes)`);
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
