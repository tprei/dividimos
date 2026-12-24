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
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { staggerContainer, staggerItem } from "@/shared/ui/animations";

type Props = {
  showFirstUseCard: boolean;
  debts: DebtRow[];
  names: Map<string, string>;
  onSelect: DebtRowButtonProps["onSelect"];
};

export function DashboardDebtLists({ showFirstUseCard, debts, names, onSelect }: Props) {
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
      {debts.length > 0 && (
        <section>
          <SectionHeading title="Pra acertar" count={debts.length} />
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="visible"
            className="divide-y divide-border overflow-hidden rounded-2xl border bg-card"
          >
            {debts.map((row, index) => (
              <motion.div
                key={`${row.groupId}-${row.counterpartyId}-${row.direction}`}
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
    </div>
  );
}
