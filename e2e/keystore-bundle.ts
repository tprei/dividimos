import path from "node:path";

const bundles = new Map<string, Promise<string>>();

export function keystoreBundle(supabaseUrl: string): Promise<string> {
  const cached = bundles.get(supabaseUrl);
  if (cached) return cached;
  const bundle = buildKeystoreBundle(supabaseUrl);
  bundles.set(supabaseUrl, bundle);
  return bundle;
}

async function buildKeystoreBundle(supabaseUrl: string): Promise<string> {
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
        entry: path.join(root, "e2e/browser-keystore.ts"),
        formats: ["iife"],
        name: "dividimosSeedKeystore",
      },
    },
  });
  for (const result of Array.isArray(output) ? output : [output]) {
    if (!("output" in result)) continue;
    for (const item of result.output) {
      if (item.type === "chunk") return item.code;
    }
  }
  throw new Error("vite produced no keystore bundle");
}
