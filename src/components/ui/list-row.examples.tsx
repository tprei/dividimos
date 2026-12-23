import { Archive, ChevronDown, ChevronRight, type LucideIcon, User, Users } from "lucide-react";
import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";
import { ListRow } from "@/components/ui/list-row";
import { SectionCard } from "@/components/ui/section-card";

function IconBadge({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Icon className="size-5" aria-hidden="true" />
    </span>
  );
}

function ArchivedDisclosure({ subtitle, disabled = false }: { subtitle: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow
        leading={<IconBadge icon={Archive} />}
        title="Arquivadas"
        subtitle={subtitle}
        trailingAlign="center"
        trailing={<ChevronDown className={open ? "size-4 rotate-180" : "size-4"} aria-hidden="true" />}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      />
      {open && (
        <ListRow
          leading={<IconBadge icon={Archive} />}
          title="Viagem Bonito 2024"
          subtitle="Arquivado com saldo"
          trailing={<Money cents={4500} size="sm" />}
        />
      )}
    </>
  );
}

export const listRowExamples: ExampleSet = {
  slug: "list-row",
  name: "ListRow",
  group: "primitives",
  source: "src/components/ui/list-row.tsx",
  useWhen:
    "Use it for each row of a list inside a SectionCard, such as a group, a debt or an invitation, and not for blocks of static text or for forms.",
  examples: [
    {
      id: "default",
      title: "Default rows",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard>
            <ListRow
              leading={<IconBadge icon={User} />}
              title="Marina Oliveira"
              subtitle="Churrasco da Marina"
              meta="Ontem"
              trailing={<Money cents={-12000} tone="negative" size="sm" />}
            />
            <ListRow
              leading={<IconBadge icon={Users} />}
              title="Viagem de fim de semana"
              subtitle="4 pessoas"
              trailing={<Money cents={8750} tone="positive" size="sm" />}
              footer={
                <span className="flex min-h-6 items-center pl-11 text-xs text-muted-foreground">
                  Falta registrar a conta
                </span>
              }
            />
          </SectionCard>
        </div>
      ),
    },
    {
      id: "amount-and-note",
      title: "Amount and note, each beside its own line",
      render: () => (
        <SectionCard className="divide-y divide-border">
          <ListRow
            leading={<IconBadge icon={Users} />}
            title="Réveillon na casa da serra com a turma"
            subtitle="12 pessoas e 48 contas"
            amount={<Money cents={123456} tone="negative" size="sm" />}
            note="a pagar"
          />
          <ListRow
            leading={<IconBadge icon={Users} />}
            title="República"
            subtitle="4 pessoas e 2 contas"
            amount={<Money cents={8750} tone="positive" size="sm" />}
            note="a receber"
          />
        </SectionCard>
      ),
    },
    {
      id: "link-and-tap",
      title: "Link and tap rows",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard>
            <ListRow
              href="/suporte"
              title="Ajuda e suporte"
              subtitle="Tire dúvidas sobre a conta"
              trailing={<ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />}
            />
          </SectionCard>
          <SectionCard>
            <ArchivedDisclosure subtitle="2 grupos" />
          </SectionCard>
        </div>
      ),
    },
    {
      id: "disabled",
      title: "Disabled disclosure",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard>
            <ArchivedDisclosure subtitle="Nenhum grupo arquivado" disabled />
          </SectionCard>
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long text truncates",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard>
            <ListRow
              leading={<IconBadge icon={Users} />}
              title="Jantar de aniversário da Marina com os amigos da faculdade e a família toda"
              subtitle="Sábado à noite, no apartamento da Marina, com todo mundo que confirmou presença até quinta-feira"
              trailing={<Money cents={-8450} tone="negative" size="sm" />}
            />
          </SectionCard>
        </div>
      ),
    },
  ],
};
