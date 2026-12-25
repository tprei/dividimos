import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "@/groups/application/load-group";
import { RequestError } from "@/shared/kernel/request-error";
import type { NotificationPreferences } from "@/people/domain/notification-preferences";
import type { Me } from "@/people/domain/person";
import { decodeMe } from "@/people/infrastructure/profile-wire";
import { rollbackAndReconcile } from "@/shared/backend/rollback";
import { useAppStore } from "@/store/app-store";
import { currentSession } from "@/shared/backend/session";

let savesSent = 0;
let newestSaveApplied = 0;

export async function updateProfile(input: {
  name?: string;
  handle?: string;
  notificationPreferences?: NotificationPreferences;
}): Promise<Me> {
  const priorMe = useAppStore.getState().me;
  if (!priorMe) throw new RequestError("unauthenticated");
  const session = currentSession();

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
  savesSent += 1;
  const save = savesSent;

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
    if (!session.isCurrent() || save < newestSaveApplied) return me;
    newestSaveApplied = save;
    useAppStore.getState().patch(() => ({ me }));
    return me;
  } catch (error) {
    if (!session.isCurrent()) throw error;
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
      loadGroup,
    );
  }
}
