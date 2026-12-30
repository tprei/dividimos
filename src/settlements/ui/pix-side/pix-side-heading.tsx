import { ArrowRight } from "lucide-react";
import type { RefObject } from "react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { cn } from "@/shared/ui/cn";
import { DialogTitle } from "@/shared/ui/dialog";
import { PIX_SIDE_COPY } from "./pix-side-copy";
import styles from "./pix-side.module.css";

export interface PixSidePerson {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface PixSideHeadingProps {
  mode: PaymentMode;
  me: PixSidePerson;
  other: PixSidePerson & { guest: boolean };
  titleRef: RefObject<HTMLHeadingElement | null>;
}

/** Says in the person's own words what is about to be registered. The money always moves from left to right. */
export function PixSideHeading({ mode, me, other, titleRef }: PixSideHeadingProps) {
  const mine = <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="md" />;
  const theirs = other.guest ? (
    <GuestAvatar id={other.id} name={other.name} />
  ) : (
    <UserAvatar id={other.id} name={other.name} avatarUrl={other.avatarUrl} size="md" />
  );
  const { title, link } = PIX_SIDE_COPY[mode];
  return (
    <div
      className={cn(
        "shrink-0 border-b px-4 pt-4 pb-3.5 compact:pt-3 compact:pb-2.5",
        styles[mode],
        styles.tint,
        styles.line,
      )}
    >
      <div className="flex items-center gap-2 compact:hidden">
        {mode === "pay" ? mine : theirs}
        <ArrowRight aria-hidden="true" className={cn("size-4.5 shrink-0", styles.ink)} />
        {mode === "pay" ? theirs : mine}
      </div>
      <DialogTitle
        ref={titleRef}
        tabIndex={-1}
        className="mt-2.5 text-xl leading-7 font-bold text-balance wrap-break-word outline-none compact:mt-0 compact:pr-8 compact:text-base compact:leading-6"
      >
        {title} {link} {other.name}
      </DialogTitle>
    </div>
  );
}
