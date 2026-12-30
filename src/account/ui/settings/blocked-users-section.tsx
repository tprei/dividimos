"use client";

import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Skeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

export interface BlockedUsersSectionProps {
  users: readonly Person[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  busyUserId: string | null;
  onRetry: () => void;
  onUnblock: (user: Person) => void;
}

export function BlockedUsersSection({
  users,
  status,
  error,
  busyUserId,
  onRetry,
  onUnblock,
}: BlockedUsersSectionProps): React.JSX.Element {
  const loading = status === "idle" || status === "loading";
  return (
    <section aria-labelledby="blocked-users-heading">
      <SectionHeading id="blocked-users-heading" title="Pessoas bloqueadas" />
      <SectionCard aria-busy={loading}>
        {loading && (
          <div role="status" className="space-y-3 p-4">
            <p className="text-sm text-muted-foreground">Carregando pessoas bloqueadas...</p>
            {users.length === 0 && (
              <div className="flex items-center gap-3">
                <Skeleton className="size-11 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-4 w-24" />
                </div>
              </div>
            )}
          </div>
        )}
        {status === "error" && (
          <div className="space-y-3 p-4">
            <div role="alert" className="space-y-1 text-sm text-destructive-text">
              <p>Não deu para carregar as pessoas bloqueadas.</p>
              {error && <p>{error}</p>}
            </div>
            <Button variant="outline" size="lg" className="w-full" onClick={onRetry}>
              Tentar novamente
            </Button>
          </div>
        )}
        {status === "ready" && users.length === 0 && (
          <p className="flex min-h-14 items-center px-4 py-2 text-sm text-muted-foreground">
            Você não bloqueou ninguém.
          </p>
        )}
        {users.length > 0 && (
          <ul className="divide-y">
            {users.map((user) => (
              <li key={user.id} className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2">
                <UserAvatar id={user.id} name={user.name} avatarUrl={user.avatarUrl} />
                <div className="min-w-0 flex-1 basis-24">
                  <p className="truncate text-base leading-5 font-semibold" title={user.name}>
                    {user.name}
                  </p>
                  <p className="truncate text-sm text-muted-foreground" title={`@${user.handle}`}>
                    @{user.handle}
                  </p>
                </div>
                <Button
                  variant="outline"
                  disabled={loading || busyUserId !== null}
                  pending={busyUserId === user.id}
                  pendingLabel="Desbloqueando…"
                  aria-label={`Desbloquear @${user.handle}`}
                  onClick={() => onUnblock(user)}
                >
                  Desbloquear
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </section>
  );
}
