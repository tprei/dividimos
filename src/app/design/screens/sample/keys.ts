import { keySession } from "@/keys/application/key-session";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { marina } from "./people";

export function answerGroupKey(groupId: string): void {
  keySession.currentEpochs.set(groupId, 1);
  keySession.epochKeyCache.set(`${groupId}:1`, { session: currentSession(), key: null, previewKey: null });
}

export function answerKeyChecks(answer: Promise<void>): void {
  const hold = () => {
    keySession.ensuring.set(`${currentSession().id}:${marina.id}`, answer);
  };
  hold();
  onSessionChange(hold);
}
