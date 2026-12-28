import { rememberTourFinished } from "@/account/infrastructure/onboarding-tour-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { rememberRoomGuide } from "@/rooms/infrastructure/room-guide-storage";
import { installSampleSession } from "@/shared/backend/sample-session";
import { useAppStore } from "@/store/app-store";
import { answerRequests } from "./isolate-frame";
import { everyGroup } from "./sample/groups";
import { answerKeyChecks } from "./sample/keys";
import { marina } from "./sample/people";
import type { RenderedScreen } from "./screen";

export function openScreen({ signedOut = false, state, answers, prepare }: RenderedScreen): void {
  if (answers) answerRequests(answers);
  installSampleSession(signedOut ? null : marina);
  rememberRoomGuide("host");
  if (!signedOut) {
    rememberTourFinished(marina.id);
    answerKeyChecks(Promise.withResolvers<void>().promise);
    useKeyStore.setState({ status: "ready", userId: marina.id });
    useAppStore.setState({
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: marina.id,
      me: marina,
      ...everyGroup,
    });
  }
  useAppStore.setState({ hydrated: true, ...state });
  prepare?.();
}
