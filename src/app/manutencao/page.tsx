import { BrandAbout } from "@/shared/ui/brand-about";
import { buttonVariants } from "@/shared/ui/button-variants";
import { MessageMiniature, StateMessage } from "@/shared/ui/state-message";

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

interface MaintenanceMessage {
  title: string;
  message: string;
  action: string;
}

const MESSAGES: Record<string, MaintenanceMessage> = {
  maintenance: { title: "Estamos em manutenção", message: "Volte em alguns minutos.", action: "Tentar de novo" },
  schema_outdated: { title: "Tem uma versão nova do app", message: "Atualize pra continuar.", action: "Atualizar" },
};

const UNAVAILABLE: MaintenanceMessage = {
  title: "O app está fora do ar",
  message: "Volte em alguns minutos.",
  action: "Tentar de novo",
};

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const { title, message, action } = (reason && MESSAGES[reason]) || UNAVAILABLE;

  return (
    <main className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto px-4 pb-8">
      <div role="status" className="my-auto">
        <StateMessage art={<MessageMiniature kind="kombi" />} title={title} message={message} level={1}>
          {/* A full load, so the proxy looks at the app's status again. */}
          <a href="/app" className={buttonVariants()}>
            {action}
          </a>
        </StateMessage>
      </div>
      <BrandAbout align="center" />
    </main>
  );
}
