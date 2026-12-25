import type { Session, User } from "@supabase/supabase-js";
import { getSupabase } from "@/shared/backend/rpc";

export interface SampleAccount {
  id: string;
  email: string;
}

function sampleSession({ id, email }: SampleAccount): Session {
  const user: User = {
    id,
    email,
    aud: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
  return {
    user,
    access_token: "sample",
    refresh_token: "sample",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  };
}

export function installSampleSession(account: SampleAccount | null): void {
  const session = account && sampleSession(account);
  Object.assign(getSupabase().auth, {
    getSession: () => Promise.resolve({ data: { session }, error: null }),
    getUser: () => Promise.resolve({ data: { user: session?.user ?? null }, error: null }),
    signOut: () => Promise.withResolvers<never>().promise,
  });
}
