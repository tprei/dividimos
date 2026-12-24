import { NextResponse } from "next/server";
import { createClient } from "@/shared/backend/supabase-server";

export function refusal(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status });
}

/** Answers 401 before anything else, so a route only ever runs for a signed-in person. */
export function signedInRoute(
  handle: (request: Request, userId: string) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    if (error || !data) return refusal("Não autenticado", 401);
    return handle(request, data.claims.sub);
  };
}
