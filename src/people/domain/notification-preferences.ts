export type NotificationCategory =
  | "expenses"
  | "settlements"
  | "nudges"
  | "groups"
  | "messages";

export type NotificationPreferences = Partial<Record<NotificationCategory, boolean>>;
