"use client";

import { Check } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { BillHead } from "@/expenses/ui/wizard/bill-head";
import type { SavedBill, SavedGuest } from "@/expenses/ui/wizard/use-wizard-submit";
import { WhatsAppGlyph } from "@/expenses/ui/wizard/whatsapp-glyph";
import { WizardFrame } from "@/expenses/ui/wizard/wizard-frame";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { fade, popIn } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";

export interface SavedBillLinks {
  /** The id each guest got in the saved bill, which also gives them their color. Empty while it loads. */
  guestIds: ReadonlyMap<number, string>;
  /** The guest whose link was asked for while the bill is still loading. */
  pendingIndex: number | null;
  /** Null while the links can be made. */
  loadError: string | null;
  onRetry: () => void;
  onSend: (guest: SavedGuest) => void;
  onStartAnother: () => void;
}

export interface SavedBillViewProps {
  bill: SavedBill;
  isEditing: boolean;
  /** Null when nobody needs a link: the bill's own page is already on its way. */
  links: SavedBillLinks | null;
  onClose: () => void;
}

/** After saving: each guest and their part, with the link that lets them see it. */
export function SavedBillView({ bill, isEditing, links, onClose }: SavedBillViewProps) {
  const reducedMotion = useReducedMotion();
  return (
    <WizardFrame header={{ title: isEditing ? "Editar conta" : "Nova conta", onClose }} question="saved">
      <div className="space-y-3">
        <motion.div
          role="status"
          variants={reducedMotion ? fade : popIn}
          initial="hidden"
          animate="visible"
          className="flex flex-col items-center gap-4 pt-6 pb-4 compact:pt-0 compact:pb-1"
        >
          <span className="flex size-16 items-center justify-center rounded-full bg-success/15 text-success-text">
            <Check aria-hidden="true" className="size-7" strokeWidth={2.5} />
          </span>
          <h2 className="text-xl leading-7 font-bold">Conta salva</h2>
        </motion.div>
        <SectionCard className="gradient-mesh">
          <BillHead title={bill.title} occurredOn={bill.occurredOn} totalCents={bill.totalCents} />
        </SectionCard>
        {links && <GuestLinks guests={bill.guests} {...links} />}
      </div>
    </WizardFrame>
  );
}

function GuestLinks({
  guests,
  guestIds,
  pendingIndex,
  loadError,
  onRetry,
  onSend,
  onStartAnother,
}: SavedBillLinks & { guests: SavedGuest[] }) {
  return (
    <>
      <ul aria-label="Convidados" className="space-y-2">
        {guests.map((guest) => (
          <li
            key={guest.participantIndex}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card p-3"
          >
            <GuestAvatar id={guestIds.get(guest.participantIndex) ?? guest.draftId} name={guest.name} />
            <p className="min-w-0 flex-1 basis-24">
              <span className="block text-base leading-5 font-semibold wrap-break-word">{guest.name}</span>
              <span className="text-sm leading-5 text-muted-foreground">
                parte de <Money cents={guest.shareCents} size="sm" className="text-foreground" />
              </span>
            </p>
            <Button
              type="button"
              variant="whatsapp"
              aria-label={`Mandar link pra ${guest.name}`}
              className="h-auto min-h-11 whitespace-normal large-text:grow"
              pending={pendingIndex === guest.participantIndex}
              pendingLabel="Preparando…"
              disabled={loadError !== null}
              onClick={() => onSend(guest)}
            >
              <WhatsAppGlyph className="size-5" />
              Mandar link
            </Button>
          </li>
        ))}
      </ul>
      {loadError !== null && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1">
          <p role="alert" className="min-w-0 flex-1 basis-40 text-sm text-destructive-text">
            {loadError}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      )}
      <Button type="button" variant="outline" className="w-full text-base" onClick={onStartAnother}>
        Começar outra
      </Button>
    </>
  );
}
