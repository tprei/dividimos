import { fromBase64Url, toBase64Url } from "../src/shared/kernel/bytes";

export interface AmbientEnv {
  supabaseUrl: string;
  supabaseRef: string;
  anonKey: string;
  serviceRoleKey: string;
  jwtSecret: string;
  botKeySeed: Uint8Array;
  baseUrl: string;
  googleClientId: string;
}

const NAMES = [
  "AMBIENT_SUPABASE_URL",
  "AMBIENT_SUPABASE_ANON_KEY",
  "AMBIENT_SUPABASE_SERVICE_ROLE_KEY",
  "AMBIENT_SUPABASE_JWT_SECRET",
  "AMBIENT_BOT_KEY_SEED",
  "AMBIENT_BASE_URL",
  "AMBIENT_GOOGLE_CLIENT_ID",
] as const;

function ambientUrl(value: string, name: string): URL {
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password &&
      url.pathname === "/" && !url.search && !url.hash) return url;
  } catch {
    throw new Error(`ambient: ${name} must be an HTTP(S) origin`);
  }
  throw new Error(`ambient: ${name} must be an HTTP(S) origin`);
}

export function readAmbientEnv(values: Readonly<Record<string, string | undefined>> = process.env): AmbientEnv {
  const missing: string[] = [];

  for (const name of NAMES) {
    const val = values[name];
    if (!val || val.trim() === "") {
      missing.push(name);
    }
  }

  if (missing.length > 0) {
    throw new Error("ambient: missing " + missing.join(", "));
  }

  const supabase = ambientUrl(values.AMBIENT_SUPABASE_URL!, "AMBIENT_SUPABASE_URL");
  const base = ambientUrl(values.AMBIENT_BASE_URL!, "AMBIENT_BASE_URL");
  const encodedSeed = values.AMBIENT_BOT_KEY_SEED!;
  const botKeySeed = /^[A-Za-z0-9_-]{43}$/.test(encodedSeed) ? fromBase64Url(encodedSeed) : new Uint8Array();
  if (botKeySeed.length !== 32 || toBase64Url(botKeySeed) !== encodedSeed) {
    throw new Error("ambient: AMBIENT_BOT_KEY_SEED must be 32 bytes encoded as base64url");
  }

  return {
    supabaseUrl: supabase.origin,
    supabaseRef: supabase.hostname.split(".")[0],
    anonKey: values.AMBIENT_SUPABASE_ANON_KEY!,
    serviceRoleKey: values.AMBIENT_SUPABASE_SERVICE_ROLE_KEY!,
    jwtSecret: values.AMBIENT_SUPABASE_JWT_SECRET!,
    botKeySeed,
    baseUrl: base.origin,
    googleClientId: values.AMBIENT_GOOGLE_CLIENT_ID!,
  };
}
