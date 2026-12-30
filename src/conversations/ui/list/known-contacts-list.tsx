import { SectionHeading } from "@/shared/ui/section-heading";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { Person } from "@/people/domain/person";
import { BrandMark } from "@/shared/ui/brand-mark";

interface KnownContactsListProps {
  contacts: Person[];
  creatingId: string | null;
  onSelect: (userId: string) => void;
}

export function KnownContactsList({ contacts, creatingId, onSelect }: KnownContactsListProps) {
  return (
    <div className="mt-4">
      <div className="mb-2">
        <SectionHeading title="Conhecidos" />
      </div>
      <div className="space-y-1">
        {contacts.map((contact) => (
          <button
            key={contact.id}
            type="button"
            onClick={() => onSelect(contact.id)}
            disabled={creatingId !== null}
            aria-busy={creatingId === contact.id}
            className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted/50 disabled:opacity-50"
          >
            <UserAvatar
              id={contact.id}
              name={contact.name}
              avatarUrl={contact.avatarUrl}
              size="sm"
              isBot={contact.isBot}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{contact.name}</p>
              <p className="text-xs text-muted-foreground">@{contact.handle}</p>
            </div>
            {creatingId === contact.id && <BrandMark state="working" className="size-5" />}
          </button>
        ))}
      </div>
    </div>
  );
}
