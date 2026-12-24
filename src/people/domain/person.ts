import type { NotificationPreferences } from "@/people/domain/notification-preferences";

export interface User {
  id: string;
  email: string;
  handle: string;
  name: string;
  avatarUrl?: string | null;
  notificationPreferences?: NotificationPreferences | null;
  onboarded: boolean;
  createdAt: string;
}

export interface Person {
  id: string;
  handle: string;
  name: string;
  avatarUrl?: string | null;
}

export interface UserProfile {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

export interface Me extends UserProfile {
  email: string;
  onboarded: boolean;
  notificationPreferences: NotificationPreferences;
}
