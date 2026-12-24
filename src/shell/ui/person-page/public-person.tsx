"use client";

import "@/account/application/connect-contexts";
import { motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { UnblockPersonButton } from "@/account/ui/profile/unblock-person-button";
import { useUserBlock } from "@/account/ui/profile/use-user-block";
import { useStartExpenseWithPerson } from "@/expenses/ui/wizard/use-start-expense-with-person";
import { rememberContactKey } from "@/keys/application/trusted-keys";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import { currentSession } from "@/shared/backend/session";
import { PersonActions } from "@/shell/ui/person-page/person-actions";
import { PersonHero } from "@/shell/ui/person-page/person-hero";
import { PersonMenu } from "@/shell/ui/person-page/person-menu";

export interface PublicPersonProps {
  profile: UserProfileWithKey;
  meId: string;
}

export function PublicPerson({ profile, meId }: PublicPersonProps) {
  const router = useRouter();
  const { startBill, openConversation, starting } = useStartExpenseWithPerson();
  const block = useUserBlock(profile);
  const start = (action: (userId: string) => Promise<void>) => () => {
    rememberContactKey(profile.id, profile.key, currentSession());
    void action(profile.id);
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <motion.div initial={false} animate="visible" className="mx-auto max-w-lg pb-6 md:max-w-2xl md:px-4 md:pt-4">
        <PersonHero
          person={profile}
          displayName={profile.name.trim() || `@${profile.handle}`}
          tall
          onBack={() => router.push("/app")}
          menu={<PersonMenu person={profile} meId={meId} conversation={null} block={block} />}
        />
        <div className="px-4 pt-6 md:px-0">
          {block.blocked ? (
            <UnblockPersonButton block={block} />
          ) : (
            <PersonActions
              layout="lead"
              starting={starting}
              onSplit={start(startBill)}
              onMessage={start(openConversation)}
            />
          )}
        </div>
      </motion.div>
      {block.confirmation}
    </main>
  );
}
