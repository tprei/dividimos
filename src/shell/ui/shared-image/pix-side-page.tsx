"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { motion } from "framer-motion";
import { useState } from "react";
import { beginGroupPayment } from "@/conversations/ui/thread/use-group-payment";
import type { Me } from "@/people/domain/person";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import type { GroupPaymentPerson } from "@/settlements/ui/pay/group-register-payment-sheet";
import { PIX_SIDE_COPY } from "@/settlements/ui/pix-side/pix-side-copy";
import tones from "@/settlements/ui/pix-side/pix-side.module.css";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { PixCheck } from "./pix-check";
import { PixPeopleList } from "./pix-people";
import { PixSideArt } from "./pix-side-art";
import { ShareHeader } from "./share-header";
import type { ShareStep } from "./use-share-step";
import { usePixPeople } from "./use-pix-people";

interface Checked {
  groupId: string;
  person: GroupPaymentPerson & { handle: string };
  guest: boolean;
}

export interface PixSidePageProps extends NonNullable<ShareStep> {
  me: Me;
  proofUrl: string;
  onSwap: (mode: PaymentMode) => void;
  onSomeoneElse: () => void;
  onBack: () => void;
  onRegistered: () => void;
  onClose: () => void;
}

/** Only the side that was picked, so there is nobody from the other one to tap by mistake. */
export function PixSidePage({
  mode,
  someoneElse,
  me,
  proofUrl,
  onSwap,
  onSomeoneElse,
  onBack,
  onRegistered,
  onClose,
}: PixSidePageProps) {
  const [checked, setChecked] = useState<Checked | null>(null);
  const [registered, setRegistered] = useState(false);
  const people = usePixPeople(mode, me.id);
  const paid = mode === "pay";
  const { title, link } = PIX_SIDE_COPY[mode];

  function check(next: Checked) {
    haptics.selectionChanged();
    beginGroupPayment(me.id, next.groupId);
    setChecked(next);
  }

  return (
    <div className="flex min-h-full flex-col">
      <ShareHeader title="Comprovante de transferência" onBack={onBack} onClose={onClose} />
      <div className={cn("flex items-center justify-between gap-2 px-4 pt-5", !paid && "flex-row-reverse")}>
        <h2
          data-question
          tabIndex={-1}
          className={cn("text-2xl leading-8 font-bold tracking-tight outline-none", !paid && "text-right")}
        >
          {title} <span className="block">{link}…</span>
        </h2>
        <motion.span layoutId={`pix-art-${mode}`} className="shrink-0">
          <PixSideArt mode={mode} />
        </motion.span>
      </div>
      <div className="mt-5 mb-8 px-4">
        <PixPeopleList
          mode={mode}
          people={people}
          someoneElse={someoneElse}
          onSomeoneElse={onSomeoneElse}
          onDebt={(debt) =>
            check({
              groupId: debt.groupId,
              person: {
                id: debt.counterpartyId,
                name: people.names.get(debt.counterpartyId) ?? debt.counterpartyName,
                avatarUrl: debt.counterpartyAvatarUrl,
                handle: debt.counterpartyHandle ?? "",
              },
              guest: debt.counterpartyKind === "guest",
            })
          }
          onOther={({ groupId, person }) => check({ groupId, person, guest: false })}
        />
      </div>
      <SwapSide mode={paid ? "collect" : "pay"} onSwap={onSwap} />
      {checked && (
        <PixCheck
          mode={mode}
          me={me}
          groupId={checked.groupId}
          person={{ ...checked.person, ...people.openWith(checked.groupId, checked.person.id) }}
          guest={checked.guest}
          proofUrl={proofUrl}
          onRegistered={() => {
            setRegistered(true);
            onRegistered();
          }}
          onClose={() => {
            if (registered) onClose();
            else setChecked(null);
          }}
        />
      )}
    </div>
  );
}

/** The way out of a mis-tap. It sits on the side it leads to. */
function SwapSide({ mode, onSwap }: { mode: PaymentMode; onSwap: (mode: PaymentMode) => void }) {
  const toPaid = mode === "pay";
  return (
    <div className={cn("mt-auto flex px-4 pb-[max(2rem,env(safe-area-inset-bottom))]", toPaid && "justify-end")}>
      <Button variant="outline" size="lg" className="bg-card" onClick={() => onSwap(mode)}>
        {!toPaid && <ChevronLeft aria-hidden="true" className={cn("-ml-1", tones.collect, tones.ink)} />}
        Não, {PIX_SIDE_COPY[mode].title.toLowerCase()}
        {toPaid && <ChevronRight aria-hidden="true" className={cn("-mr-1", tones.pay, tones.ink)} />}
      </Button>
    </div>
  );
}
