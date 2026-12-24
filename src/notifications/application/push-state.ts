import type { Session } from "@/shared/backend/session";
import type { PushFailure } from "@/shared/kernel/push-failure";

export type PushPermission = "default" | "granted" | "denied" | "unsupported";

export type PushAttempt = {
  id: number;
  accountId: string | null;
  session: Session;
};

export interface PushStateWriter {
  isCurrent: (attempt: PushAttempt) => boolean;
  setPermission: (permission: PushPermission) => void;
  setIsSubscribed: (isSubscribed: boolean) => void;
  setIsLoading: (isLoading: boolean) => void;
  setIsInitializing: (isInitializing: boolean) => void;
  setError: (error: PushFailure | null) => void;
}
