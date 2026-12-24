"use client";

import { Users } from "lucide-react";
import Link from "next/link";
import { motion } from "framer-motion";
import type { DebtRow } from "@/groups/domain/debts";
import {
  DebtRowButton,
  type DebtRowButtonProps,
} from "@/settlements/ui/balances/debt-row";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { staggerContainer, staggerItem } from "@/shared/ui/animations";
import type { selectHomeMode } from "@/shell/ui/home/home-selectors";

type Props = {
  showFirstUseCard: boolean;
  homeMode: ReturnType<typeof selectHomeMode>;
  owes: DebtRow[];
  owed: DebtRow[];
  owesTotal: number;
  owedTotal: number;
  names: Map<string, string>;
  onSelect: DebtRowButtonProps["onSelect"];
};

export function DashboardDebtLists({
  showFirstUseCard,
  homeMode,
  owes,
  owed,
  owesTotal,
  owedTotal,
  names,
  onSelect,
}: Props) {
  return (
    <div className="space-y-6 empty:hidden" data-tour="debt-lists">
      {showFirstUseCard && (
        <SectionCard className="space-y-3 p-5 text-center">
          <Users
            className="mx-auto size-6 text-muted-foreground"
            aria-hidden="true"
          />
          <h2 className="text-base font-semibold">
            As contas começam em grupo
          </h2>
          <Button
            nativeButton={false}
            role="link"
            render={<Link href="/app/groups" />}
          >
            Criar ou entrar num grupo
          </Button>
        </SectionCard>
      )}
      {homeMode === "outstanding" && (
        <>
          {owes.length > 0 && (
            <section>
              <SectionHeading
                title="A pagar"
                trailing={<Money cents={owesTotal} tone="negative" />}
              />
              <motion.div
                variants={staggerContainer}
                initial="hidden"
                animate="visible"
                className="divide-y divide-border overflow-hidden rounded-2xl border bg-card"
              >
                {owes.map((row, index) => (
                  <motion.div
                    key={`${row.groupId}-${row.counterpartyId}`}
                    variants={index < 6 ? staggerItem : undefined}
                  >
                    <DebtRowButton
                      row={row}
                      displayName={names.get(row.counterpartyId)}
                      onSelect={onSelect}
                    />
                  </motion.div>
                ))}
              </motion.div>
            </section>
          )}

          {owed.length > 0 && (
            <section>
              <SectionHeading
                title="A receber"
                trailing={<Money cents={owedTotal} tone="positive" />}
              />
              <motion.div
                variants={staggerContainer}
                initial="hidden"
                animate="visible"
                className="divide-y divide-border overflow-hidden rounded-2xl border bg-card"
              >
                {owed.map((row, index) => (
                  <motion.div
                    key={`${row.groupId}-${row.counterpartyId}`}
                    variants={
                      index + owes.length < 6 ? staggerItem : undefined
                    }
                  >
                    <DebtRowButton
                      row={row}
                      displayName={names.get(row.counterpartyId)}
                      onSelect={onSelect}
                    />
                  </motion.div>
                ))}
              </motion.div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
