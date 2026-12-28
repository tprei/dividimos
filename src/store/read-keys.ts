
export const groupReadKey = (groupId: string) => `group:${groupId}`;
export const openRoomsReadKey = (groupId: string) =>
  `openAssignmentRooms:${groupId}`;
export const expenseReadKey = (expenseId: string) => `expense:${expenseId}`;
export const conversationReadKey = (groupId: string) => `conversation:${groupId}`;
export const expensePageReadKey = (groupId: string) => `expensePage:${groupId}`;
export const settlementReadKey = (settlementId: string) => `settlement:${settlementId}`;
export const sharedSpendingReadKey = (userId: string) => `sharedSpending:${userId}`;
export const ACTIVITY_READ_KEY = "activity";
export const OLDER_ACTIVITY_READ_KEY = "olderActivity";
export const CHARGES_READ_KEY = "charges";
export const MY_EXPENSES_READ_KEY = "myExpenses";
export const OLDER_MY_EXPENSES_READ_KEY = "olderMyExpenses";
export const HOSTED_ROOMS_READ_KEY = "hostedAssignmentRooms";
export const MY_OPEN_ROOMS_READ_KEY = "myOpenAssignmentRooms";

