import { keySession } from "@/keys/application/key-session";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { marina } from "./people";

export function answerKeyChecks(answer: Promise<void>): void {
  const hold = () => {
    keySession.ensuring.set(`${currentSession().id}:${marina.id}`, answer);
  };
  hold();
  onSessionChange(hold);
}
