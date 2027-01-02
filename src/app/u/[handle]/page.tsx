import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/shared/backend/supabase-server";
import { lookupProfile } from "@/people/server/find-person";
import { AppError } from "@/shared/backend/api-error";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import { isValidHandle } from "@/people/domain/handle";
import { AppShell } from "@/shell/ui/frame/app-shell";
import { OutsideProfile } from "@/shell/ui/person-page/outside-profile";
import { PublicPerson } from "@/shell/ui/person-page/public-person";

interface PublicProfilePageProps {
  params: Promise<{ handle: string }>;
}

/** Names whoever the link names without looking them up, so the card never says whether they exist. */
export async function generateMetadata({ params }: PublicProfilePageProps): Promise<Metadata> {
  const handle = (await params).handle.toLowerCase().trim();
  if (!isValidHandle(handle)) return { robots: { index: false } };
  return {
    robots: { index: false },
    title: { absolute: `@${handle} no Dividimos` },
    description: "Pra conversar e rachar as contas.",
  };
}

export default async function PublicProfilePage({ params }: PublicProfilePageProps) {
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
          signedIn={false}
        />
      );
    }
    return (
      <OutsideProfile
        person={stranger}
        title={`@${normalizedHandle}`}
        from="Esse perfil está indisponível agora."
        action={{ href: `/u/${normalizedHandle}`, label: "Tentar de novo" }}
        signedIn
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
        signedIn
      />
    );
  }
  return <OutsideProfile person={person} title={name} from={`@${profile.handle}`} action={signIn} signedIn={false} />;
}
