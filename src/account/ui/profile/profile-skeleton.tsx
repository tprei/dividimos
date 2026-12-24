import { ScreenHeader } from "@/shared/ui/screen-header";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { Skeleton } from "@/shared/ui/skeleton";

const GROUPS = [
  { title: "Conta", rows: ["w-24", "w-28", "w-36"] },
  { title: "Preferências", rows: ["w-28", "w-28", "w-32"] },
  { title: "Ajuda", rows: ["w-20", "w-28", "w-24"] },
];

export function ProfileSkeleton() {
  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader title="Perfil" action={<Skeleton className="size-11 rounded-full" />} />
      <div role="status" aria-label="Carregando" className="space-y-6 px-4 pt-1 pb-6">
        <div className="flex items-center gap-4">
          <Skeleton className="size-14 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-5 w-32 max-w-full" />
            <Skeleton className="h-3.5 w-24 max-w-full" />
            <Skeleton className="h-3 w-40 max-w-full" />
          </div>
          <Skeleton className="size-11 shrink-0 rounded-full" />
        </div>
        {GROUPS.map(({ title, rows }) => (
          <div key={title}>
            <SectionHeading title={title} />
            <SectionCard>
              {rows.map((width, row) => (
                <div key={row} data-slot="list-row" className="flex min-h-14 items-center gap-3 px-4 py-2">
                  <Skeleton className="size-5 shrink-0" />
                  <Skeleton className={`h-4 ${width}`} />
                </div>
              ))}
            </SectionCard>
          </div>
        ))}
        <Skeleton className="h-11 w-full rounded-panel" />
      </div>
    </div>
  );
}
