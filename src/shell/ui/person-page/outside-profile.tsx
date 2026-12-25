import Link from "next/link";
import { UserAvatar } from "@/people/ui/user-avatar";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { InvitePage } from "@/shared/ui/invite-page";
import { InviteFace, InviteScreen } from "@/shared/ui/invite-screen";

export type OutsideProfileProps = {
  person: { id: string; name: string; avatarUrl: string | null; isBot: boolean };
  title: string;
  from: string;
  action: { href: string; label: string };
  about: boolean;
};

/** A person's page for someone who is not looking at it from inside the app. */
export function OutsideProfile({ person, title, from, action, about }: OutsideProfileProps) {
  return (
    <InvitePage>
      <InviteScreen
        face={<InviteFace><UserAvatar {...person} className="size-22 text-3xl" /></InviteFace>}
        title={title}
        from={from}
        actions={<Link href={action.href} className={cn(buttonVariants({ size: "lg" }))}>{action.label}</Link>}
        about={about}
      />
    </InvitePage>
  );
}
