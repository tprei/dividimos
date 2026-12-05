export interface InvitePreview {
  groupName: string | null;
  memberCount: number | null;
  creatorName: string | null;
  valid: boolean;
}

export const INVALID_INVITE_MESSAGE = "Este convite não é mais válido.";

export function parseInvitePreview(raw: unknown): InvitePreview | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const groupName = typeof record.groupName === "string" ? record.groupName : null;
  const memberCount = typeof record.memberCount === "number" ? record.memberCount : null;
  const creatorName = typeof record.creatorName === "string" ? record.creatorName : null;
  const valid = record.valid === true;
  return { groupName, memberCount, creatorName, valid };
}
