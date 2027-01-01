"use client";

import { Users2 } from "lucide-react";
import { useState } from "react";
import { GuestPayerNotice, PayerSplit } from "@/expenses/ui/division/payer-split";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { CheckLine } from "@/expenses/ui/wizard/check-line";
import { payerSplitProps } from "@/expenses/ui/wizard/payer-split-props";
import { eachPart } from "@/expenses/ui/wizard/share-text";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import { formatBRL } from "@/shared/kernel/cents";
import { namesInLine } from "@/people/domain/display-name";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { AddPersonTile, PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";

export interface PayerLineProps {
  form: Pick<BillForm, "payers" | "people">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** "Pagou": one tap picks who paid, and the last tile opens the ways of paying together. */
export function PayerLine({ form, open, onOpenChange }: PayerLineProps) {
  const { payers, people } = form;
  const { draft, centsById } = payers;
  const candidates = people.splitPeople.filter((person) => people.participantIds.includes(person.id));
  const paying = candidates.filter((person) => draft.included.includes(person.id));
  const paidTogether = paying.length > 1 || draft.mode !== "equal";
  const [together, setTogether] = useState(false);
  const canChange = payers.soleId === null;
  return (
    <CheckLine
      label="Pagou"
      leading={paying.length > 1 ? <AvatarStack people={paying} size="sm" /> : <PayerAvatar payer={paying[0]} />}
      value={paying.length === 0 ? "Ninguém ainda" : namesInLine(paying.map((person) => person.label))}
      note={payerNote(paying, draft.mode === "equal", centsById)}
      action={canChange ? "Trocar" : null}
      open={open && canChange}
      onAct={() => {
        setTogether(false);
        onOpenChange(!open);
      }}
    >
      {paidTogether || together ? (
        <PayerSplit {...payerSplitProps(payers, candidates)} hasGuests={people.hasGuests} />
      ) : (
        <div className="space-y-2">
          <PersonTileGrid
            label="Quem pagou"
            size="sm"
            words={[...candidates.map((person) => person.label), "Mais", "gente"]}
          >
            {candidates.map((person) => (
              <PersonTile
                key={person.id}
                {...person}
                size="sm"
                selected={draft.included.includes(person.id)}
                onPress={() => {
                  payers.only(person.id);
                  onOpenChange(false);
                }}
              />
            ))}
            <AddPersonTile
              label="Mais gente"
              actionLabel="Mais de uma pessoa pagou"
              size="sm"
              icon={<Users2 aria-hidden="true" />}
              onPress={() => setTogether(true)}
            />
          </PersonTileGrid>
          {people.hasGuests && <GuestPayerNotice />}
        </div>
      )}
    </CheckLine>
  );
}

function payerNote(
  paying: readonly SplitPerson[],
  equally: boolean,
  centsById: Readonly<Record<string, number>>,
): string | null {
  if (paying.length < 2) return null;
  if (equally)
    return eachPart(
      paying.map((person) => person.id),
      centsById,
    );
  const amounts = paying.map((person) => `${person.label} ${formatBRL(centsById[person.id] ?? 0)}`);
  return namesInLine(amounts, amounts.length);
}

function PayerAvatar({ payer }: { payer: SplitPerson | undefined }) {
  if (!payer) return null;
  if (payer.isGuest) return <GuestAvatar id={payer.id} name={payer.name} size="sm" />;
  return <UserAvatar id={payer.id} name={payer.name} avatarUrl={payer.avatarUrl} size="sm" />;
}
