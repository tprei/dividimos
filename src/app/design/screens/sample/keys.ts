import { recordEpochKey } from "@/keys/application/epoch-keys";
import { keySession } from "@/keys/application/key-session";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { marina } from "./people";

export function answerGroupKey(groupId: string): void {
  const session = currentSession();
  const opened = recordEpochKey(groupId, 1, session, new Uint8Array(32));
  keySession.currentEpochs.set(groupId, 1);
  keySession.keyringFlight = { session, queued: false, run: opened.then(() => undefined) };
}

export function answerKeyChecks(answer: Promise<void>): void {
  const hold = () => {
    keySession.ensuring.set(`${currentSession().id}:${marina.id}`, answer);
  };
  hold();
  onSessionChange(hold);
}
