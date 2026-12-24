import type { NotificationPreferences } from "@/people/domain/notification-preferences";

export interface Person {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

export interface Me extends Person {
  email: string;
  onboarded: boolean;
  notificationPreferences: NotificationPreferences;
}
