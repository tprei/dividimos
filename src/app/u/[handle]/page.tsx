import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/shared/backend/supabase-server";
import { lookupProfile } from "@/people/server/find-person";
import { AppError } from "@/shared/backend/api-error";
import { UserAvatar } from "@/people/ui/user-avatar";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { InvitePage } from "@/shared/ui/invite-page";
import { InviteFace, InviteScreen } from "@/shared/ui/invite-screen";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import { AppShell } from "@/shell/ui/frame/app-shell";
import { PublicPerson } from "@/shell/ui/person-page/public-person";

type OutsideProfileProps = {
  person: { id: string; name: string; avatarUrl: string | null; isBot: boolean };
  title: string;
  from: string;
  action: { href: string; label: string };
  about: boolean;
};

/** A person's page for someone who is not looking at it from inside the app. */
function OutsideProfile({ person, title, from, action, about }: OutsideProfileProps) {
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

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const normalizedHandle = handle.toLowerCase().trim();
  const stranger = { id: normalizedHandle, name: normalizedHandle, avatarUrl: null, isBot: false };
  const signIn = { href: `/auth?next=${encodeURIComponent(`/u/${normalizedHandle}`)}`, label: "Entrar no Dividimos" };

  let profile: UserProfileWithKey | null = null;
  try {
    profile = await lookupProfile(normalizedHandle);
  } catch (error) {
    if (error instanceof AppError && error.code === "USER_INVALID_HANDLE") notFound();
    if (error instanceof AppError && error.code === "AUTH_UNAUTHORIZED") {
      return (
        <OutsideProfile
          person={stranger}
          title={`@${normalizedHandle}`}
          from="Entre pra conversar e dividir contas."
          action={signIn}
          about
        />
      );
    }
    return (
      <OutsideProfile
        person={stranger}
        title={`@${normalizedHandle}`}
        from="Esse perfil está indisponível agora."
        action={{ href: `/u/${normalizedHandle}`, label: "Tentar de novo" }}
        about
      />
    );
  }

  if (!profile) notFound();

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const callerId = claimsData?.claims?.sub ?? null;

  if (callerId && callerId !== profile.id) {
    return (
      <AppShell>
        <PublicPerson key={`${callerId}:${profile.id}`} profile={profile} />
      </AppShell>
    );
  }

  const name = profile.name || `@${profile.handle}`;
  const person = { id: profile.id, name, avatarUrl: profile.avatarUrl ?? null, isBot: profile.isBot };
  if (callerId) {
    return (
      <OutsideProfile
        person={person}
        title={name}
        from={`@${profile.handle}`}
        action={{ href: "/app/profile", label: "Abrir meu perfil" }}
        about={false}
      />
    );
  }
  return <OutsideProfile person={person} title={name} from={`@${profile.handle}`} action={signIn} about />;
}
