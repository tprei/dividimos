import { motion, useReducedMotion } from "framer-motion";
import type { RefObject } from "react";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { springs } from "@/shared/ui/animations";
import { PullScale } from "@/shared/ui/pull-reveal";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { personHeroLayoutId } from "@/shell/ui/person-page/person-profile-view";

type ConversationHeaderProps = {
  counterparty: Person;
  departed: boolean;
  avatarButtonRef: RefObject<HTMLButtonElement | null>;
  onShowProfile: () => void;
};

export function ConversationHeader({ counterparty, departed, avatarButtonRef, onShowProfile }: ConversationHeaderProps) {
  const reduced = useReducedMotion() ?? false;
  const openProfile = () => {
    haptics.tap();
    onShowProfile();
  };
  return (
      <ScreenHeader
        back
        title={counterparty.name}
        subtitle={departed ? undefined : `@${counterparty.handle}`}
        leading={
          <button
            type="button"
            ref={avatarButtonRef}
            aria-label={`Ver perfil de ${counterparty.name}`}
            onClick={openProfile}
            className="flex size-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <motion.span
              layoutId={reduced ? undefined : personHeroLayoutId(counterparty.id)}
              transition={springs.reveal}
              className="block avatar-circle"
            >
              <PullScale>
                <UserAvatar id={counterparty.id} name={counterparty.name} avatarUrl={counterparty.avatarUrl} size="sm" />
              </PullScale>
            </motion.span>
          </button>
        }
        onTitleClick={openProfile}
        titleClickLabel={`Ver perfil de ${counterparty.name}`}
      />
  );
}
