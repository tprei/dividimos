import { ChevronRight } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { PixCircle } from "@/settlements/domain/pix-people";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

export type OtherPerson = PixCircle["people"][number];

/** People without a debt on this side. The same person shows once in each group, because the payment goes to one of them. */
export function PixOtherPeople({ circles, onPick }: { circles: PixCircle[]; onPick: (other: OtherPerson) => void }) {
  return (
    <div className="space-y-5">
      {circles.map(({ id, title, people }) => (
        <section key={id} aria-label={title}>
          <SectionHeading title={title} />
          <SectionCard>
            {people.map((other) => (
              <ListRow
                key={`${other.groupId}:${other.person.id}`}
                leading={
                  <UserAvatar
                    id={other.person.id}
                    name={other.person.name}
                    avatarUrl={other.person.avatarUrl}
                    size="sm"
                  />
                }
                title={other.person.name}
                trailing={<ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />}
                trailingAlign="center"
                onClick={() => onPick(other)}
              />
            ))}
          </SectionCard>
        </section>
      ))}
      <p className="text-center text-sm text-pretty text-muted-foreground">
        Só aparece quem está num grupo ou numa conversa com você.
      </p>
    </div>
  );
}
