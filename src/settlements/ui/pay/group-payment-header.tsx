import type { RefObject } from "react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { PixSideHeading } from "@/settlements/ui/pix-side/pix-side-heading";
import { DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import type { GroupPaymentProof } from "./group-register-payment-sheet";

interface GroupPaymentHeaderProps {
  titleRef: RefObject<HTMLHeadingElement | null>;
  /** Undefined while the sheet still asks who. */
  person: { id: string; avatarUrl?: string | null } | null | undefined;
  name: string;
  guest: boolean;
  proof: GroupPaymentProof | undefined;
  payerIsSelf: boolean;
}

export function GroupPaymentHeader({ titleRef, person, name, guest, proof, payerIsSelf }: GroupPaymentHeaderProps) {
  if (proof && person) {
    return (
      <PixSideHeading
        mode={payerIsSelf ? "pay" : "collect"}
        me={proof.me}
        other={{ id: person.id, name, avatarUrl: person.avatarUrl ?? null, guest }}
        titleRef={titleRef}
      />
    );
  }
  return (
    <DialogHeader className="shrink-0 flex-row items-center gap-3 px-4 pt-4 pb-1">
      {person &&
        (guest ? (
          <GuestAvatar id={person.id} name={name} />
        ) : (
          <UserAvatar id={person.id} name={name} avatarUrl={person.avatarUrl} size="md" />
        ))}
      <div className="min-w-0 flex-1">
        <DialogTitle ref={titleRef} tabIndex={-1} className="text-lg leading-6 outline-none">
          {guest ? "Registrar recebimento" : "Registrar pagamento"}
        </DialogTitle>
        {person && (
          <p className="truncate text-sm text-muted-foreground" title={name}>
            {name}
          </p>
        )}
      </div>
    </DialogHeader>
  );
}
