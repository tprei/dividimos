import Link from "next/link";
import { notFound } from "next/navigation";
import { Bot, UserCircle } from "lucide-react";
import { createClient } from "@/shared/backend/supabase-server";
import { lookupProfile } from "@/people/server/find-person";
import { AppError } from "@/shared/backend/api-error";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Chip } from "@/shared/ui/chip";
import { buttonVariants } from "@/shared/ui/button-variants";
import { SendMessageButton, SplitBillButton } from "@/account/ui/profile/profile-actions";
import { ReportContentAction } from "@/conversations/ui/report/report-content-action";
import { UserBlockAction } from "@/account/ui/profile/user-block-action";
import type { UserProfileWithKey } from "@/people/domain/account-key";

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const normalizedHandle = handle.toLowerCase().trim();

  let profile: UserProfileWithKey | null = null;
  let anonymous = false;
  let unavailable = false;
  try {
    profile = await lookupProfile(normalizedHandle);
  } catch (error) {
    if (error instanceof AppError && error.code === "AUTH_UNAUTHORIZED") {
      anonymous = true;
    } else if (error instanceof AppError && error.code === "USER_INVALID_HANDLE") {
      notFound();
    } else {
      unavailable = true;
    }
  }

  if (unavailable) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center px-4">
        <div className="w-full max-w-sm space-y-4 text-center">
          <div className="rounded-full bg-card p-1 shadow-lg w-fit mx-auto">
            <UserAvatar
              id={normalizedHandle}
              name={normalizedHandle}
              avatarUrl={null}
              size="lg"
              className="h-24 w-24 text-2xl"
            />
          </div>
          <h1 className="text-xl font-semibold">@{normalizedHandle}</h1>
          <div className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <UserCircle className="h-4 w-4" />
              <span>Perfil temporariamente indisponível. Tente de novo em instantes.</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (anonymous) {
    return (
      <div className="flex min-h-[80svh] items-center justify-center px-4 py-6">
        <div className="w-full max-w-sm space-y-6 rounded-2xl border border-border bg-card p-6">
          <div className="flex flex-col items-center text-center">
            <div className="rounded-full bg-card p-1 shadow-lg">
              <UserAvatar
                id={normalizedHandle}
                name={normalizedHandle}
                avatarUrl={null}
                size="lg"
                className="h-24 w-24 text-2xl"
              />
            </div>
            <h1 className="mt-4 text-2xl font-bold">@{normalizedHandle}</h1>
          </div>


          <div className="space-y-3">
            <Link
              href={`/auth?next=${encodeURIComponent(`/u/${normalizedHandle}`)}`}
              className={buttonVariants({ size: "lg", className: "w-full" })}
            >
              Entrar no Dividimos
            </Link>
            <p className="text-center text-xs text-muted-foreground">
              Entre para conversar e dividir contas com @{normalizedHandle}.
            </p>
          </div>
        </div>
      </div>
    );
  }


  if (!profile) notFound();

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const callerId = claimsData?.claims?.sub ?? null;

  const isSelf = callerId === profile.id;
  return (
    <div className="flex min-h-[80svh] items-center justify-center px-4 py-6">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border border-border bg-card p-6">
        <div className="flex flex-col items-center text-center">
          <div className="rounded-full bg-card p-1 shadow-lg">
            <UserAvatar
              name={profile.name || normalizedHandle}
              id={profile.id}
              avatarUrl={profile.avatarUrl ?? null}
              size="lg"
              className="h-24 w-24 text-2xl"
              isBot={profile.isBot}
            />
          </div>

          <h1 className="mt-4 max-w-full break-words text-2xl font-bold">{profile.name || `@${profile.handle}`}</h1>
          <p className="max-w-full break-words text-sm text-muted-foreground">@{profile.handle}</p>
          {profile.isBot && (
            <Chip tone="primary" className="mt-2">
              <Bot />
              Bot verificado
            </Chip>
          )}
        </div>


        {!callerId && (
          <div className="space-y-3">
            <Link
              href={`/auth?next=${encodeURIComponent(`/u/${profile.handle}`)}`}
              className={buttonVariants({ size: "lg", className: "w-full" })}
            >
              Criar conta
            </Link>
            <p className="text-center text-xs text-muted-foreground">
              Crie sua conta para dividir contas com {profile.name || `@${profile.handle}`}
            </p>
          </div>
        )}

        {callerId && !isSelf && (
          <>
            <SplitBillButton targetUserId={profile.id} targetKey={profile.key} />
            <SendMessageButton targetUserId={profile.id} targetKey={profile.key} />
            <ReportContentAction
              key={`${callerId}:${profile.id}`}
              subject={profile}
              messageId={null}
              evidence={null}
              presentation="profile"
            />
            <UserBlockAction key={`${callerId}:${profile.id}:block`} target={profile} />
          </>
        )}

        {isSelf && (
          <Link
            href="/app/profile"
            className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}
          >
            Ir para meu perfil
          </Link>
        )}
      </div>
    </div>
  );
}
