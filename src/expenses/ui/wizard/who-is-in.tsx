import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { namesInLine } from "@/people/domain/display-name";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";

export interface WhoIsInProps {
  /** Everybody the bill can be divided among. */
  people: readonly SplitPerson[];
  includedIds: readonly string[];
}

const FACE_CLASS = "bg-card ring-2 ring-card";

export function WhoIsIn({ people, includedIds }: WhoIsInProps) {
  const included = people.filter(({ id }) => includedIds.includes(id));
  if (included.length === 0) return null;
  const names = included.map(({ label }) => (label === "Você" ? "você" : label));
  return (
    <span className="mt-1.5 block">
      <span className="sr-only">
        {names.length === 1 ? "Entra" : "Entram"} {namesInLine(names, names.length)}.
      </span>
      <span aria-hidden="true" className="flex flex-wrap gap-y-1.5">
        {included.map(({ id, name, avatarUrl, isGuest }) =>
          isGuest ? (
            <GuestAvatar key={id} id={id} name={name} size="xs" className={FACE_CLASS} />
          ) : (
            <UserAvatar key={id} id={id} name={name} avatarUrl={avatarUrl} size="xs" className={FACE_CLASS} />
          ),
        )}
      </span>
    </span>
  );
}
