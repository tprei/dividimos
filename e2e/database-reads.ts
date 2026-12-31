import { expect } from "@playwright/test";
import type { SeedHelper } from "./seed-helper";

/** Waits for the group's first saved bill. The caller still checks how many there are. */
export async function savedExpenseIds(seed: SeedHelper, groupId: string): Promise<[string, ...string[]]> {
  await expect
    .poll(async () => (await seed.expenseIds(groupId)).length, { timeout: 10000 })
    .toBeGreaterThan(0);
  const [first, ...rest] = await seed.expenseIds(groupId);
  if (first === undefined) throw new Error("No saved expense");
  return [first, ...rest];
}

/** The epochs whose group key is wrapped for this person. */
export async function wrapEpochs(seed: SeedHelper, groupId: string, recipientId: string): Promise<number[]> {
  const { data, error } = await seed.admin
    .from("keyring_wraps")
    .select("epoch")
    .eq("group_id", groupId)
    .eq("recipient_id", recipientId);
  if (error) throw new Error(`wrapEpochs: ${error.message}`);
  return data.map(({ epoch }) => epoch);
}

/** The person's membership rows in the group: none, or one status. */
export async function memberStatuses(seed: SeedHelper, groupId: string, userId: string): Promise<string[]> {
  const { data, error } = await seed.admin
    .from("group_members")
    .select("status")
    .eq("group_id", groupId)
    .eq("user_id", userId);
  if (error) throw new Error(`memberStatuses: ${error.message}`);
  return data.map(({ status }) => status);
}

/** Who sent each message the server stored for the conversation. */
export async function messageSenders(seed: SeedHelper, groupId: string): Promise<string[]> {
  const { data, error } = await seed.admin.from("chat_messages").select("sender_id").eq("group_id", groupId);
  if (error) throw new Error(`messageSenders: ${error.message}`);
  return data.map(({ sender_id }) => sender_id);
}
