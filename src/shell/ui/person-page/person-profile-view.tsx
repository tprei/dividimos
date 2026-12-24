"use client";

import { motion, useReducedMotion } from "framer-motion";
import { MessageSquare } from "lucide-react";
import type { JSX } from "react";
import { UserBlockAction } from "@/account/ui/profile/user-block-action";
import { ReportContentAction } from "@/conversations/ui/report/report-content-action";
import type { DebtRow } from "@/groups/domain/debts";
import type { MoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { SharedSpending } from "@/ledger/domain/spending";
import { firstNameOf } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { ConversationArchiveButton } from "@/shell/ui/person-page/conversation-archive-button";
import { springs } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { BalanceSection } from "@/shell/ui/person-page/person-balance-section";
import { CommonGroupsSection } from "@/shell/ui/person-page/person-common-groups-section";
import { PersonHero } from "@/shell/ui/person-page/person-hero";
import { SpendingSection } from "@/shell/ui/person-page/person-spending-section";

export type SharedSpendingView =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; spending: SharedSpending };

export interface PersonProfileViewProps {
  person: Person;
  meId: string;
  blocked: boolean;
  /** Covers only the groups already read; shown once `balanceRead` is ready. */
  balance: { netCents: number; rows: DebtRow[] };
  balanceRead: MoneyRead;
  balanceRetrying: boolean;
  onRetryBalance: () => void;
  sharedGroups: GroupSnapshot[];
  /** The direct conversation with this person, when one exists. */
  conversation: GroupSnapshot | null;
  spending: SharedSpendingView;
  onRetrySpending: () => void;
  onBack: () => void;
  onMessage: () => void;
  messagePending: boolean;
  heroLayoutId?: string;
}

export const personHeroLayoutId = (userId: string) => `person-hero-${userId}`;

const bodyVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0, transition: { ...springs.reveal, delay: 0.06 } },
};

const bodyReducedVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.12 } },
};

/**
 * Another person's face inside the app: who they are, where the money stands
 * between you, what you've split so far, and the groups you share. Reveals
 * through the `hidden`/`visible` variants of the view layer that hosts it.
 */
export function PersonProfileView({
  person,
  meId,
  blocked,
  balance,
  balanceRead,
  balanceRetrying,
  onRetryBalance,
  sharedGroups,
  conversation,
  spending,
  onRetrySpending,
  onBack,
  onMessage,
  messagePending,
  heroLayoutId,
}: PersonProfileViewProps): JSX.Element {
  const reduced = useReducedMotion() ?? false;
  const displayName = person.name.trim() || `@${person.handle}`;
  const firstName = firstNameOf(person.name) || `@${person.handle}`;

  return (
    <div className="mx-auto max-w-lg pb-6 md:max-w-2xl md:px-4 md:pt-4">
      <PersonHero person={person} displayName={displayName} onBack={onBack} layoutId={heroLayoutId} />

      <motion.div variants={reduced ? bodyReducedVariants : bodyVariants} className="px-4 md:px-0">
        {!blocked && (
          <Button
            size="lg"
            className="mt-6 w-full"
            pending={messagePending}
            pendingLabel="Mandando mensagem…"
            onClick={() => {
              haptics.tap();
              onMessage();
            }}
          >
            <MessageSquare className="size-4" aria-hidden="true" />
            Mandar mensagem
          </Button>
        )}

        <div className="mt-6 space-y-6">
          <BalanceSection
            firstName={firstName}
            read={balanceRead}
            balance={balance}
            sharedGroups={sharedGroups}
            retrying={balanceRetrying}
            onRetry={onRetryBalance}
          />
          <SpendingSection firstName={firstName} spending={spending} onRetry={onRetrySpending} />
          {sharedGroups.length > 0 && <CommonGroupsSection groups={sharedGroups} />}
          <div className="space-y-2">
            {conversation && <ConversationArchiveButton snapshot={conversation} meId={meId} />}
            <ReportContentAction
              key={`${meId}:${person.id}`}
              subject={person}
              messageId={null}
              evidence={null}
              presentation="profile"
            />
            <UserBlockAction key={`${meId}:${person.id}:block`} target={person} />
          </div>
        </div>
      </motion.div>
    </div>
  );
}
