import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { createClient } from "@/shared/backend/supabase-server";

export function redirectToSignIn(destination: string): never {
  redirect(`/auth?next=${encodeURIComponent(destination)}`);
}

export async function requireAuthUser(destination: string): Promise<{ id: string } | "retry"> {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return "retry";
  }

  let userResult;
  try {
    userResult = await supabase.auth.getUser();
  } catch (error) {
    if (isAuthSessionMissingError(error)) redirectToSignIn(destination);
    return "retry";
  }
  if (userResult.error != null) {
    if (isAuthSessionMissingError(userResult.error)) redirectToSignIn(destination);
    return "retry";
  }
  if (userResult.data.user == null) redirectToSignIn(destination);
  return userResult.data.user;
}
