import { TriangleAlert } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { ContactRowSkeleton } from "@/shared/ui/skeleton";
import type { Person } from "@/people/domain/person";
import type { HandleSearchResult } from "@/conversations/ui/list/new-conversation-button";

interface PersonSearchResultsProps {
  searching: boolean;
  result: HandleSearchResult | null;
  handle: string;
  creatingId: string | null;
  existingDmIds: Set<string>;
  knownContacts: Person[];
  onRetry: () => void;
  onSelect: (userId: string) => void;
}

export function PersonSearchResults({
  searching,
  result,
  handle,
  creatingId,
  existingDmIds,
  knownContacts,
  onRetry,
  onSelect,
}: PersonSearchResultsProps) {
  return (
    <div className="mt-3">
      {searching && (
        <div role="status" aria-label="Buscando…">
          <ContactRowSkeleton />
        </div>
      )}
      {result === "not_found" && (
        <p className="text-sm text-muted-foreground">
          Nenhum usuário encontrado com @{handle}
        </p>
      )}
      {result === "failed" && (
        <div role="alert" className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Não foi possível buscar esse @handle.</p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      )}
      {result && result !== "not_found" && result !== "failed" && (
        <button
          type="button"
          onClick={() => onSelect(result.id)}
          disabled={creatingId !== null}
          aria-busy={creatingId === result.id}
          className="flex w-full items-center gap-3 rounded-xl border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-50"
        >
          <UserAvatar
            id={result.id}
            name={result.name}
            avatarUrl={result.avatarUrl}
            size="sm"
            isBot={result.isBot}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{result.name}</p>
            <p className="text-xs text-muted-foreground">@{result.handle}</p>
            {existingDmIds.has(result.id) ? (
              <p className="text-xs text-muted-foreground">Conversa já existe</p>
            ) : (
              knownContacts.every((c) => c.id !== result.id) && (
                <div className="mt-0.5 flex items-center gap-1 text-xs text-contact-warning">
                  <TriangleAlert className="h-3 w-3" />
                  Novo contato — será necessário confirmar o convite
                </div>
              )
            )}
          </div>
          {creatingId === result.id && (
            <BrandMark state="working" className="size-5" />
          )}
        </button>
      )}
    </div>
  );
}
