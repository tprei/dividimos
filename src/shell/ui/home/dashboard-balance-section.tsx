"use client";

import { QrCode, ScanLine, Zap } from "lucide-react";
import Link from "next/link";
import type { MoneyRead } from "@/groups/application/money-read";
import type { Me } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import type { selectHomeMode } from "@/shell/ui/home/home-selectors";

const quickActionClass =
  "h-auto min-h-14 flex-col gap-1 rounded-panel px-2 py-2 text-xs whitespace-nowrap md:min-h-11 md:flex-row md:justify-start md:gap-2 md:px-3 md:text-sm";

type Props = {
  me: Me;
  homeMode: ReturnType<typeof selectHomeMode>;
  moneyRead: MoneyRead;
  net: number;
  owesTotal: number;
  owedTotal: number;
  onQuickCharge: (event: React.MouseEvent<HTMLButtonElement>) => void;
};

export function DashboardBalanceSection({
  me,
  homeMode,
  moneyRead,
  net,
  owesTotal,
  owedTotal,
  onQuickCharge,
}: Props) {
  let balanceLabel = "Tudo acertado";
  if (moneyRead === "loading") balanceLabel = "Carregando saldos";
  else if (moneyRead !== "ready") balanceLabel = "Alguns grupos não abriram";
  else if (net > 0) balanceLabel = "A receber no total";
  else if (net < 0) balanceLabel = "Você deve no total";

  return (
    <section
      aria-label="Seu saldo"
      className="space-y-3 md:grid md:grid-cols-[minmax(0,1fr)_12rem] md:gap-3 md:space-y-0"
    >
      <AmountHeroCard
        data-tour="balance-card"
        label={balanceLabel}
        cents={moneyRead === "ready" ? Math.abs(net) : null}
        loading={moneyRead === "loading"}
        tone={net < 0 ? "negative" : "auto"}
        details={homeMode === "first-use" ? [] : [
          { label: "A pagar", value: <Money cents={owesTotal} size="sm" tone={owesTotal > 0 ? "negative" : "neutral"} /> },
          { label: "A receber", value: <Money cents={owedTotal} size="sm" tone={owedTotal > 0 ? "positive" : "neutral"} /> },
        ]}
        headerAction={
          <Link
            href="/app/profile"
            aria-label="Seu perfil"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring"
          >
            <UserAvatar
              id={me.id}
              name={me.name}
              avatarUrl={me.avatarUrl}
              size="sm"
              priority
              isBot={me.isBot}
            />
          </Link>
        }
      />
      <div
        className="grid grid-cols-3 gap-2 md:grid-cols-1 md:content-start"
        data-tour="quick-actions"
      >
        <Button
          variant="secondary"
          className={quickActionClass}
          onClick={onQuickCharge}
        >
          <Zap className="size-4 text-primary-text" aria-hidden="true" />
          Cobrar rápido
        </Button>
        <Button
          nativeButton={false}
          role="link"
          render={<Link href="/app/bill/new?scan=true" />}
          variant="secondary"
          onClick={() => haptics.tap()}
          className={quickActionClass}
        >
          <ScanLine className="size-4 text-primary-text" aria-hidden="true" />
          Escanear nota
        </Button>
        <Button
          nativeButton={false}
          role="link"
          render={<Link href="/app/scan-invite" />}
          variant="secondary"
          onClick={() => haptics.tap()}
          className={quickActionClass}
        >
          <QrCode className="size-4 text-primary-text" aria-hidden="true" />
          Entrar em sala
        </Button>
      </div>
    </section>
  );
}
