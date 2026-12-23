import { ScreenHeader } from "@/components/shared/screen-header";
import { Skeleton } from "@/components/shared/skeleton";
import { SectionCard } from "@/components/ui/section-card";

const ACTION_SLOTS = [1, 2];
const PARTICIPANT_ROWS = [1, 2, 3];

export function ExpenseDetailSkeleton() {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      <ScreenHeader
        back
        title="Conta"
        action={ACTION_SLOTS.map((slot) => (
          <span key={slot} className="flex size-11 items-center justify-center">
            <Skeleton className="size-5 rounded-md" />
          </span>
        ))}
      />
      <div role="status" aria-label="Carregando conta" className="px-4 pt-6">
        <p className="mb-1 text-sm text-muted-foreground">Total da conta</p>
        <Skeleton className="mb-6 h-10 w-44" />
        <section className="mt-6">
          <h2 className="mb-3 text-lg font-semibold">Quem pagou</h2>
          <SectionCard className="divide-y divide-border">
            <div className="flex min-h-11 items-center gap-3 px-3 py-2.5">
              <Skeleton className="size-6 shrink-0 rounded-full" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="ml-auto h-4 w-16" />
            </div>
          </SectionCard>
        </section>
        <section className="mt-6">
          <h2 className="mb-3 text-lg font-semibold">Participantes</h2>
          <SectionCard className="divide-y divide-border">
            {PARTICIPANT_ROWS.map((row) => (
              <div key={row} className="flex items-center gap-3 px-3 py-2.5">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
              </div>
            ))}
          </SectionCard>
        </section>
      </div>
    </div>
  );
}
