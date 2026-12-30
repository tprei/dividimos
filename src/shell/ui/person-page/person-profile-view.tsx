"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { JSX } from "react";
import { UnblockPersonButton } from "@/account/ui/profile/unblock-person-button";
import { useUserBlock } from "@/account/ui/profile/use-user-block";
import type { RecentExpenseItem } from "@/expenses/application/expense-rows";
import type { StartingAction } from "@/expenses/ui/wizard/use-start-expense-with-person";
import type { DebtRow } from "@/groups/domain/debts";
import type { MoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { firstNameOf } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { useDebtPayment } from "@/settlements/ui/pay/use-debt-payment";
import { springs } from "@/shared/ui/animations";
import { PersonActions } from "@/shell/ui/person-page/person-actions";
import { PersonBalanceCard } from "@/shell/ui/person-page/person-balance-card";
import { PersonBillsSection } from "@/shell/ui/person-page/person-bills-section";
import { PersonGroupsSection } from "@/shell/ui/person-page/person-groups-section";
import { PersonHero } from "@/shell/ui/person-page/person-hero";
import { PersonInviteSection } from "@/shell/ui/person-page/person-invite-section";
import { PersonMenu } from "@/shell/ui/person-page/person-menu";
import type { PersonGroupRow } from "@/shell/ui/person-page/person-rows";
import { SpendingSection, type SharedSpendingView } from "@/shell/ui/person-page/person-spending-section";

export interface PersonProfileViewProps {
  person: Person;
  meId: string;
  /** Covers only the groups already read; shown once `balanceRead` is ready. */
  balance: { netCents: number; rows: DebtRow[] };
  balanceRead: MoneyRead;
  balanceRetrying: boolean;
  onRetryBalance: () => void;
  nothingShared: boolean;
  groupRows: PersonGroupRow[];
  lastBills: RecentExpenseItem[] | null;
  spending: SharedSpendingView;
  onRetrySpending: () => void;
  invitableGroups: GroupSnapshot[];
  conversation: GroupSnapshot | null;
  starting: StartingAction | null;
  onSplit: () => void;
  onMessage: () => void;
  onBack: () => void;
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
 * between you, the groups you share and what you split last. Reveals through
 * the `hidden`/`visible` variants of the view layer that hosts it.
 */
export function PersonProfileView({
  person,
  meId,
  balance,
  balanceRead,
  balanceRetrying,
  onRetryBalance,
  nothingShared,
  groupRows,
  lastBills,
  spending,
  onRetrySpending,
  invitableGroups,
  conversation,
  starting,
  onSplit,
  onMessage,
  onBack,
  heroLayoutId,
}: PersonProfileViewProps): JSX.Element {
  const reduced = useReducedMotion() ?? false;
  const displayName = person.name.trim() || `@${person.handle}`;
  const firstName = firstNameOf(person.name) || `@${person.handle}`;
  const block = useUserBlock(person);
  const payment = useDebtPayment({
    meId,
    debts: balance.rows,
    ready: balanceRead === "ready",
    by: "group",
    title: `Acertar com ${firstName}`,
  });

  const actions = block.blocked ? (
    <UnblockPersonButton block={block} />
  ) : (
    <PersonActions
      layout={nothingShared ? "lead" : "pair"}
      starting={starting}
      onSplit={onSplit}
      onMessage={onMessage}
    />
  );

  return (
    <div className="mx-auto max-w-lg pb-6 md:max-w-2xl md:px-4 md:pt-4">
      <PersonHero
        person={person}
        displayName={displayName}
        tall={nothingShared}
        onBack={onBack}
        layoutId={heroLayoutId}
        menu={<PersonMenu person={person} meId={meId} conversation={conversation} block={block} />}
      />

      <motion.div variants={reduced ? bodyReducedVariants : bodyVariants} className="space-y-6 px-4 pt-4 md:px-0">
        {nothingShared ? (
          <div className="space-y-4">
            <p className="text-center text-base text-muted-foreground">Vocês ainda não dividiram nada.</p>
            {actions}
          </div>
        ) : (
          <div className="space-y-3">
            <PersonBalanceCard
              personName={displayName}
              firstName={firstName}
              read={balanceRead}
              debts={balance.rows}
              retrying={balanceRetrying}
              onRetry={onRetryBalance}
              onSettle={payment.available ? payment.start : undefined}
            />
            {actions}
          </div>
        )}
        {groupRows.length > 0 && <PersonGroupsSection rows={groupRows} />}
        {nothingShared && !block.blocked && invitableGroups.length > 0 && (
          <PersonInviteSection person={person} displayName={displayName} groups={invitableGroups} />
        )}
        {!nothingShared && (lastBills === null || lastBills.length > 0) && <PersonBillsSection bills={lastBills} />}
        {!nothingShared && <SpendingSection firstName={firstName} spending={spending} onRetry={onRetrySpending} />}
      </motion.div>
      {payment.surfaces}
      {block.confirmation}
    </div>
  );
}
