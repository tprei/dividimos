export type MutationAck = {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
  expenseId?: string;
  versionNo?: number;
  settlementId?: string;
  created?: boolean;
};
