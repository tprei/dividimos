import { createClient } from "@supabase/supabase-js";
import { matrixId } from "./ids";
import { SHAPE_PLANS } from "./shape-plans";
import { planCells } from "./plan";

export function assertLocalSupabaseUrl(url: string | undefined): string {
  if (url === undefined) throw new Error("Layout matrix purge needs NEXT_PUBLIC_SUPABASE_URL.");
  const { hostname } = new URL(url);
  if (hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error(`Layout matrix purge refuses ${hostname}: it runs only against localhost or 127.0.0.1.`);
  }
  return url;
}

function matrixUserIds(): string[] {
  return planCells().flatMap((cell) =>
    SHAPE_PLANS[cell.shape].people.map((person) => matrixId("user", cell.id, person.name)),
  );
}

export async function purgeMatrixRows(): Promise<void> {
  const url = assertLocalSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) throw new Error("Layout matrix purge needs SUPABASE_SERVICE_ROLE_KEY.");
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const userIds = matrixUserIds();
  const { error: groupError } = await admin.from("groups").delete().in("creator_id", userIds);
  if (groupError) throw new Error(`Layout matrix purge: groups: ${groupError.message}`);
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error && error.status !== 404) {
      throw new Error(`Layout matrix purge: user ${userId}: ${error.message}`);
    }
  }
}
