import { ChevronRight, MessageCircle } from "lucide-react";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import type { PersonGroupRow } from "@/shell/ui/person-page/person-rows";

function rowMoney(row: PersonGroupRow) {
  if (row.read !== "ready") return { amount: <MoneyReadState status={row.read} variant="inline" /> };
  if (row.netCents === 0) return { note: "quites" };
  const owes = row.netCents < 0;
  return {
    amount: <Money cents={Math.abs(row.netCents)} size="sm" tone={owes ? "negative" : "positive"} />,
    note: owes ? "você deve" : "te deve",
  };
}

function GroupRow({ row }: { row: PersonGroupRow }) {
  const content = { title: row.name, subtitle: row.detail, trailingAlign: "center", ...rowMoney(row) } as const;
  if (row.isDm) {
    return (
      <ListRow
        {...content}
        leading={
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground"
          >
            <MessageCircle className="size-4" />
          </span>
        }
        trailing={<span aria-hidden="true" className="size-4 large-text:hidden" />}
      />
    );
  }
  return (
    <ListRow
      {...content}
      href={`/app/groups/${row.groupId}`}
      leading={<GroupAvatar name={row.name} groupId={row.groupId} avatar={row.avatar} size="sm" />}
      trailing={<ChevronRight aria-hidden="true" className="size-4 text-muted-foreground large-text:hidden" />}
    />
  );
}

export function PersonGroupsSection({ rows }: { rows: PersonGroupRow[] }) {
  return (
    <section aria-label="Juntos em">
      <SectionHeading title="Juntos em" />
      <SectionCard>
        {rows.map((row) => (
          <GroupRow key={row.groupId} row={row} />
        ))}
      </SectionCard>
    </section>
  );
}
