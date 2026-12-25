import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "@/groups/application/load-group";
import { RequestError } from "@/shared/kernel/request-error";
import type { NotificationPreferences } from "@/people/domain/notification-preferences";
import type { Me } from "@/people/domain/person";
import { decodeMe } from "@/people/infrastructure/profile-wire";
import { rollbackAndReconcile } from "@/shared/backend/rollback";
import { useAppStore } from "@/store/app-store";
import { currentSession } from "@/shared/backend/session";

let savesAsked = 0;
let lastSave: Promise<Me> | null = null;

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
  savesAsked += 1;
  const save = savesAsked;
  const send = () => {
    session.assertCurrent();
    return rpc(
      "update_profile",
      {
        p_name: input.name,
        p_handle: input.handle,
        p_notification_preferences: input.notificationPreferences,
      },
      decodeMe,
    );
  };
  const request = lastSave ? lastSave.then(send, send) : send();
  lastSave = request;

  try {
    const me = await request;
    if (!session.isCurrent() || save !== savesAsked) return me;
    useAppStore.getState().patch(() => ({ me }));
    return me;
  } catch (error) {
    if (!session.isCurrent()) throw error;
    return rollbackAndReconcile(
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
  } finally {
    if (lastSave === request) lastSave = null;
  }
}
