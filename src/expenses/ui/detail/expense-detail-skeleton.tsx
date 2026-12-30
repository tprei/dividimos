import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Skeleton } from "@/shared/ui/skeleton";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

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
      <div role="status" aria-label="Carregando conta">
        <div className="px-4 pt-2">
          <AmountHeroCard
            label="Total da conta"
            cents={null}
            loading
            className="p-4"
            details={[
              { label: "Quem pagou", value: null },
              { label: "Data", value: null },
            ]}
            footer={<Skeleton className="h-12 w-full rounded-panel" />}
          />
        </div>
        <section className="mt-6 px-4">
          <SectionHeading title="Parte de cada um" />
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
