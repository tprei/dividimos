import { SecurityPlaceholder } from "@/account/ui/settings/security-placeholder";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { Skeleton } from "@/shared/ui/skeleton";

export function SettingsSkeleton() {
  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Configurações" />
      <div role="status" aria-label="Carregando" className="space-y-6 px-4 pb-6">
        <div>
          <SectionHeading title="Notificações" />
          <SectionCard className="flex min-h-14 items-center gap-3 px-4 py-2">
            <Skeleton className="size-5 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-4 w-44 max-w-full" />
              <Skeleton className="h-3.5 w-56 max-w-full" />
            </div>
            <Skeleton className="h-6 w-11 rounded-full" />
          </SectionCard>
        </div>
        <div>
          <SectionHeading title="Segurança" />
          <SecurityPlaceholder />
          <h3 className="mt-5 mb-2 text-sm font-semibold text-muted-foreground">Chaves neste aparelho</h3>
          <Skeleton className="h-14.5 rounded-2xl" />
        </div>
        <div>
          <SectionHeading title="Inteligência artificial" />
          <Skeleton className="h-23 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
