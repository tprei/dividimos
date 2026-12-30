"use client";

import { Plus, QrCode, ScanLine, Zap } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { MoneyRead } from "@/groups/application/money-read";
import type { Me } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import type { HomeMode } from "@/shell/ui/home/home-selectors";

const quickActionClass =
  "h-auto min-h-14 flex-col gap-1 rounded-panel px-2 py-2 text-xs whitespace-nowrap large-text:px-1 large-text:text-center large-text:whitespace-normal md:min-h-11 md:flex-row md:justify-start md:gap-2 md:px-3 md:text-sm";

type Props = {
  me: Me;
  homeMode: HomeMode;
  moneyRead: MoneyRead;
  net: number;
  owesTotal: number;
  owedTotal: number;
  onQuickCharge: (event: React.MouseEvent<HTMLButtonElement>) => void;
};

function SettledCard({ profileLink, offerBill }: { profileLink: ReactNode; offerBill: boolean }) {
  return (
    <SectionCard className="gradient-mesh p-5">
      <div className="flex items-center gap-3 large-text:max-[360px]:flex-wrap">
        <BrandMark from="logo" state="even" className="size-10" />
        <p className="min-w-0 flex-1 text-xl leading-tight font-bold tracking-tight large-text:max-[360px]:order-last large-text:max-[360px]:basis-full">
          Tudo acertado
        </p>
        <div className="-mr-1.5 ml-auto shrink-0">{profileLink}</div>
      </div>
      {offerBill && (
        <Button
          nativeButton={false}
          role="link"
          render={<Link href="/app/bill/new" />}
          size="lg"
          className="mt-4 w-full"
          onClick={() => haptics.tap()}
        >
          <Plus aria-hidden="true" />
          Nova conta
        </Button>
      )}
    </SectionCard>
  );
}

export function DashboardBalanceSection({ me, homeMode, moneyRead, net, owesTotal, owedTotal, onQuickCharge }: Props) {
  let balanceLabel = "Seu saldo";
  if (moneyRead === "loading") balanceLabel = "Carregando saldos";
  else if (moneyRead !== "ready") balanceLabel = "Alguns grupos não abriram";

  const profileLink = (
    <Link
      href="/app/profile"
      aria-label="Seu perfil"
      className="flex min-h-11 min-w-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring"
    >
      <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="sm" priority isBot={me.isBot} />
    </Link>
  );

  return (
    <section
      aria-label="Seu saldo"
      className="space-y-3 md:grid md:grid-cols-[minmax(0,1fr)_12rem] md:gap-3 md:space-y-0"
    >
      {moneyRead === "ready" && homeMode !== "outstanding" ? (
        <SettledCard profileLink={profileLink} offerBill={homeMode === "settled"} />
      ) : (
        <AmountHeroCard
          label={balanceLabel}
          cents={moneyRead === "ready" ? net : null}
          loading={moneyRead === "loading"}
          tone="auto"
          details={
            homeMode === "first-use"
              ? []
              : [
                  {
                    label: "A pagar",
                    value: <Money cents={owesTotal} size="sm" tone={owesTotal > 0 ? "negative" : "neutral"} />,
                  },
                  {
                    label: "A receber",
                    value: <Money cents={owedTotal} size="sm" tone={owedTotal > 0 ? "positive" : "neutral"} />,
                  },
                ]
          }
          headerAction={profileLink}
        />
      )}
      <div className="grid grid-cols-3 gap-2 md:grid-cols-1 md:content-start">
        <Button variant="secondary" className={quickActionClass} onClick={onQuickCharge}>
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
          render={<Link href="/sala" />}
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
