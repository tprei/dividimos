import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requiredEnv } from "@/shared/backend/env";
import type { Database } from "@/shared/backend/database";

export function createAdminClient() {
  return createClient<Database>(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
    {
      auth: { autoRefreshToken: false, persistSession: false },
    },
  );
}
