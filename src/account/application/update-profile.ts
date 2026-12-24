import { rpc } from "@/shared/backend/rpc";
import { refreshGroup } from "@/groups/application/refresh-group";
import { LedgerError } from "@/shared/kernel/request-error";
import type { NotificationPreferences } from "@/people/domain/notification-preferences";
import type { Me } from "@/people/domain/person";
import { decodeMe } from "@/people/infrastructure/profile-wire";
import { rollbackAndReconcile } from "@/shared/backend/rollback";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

export async function updateProfile(input: {
  name?: string;
  handle?: string;
  notificationPreferences?: NotificationPreferences;
}): Promise<Me> {
  const priorMe = useAppStore.getState().me;
  if (!priorMe) throw new LedgerError("unauthenticated");
  const generation = getAuthGeneration();

  const optimisticMe: Me = {
    ...priorMe,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.handle !== undefined ? { handle: input.handle } : {}),
    ...(input.notificationPreferences !== undefined
      ? {
          notificationPreferences: {
            ...priorMe.notificationPreferences,
            ...input.notificationPreferences,
          },
        }
      : {}),
  };
  useAppStore.getState().patch(() => ({ me: optimisticMe }));

  try {
    const me = await rpc(
      "update_profile",
      {
        p_name: input.name,
        p_handle: input.handle,
        p_notification_preferences: input.notificationPreferences,
      },
      decodeMe,
    );
    if (getAuthGeneration() !== generation) return me;
    useAppStore.getState().patch(() => ({ me }));
    return me;
  } catch (error) {
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile(
      [
        () => {
          const state = useAppStore.getState();
          if (state.me !== optimisticMe) return;
          state.patch(() => ({ me: priorMe }));
        },
      ],
      undefined,
      error,
      refreshGroup,
    );
  }
}
