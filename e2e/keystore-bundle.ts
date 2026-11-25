import path from "node:path";

let built: Promise<string> | null = null;

/**
 * The app's own keystore code, bundled once per worker, so a seeded account
 * lands in the browser exactly as the app stores it and no spec walks the
 * unlock screen just to get its keys.
 */
export function keystoreBundle(): Promise<string> {
  built ??= buildKeystoreBundle();
  return built;
}

async function buildKeystoreBundle(): Promise<string> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) throw new Error("bundling the keystore needs NEXT_PUBLIC_SUPABASE_URL");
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
