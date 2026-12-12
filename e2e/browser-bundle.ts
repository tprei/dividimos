import path from "node:path";

type BrowserBundle = { entry: string; globalName: string };

export const KEYSTORE_BUNDLE: BrowserBundle = {
  entry: "e2e/browser-keystore.ts",
  globalName: "dividimosSeedKeystore",
};

export const APP_CRYPTO_BUNDLE: BrowserBundle = {
  entry: "e2e/webkit-crypto/browser-crypto.ts",
  globalName: "dividimosAppCrypto",
};

const bundles = new Map<string, Promise<string>>();

export function browserBundle(bundle: BrowserBundle, supabaseUrl: string): Promise<string> {
  const key = JSON.stringify([bundle.entry, supabaseUrl]);
  const cached = bundles.get(key);
  if (cached) return cached;
  const built = buildBrowserBundle(bundle, supabaseUrl);
  bundles.set(key, built);
  return built;
}

async function buildBrowserBundle(bundle: BrowserBundle, supabaseUrl: string): Promise<string> {
  const { build } = await import("vite");
  const root = path.resolve(__dirname, "..");
  const output = await build({
    configFile: false,
    logLevel: "silent",
    root,
    resolve: { alias: { "@": path.join(root, "src") } },
    define: { "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(supabaseUrl) },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.join(root, bundle.entry),
        formats: ["iife"],
        name: bundle.globalName,
      },
    },
  });
  for (const result of Array.isArray(output) ? output : [output]) {
    if (!("output" in result)) continue;
    for (const item of result.output) {
      if (item.type === "chunk") return item.code;
    }
  }
  throw new Error(`vite produced no bundle for ${bundle.entry}`);
}
