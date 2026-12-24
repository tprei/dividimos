import { Logo } from "@/shared/ui/logo";

/**
 * Server-rendered, data-free landing page for the proxy's compatibility
 * redirect (see `evaluateServerFinancialGate` in
 * `@/shared/backend/maintenance-gate` and `src/shared/backend/proxy-session.ts`).
 *
 * The proxy redirects here BEFORE any protected route's server component
 * renders, so an incompatible/maintenance window can never let a
 * financial page's server-side data fetch execute — this page itself
 * never touches Supabase/PostgREST or any user data, matching the
 * manifest route's own "never lie about its own status" guarantee.
 */

const MESSAGES: Record<string, string> = {
  maintenance: "Estamos em manutenção rápida. Volte em alguns minutos.",
  schema_outdated: "Uma nova versão está disponível. Atualize a página para continuar.",
};

const DEFAULT_MESSAGE = "O app está temporariamente indisponível. Tente novamente em instantes.";

export default async function MaintenancePage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const { reason } = await searchParams;
  const message = (reason && MESSAGES[reason]) || DEFAULT_MESSAGE;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4 py-8 text-center">
      <Logo size="md" />
      <p role="status" className="max-w-sm text-base text-muted-foreground">{message}</p>
    </div>
  );
}
