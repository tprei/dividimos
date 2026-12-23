"use client";

import { QrCode, ScanLine, Search, Users, Zap } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { motion } from "framer-motion";
import toast from "react-hot-toast";
import { CounterpartyDialog } from "@/components/dashboard/counterparty-dialog";
import { InvitationsCard } from "@/components/dashboard/invitations-card";
import { HomeOpenRoomsCard } from "@/components/dashboard/open-rooms-card";
import { useBackupOffer } from "@/components/keys/use-backup-offer";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DebtRowButton } from "@/components/dashboard/debt-row";
import {
  selectHomeInvitations,
  selectHomeMode,
  selectHomeRecentBills,
  selectHomeRooms,
  selectShowFirstUseCard,
  type HomeInvitationItem,
} from "@/components/dashboard/home-selectors";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { NotificationPrompt } from "@/components/pwa/notification-prompt";
import { Logo } from "@/components/shared/logo";
import { DateTile } from "@/components/shared/date-tile";
import { Money } from "@/components/shared/money";
import { MyPart } from "@/components/shared/my-part";
import { NudgeRow } from "@/components/shared/nudge-row";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useScreenHeaderActions, useScreenRefresh } from "@/components/shared/screen-header-actions";
import { IconButton } from "@/components/ui/icon-button";
import { ListRow } from "@/components/ui/list-row";
import { SectionCard } from "@/components/ui/section-card";
import { AmountHeroCard } from "@/components/shared/amount-hero-card";
import { displayNames } from "@/lib/people";
import { staggerContainer, staggerItem } from "@/lib/animations";
import { haptics } from "@/hooks/use-haptics";
import { SectionHeading } from "@/components/shared/section-heading";
import {
  DashboardSkeleton,
  ModalLoadingSkeleton,
} from "@/components/shared/skeleton";
import { UserAvatar } from "@/components/shared/user-avatar";
import { GuestSettlementSheet } from "@/components/settlement/guest-settlement-sheet";
import { Button } from "@/components/ui/button";
import { selectDebtRows, type DebtRow } from "@/lib/ledger/debt-rows";
import { debtAwaitingPix } from "@/lib/ledger/copied-pix";
import { ledgerErrorMessage, LedgerError } from "@/lib/sync/errors";
import { recordSettlement } from "@/lib/sync/mutations";
import { retryNudgeDispatch, sendNudge } from "@/lib/sync/mutations-group";
import { selectVaultOwnPix } from "@/lib/sync/pix-vault-sync";
import { useMe } from "@/hooks/use-me";
import { useInvitationActions } from "@/hooks/use-invitation-actions";
import { useOpenGroupRoom } from "@/hooks/use-open-group-room";
import { selectAggregateMoneyRead } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";

const PixQrModal = dynamic(
  () =>
    import("@/components/settlement/pix-qr-modal").then((m) => ({
      default: m.PixQrModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

const QuickChargeModal = dynamic(
  () =>
    import("@/components/dashboard/quick-charge-modal").then((m) => ({
      default: m.QuickChargeModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

const quickActionClass =
  "h-auto min-h-14 flex-col gap-1 rounded-panel px-2 py-2 text-xs whitespace-nowrap md:min-h-11 md:flex-row md:justify-start md:gap-2 md:px-3 md:text-sm";

export function DashboardContent() {
  const me = useMe();
  const hydrated = useAppStore((state) => state.hydrated);
  const rows = useAppStore(selectDebtRows);
  const homeMode = useAppStore(selectHomeMode);
  const recentBills = useAppStore(selectHomeRecentBills);
  const rooms = useAppStore(selectHomeRooms);
  const invitations = useAppStore(selectHomeInvitations);
  const showFirstUseCard = useAppStore(selectShowFirstUseCard);
  const moneyRead = useAppStore(selectAggregateMoneyRead);
  const ownPix = useAppStore(selectVaultOwnPix);
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const router = useRouter();
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const offer = useBackupOffer(me ? { id: me.id, handle: me.handle } : null);
  const [selectedDebt, setSelectedDebt] = useState<DebtRow | null>(null);
  const [debtAnchor, setDebtAnchor] = useState<HTMLElement | null>(null);
  /**
   * Reminder lifecycle per counterparty, keyed `${groupId}:${counterpartyId}`.
   * Session-scoped on purpose: the RPC's 24h cooldown is the real authority,
   * this only stops the button from looking idle after it fired.
   */
  const [nudgeStates, setNudgeStates] = useState<
    Record<string, "sending" | "sent">
  >({});

  const selectDebt = (row: DebtRow, anchor: HTMLButtonElement) => {
    setDebtAnchor(anchor);
    setSelectedDebt(row);
  };
  const [pixTarget, setPixTarget] = useState<{
    debt: DebtRow;
    mode: "pay" | "collect";
    /** Set when the code was copied on an earlier visit. */
    resume?: { cents?: number };
  } | null>(null);
  const copiedPix = useAppStore((state) => state.copiedPix);
  const forgetCopiedPix = useAppStore((state) => state.forgetCopiedPix);
  const awaitingPix = debtAwaitingPix(rows, copiedPix);
  const [guestReceipt, setGuestReceipt] = useState<{
    groupId: string;
    creditorId: string;
    id: string;
    name: string;
  } | null>(null);
  const [quickChargeOpen, setQuickChargeOpen] = useState(false);
  const [quickChargeAnchor, setQuickChargeAnchor] =
    useState<HTMLElement | null>(null);
  const [missingKeyOpen, setMissingKeyOpen] = useState(false);

  const owes = rows.filter((row) => row.direction === "owes");
  const owed = rows.filter((row) => row.direction === "owed");
  const owesTotal = owes.reduce((sum, row) => sum + row.amountCents, 0);
  const owedTotal = owed.reduce((sum, row) => sum + row.amountCents, 0);
  const net = owedTotal - owesTotal;
  const names = useMemo(
    () =>
      displayNames(
        rows.map((row) => ({
          id: row.counterpartyId,
          name: row.counterpartyName,
          handle: row.counterpartyHandle,
        })),
        { style: "full" }
      ),
    [rows]
  );

  const headerActions = useScreenHeaderActions();
  const screenRefresh = useScreenRefresh();
  const openInvitation = useCallback(
    (invitation: HomeInvitationItem) => {
      if (invitation.kind === "dm") {
        if (invitation.inviter) {
          router.push(`/app/conversations/${invitation.inviter.id}`);
        }
        return;
      }
      router.push(`/app/groups/${invitation.groupId}`);
    },
    [router],
  );
  if (!hydrated || !me) {
    return <DashboardSkeleton />;
  }

  const handleMarkPaid = async (amountCents: number, operationId: string) => {
    if (!me || !pixTarget) throw new LedgerError("unauthenticated");
    const { debt, mode } = pixTarget;
    await recordSettlement({
      groupId: debt.groupId,
      operationId,
      from: { kind: "user", id: mode === "pay" ? me.id : debt.counterpartyId },
      toUserId: mode === "pay" ? debt.counterpartyId : me.id,
      amountCents,
    });
  };

  const handleNudge = async (groupId: string, counterpartyId: string) => {
    const key = `${groupId}:${counterpartyId}`;
    const settle = (state: "sending" | "sent" | null) =>
      setNudgeStates((current) => {
        if (state !== null) return { ...current, [key]: state };
        if (current[key] === undefined) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });

    settle("sending");
    try {
      const { ack, delivery } = await sendNudge(groupId, counterpartyId);
      if (delivery === "delivered") {
        settle("sent");
        toast.success("Lembrete enviado");
        return;
      }
      if (delivery === "suppressed") {
        settle("sent");
        toast.success("Lembrete registrado");
        return;
      }
      if (delivery === "unavailable") {
        settle(null);
        toast.error("A outra pessoa não tem notificações ativas.");
        return;
      }

      const eventId = ack.eventId;
      if (eventId === null) {
        settle(null);
        toast.error("Não conseguimos entregar o lembrete.");
        return;
      }

      settle(null);
      toast.error(
        (t) => (
          <span className="flex items-center gap-3">
            Não conseguimos entregar o lembrete.
            <button
              type="button"
              className="shrink-0 underline"
              onClick={() => {
                toast.dismiss(t.id);
                void retryNudgeDispatch(eventId, groupId).then((result) => {
                  if (result === "delivered") {
                    settle("sent");
                    toast.success("Lembrete enviado");
                  } else if (result === "suppressed") {
                    settle("sent");
                    toast.success("Lembrete registrado");
                  } else if (result === "unavailable") {
                    toast.error("A outra pessoa não tem notificações ativas.");
                  } else {
                    toast.error("Ainda não conseguimos entregar.");
                  }
                });
              }}
            >
              Tentar de novo
            </button>
          </span>
        ),
        { duration: 8000 }
      );
    } catch (error) {
      // A cooldown means today's reminder already went out, so the button
      // must stay spent rather than invite a second pointless attempt.
      settle(
        error instanceof LedgerError && error.code === "nudge_cooldown"
          ? "sent"
          : null
      );
      toast.error(ledgerErrorMessage(error));
    }
  };

  const openPay = (row: DebtRow) => {
    setSelectedDebt(null);
    setPixTarget({ debt: row, mode: "pay" });
  };

  const openCollect = (row: DebtRow) => {
    setSelectedDebt(null);
    setPixTarget({ debt: row, mode: "collect" });
  };

  const openQuickCharge = (event: React.MouseEvent<HTMLButtonElement>) => {
    haptics.tap();
    setQuickChargeAnchor(event.currentTarget);
    setSelectedDebt(null);
    if (ownPix.kind === "missing" || ownPix.kind === "invalid") {
      setMissingKeyOpen(true);
      return;
    }
    setQuickChargeOpen(true);
  };

  let balanceLabel = "Tudo acertado";
  if (moneyRead === "loading") balanceLabel = "Carregando saldos";
  else if (moneyRead !== "ready") balanceLabel = "Alguns grupos não abriram";
  else if (net > 0) balanceLabel = "A receber no total";
  else if (net < 0) balanceLabel = "Você deve no total";

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 pb-8 compact:space-y-3">
      <h1 className="sr-only">Início</h1>
      <header className="flex items-center justify-between pt-4 compact:pt-2">
        <Logo size="sm" />
        <div className="flex items-center gap-1">
          {screenRefresh && (
            <RefreshButton refreshing={screenRefresh.refreshing} onRefresh={screenRefresh.refresh} />
          )}
          <InstallPrompt badge />
          <IconButton
            nativeButton={false}
            role="link"
            render={<Link href="/app/search" />}
            aria-label="Buscar"
          >
            <Search className="size-5" aria-hidden="true" />
          </IconButton>
          {headerActions}
        </div>
      </header>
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
            onClick={openQuickCharge}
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
      {awaitingPix && (
        <NudgeRow
          icon={
            <UserAvatar
              id={awaitingPix.debt.counterpartyId}
              name={awaitingPix.debt.counterpartyName}
              avatarUrl={awaitingPix.debt.counterpartyAvatarUrl}
              size="sm"
            />
          }
          title={`Já pagou ${names.get(awaitingPix.debt.counterpartyId) ?? awaitingPix.debt.counterpartyName}?`}
          action="Já paguei"
          onAction={() => setPixTarget({ debt: awaitingPix.debt, mode: "pay", resume: { cents: awaitingPix.copy.cents } })}
          onDismiss={() => forgetCopiedPix(awaitingPix.copy.groupId, awaitingPix.copy.counterpartyId)}
        />
      )}
      {offer?.card}
      <InvitationsCard
        invitations={invitations}
        pendingGroupId={pendingGroupId}
        onAccept={(invitation) => {
          void accept(invitation.groupId);
        }}
        onDecline={(invitation) => {
          void decline(invitation.groupId);
        }}
        onOpen={openInvitation}
      />
      {declineDialog}
      <HomeOpenRoomsCard rooms={rooms} pendingRoomId={pendingRoomId} onOpen={openRoom} />
      <NotificationPrompt />

      <div className="space-y-6 empty:hidden" data-tour="debt-lists">
        {showFirstUseCard && (
          <SectionCard className="space-y-3 p-5 text-center">
            <Users
              className="mx-auto size-6 text-muted-foreground"
              aria-hidden="true"
            />
            <h2 className="text-base font-semibold">
              As contas começam em grupo
            </h2>
            <Button
              nativeButton={false}
              role="link"
              render={<Link href="/app/groups" />}
            >
              Criar ou entrar num grupo
            </Button>
          </SectionCard>
        )}
        {homeMode === "outstanding" && (
          <>
            {owes.length > 0 && (
              <section>
                <SectionHeading
                  title="A pagar"
                  trailing={<Money cents={owesTotal} tone="negative" />}
                />
                <motion.div
                  variants={staggerContainer}
                  initial="hidden"
                  animate="visible"
                  className="divide-y divide-border overflow-hidden rounded-2xl border bg-card"
                >
                  {owes.map((row, index) => (
                    <motion.div
                      key={`${row.groupId}-${row.counterpartyId}`}
                      variants={index < 6 ? staggerItem : undefined}
                    >
                      <DebtRowButton
                        row={row}
                        displayName={names.get(row.counterpartyId)}
                        onSelect={selectDebt}
                      />
                    </motion.div>
                  ))}
                </motion.div>
              </section>
            )}

            {owed.length > 0 && (
              <section>
                <SectionHeading
                  title="A receber"
                  trailing={<Money cents={owedTotal} tone="positive" />}
                />
                <motion.div
                  variants={staggerContainer}
                  initial="hidden"
                  animate="visible"
                  className="divide-y divide-border overflow-hidden rounded-2xl border bg-card"
                >
                  {owed.map((row, index) => (
                    <motion.div
                      key={`${row.groupId}-${row.counterpartyId}`}
                      variants={
                        index + owes.length < 6 ? staggerItem : undefined
                      }
                    >
                      <DebtRowButton
                        row={row}
                        displayName={names.get(row.counterpartyId)}
                        onSelect={selectDebt}
                      />
                    </motion.div>
                  ))}
                </motion.div>
              </section>
            )}
          </>
        )}
      </div>

      {recentBills.length > 0 && (
        <section>
          <SectionHeading
            title="Contas recentes"
            trailing={
              <Link
                href="/app/bills"
                className="-mt-3 -mb-1 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-primary-text hover:underline focus-visible:ring-3 focus-visible:ring-ring"
              >
                Ver todas
              </Link>
            }
          />
          <SectionCard>
            {recentBills.map((bill) => (
              <ListRow
                key={bill.id}
                href={`/app/bill/${bill.id}`}
                title={bill.title}
                subtitle={bill.groupName ?? undefined}
                leading={<DateTile date={bill.occurredOn} />}
                amount={<Money cents={bill.totalCents} size="sm" />}
                note={<MyPart shareCents={bill.myShareCents} paidCents={bill.myPaidCents} />}
              />
            ))}
          </SectionCard>
        </section>
      )}

      {selectedDebt && (
        <CounterpartyDialog
          row={selectedDebt}
          displayName={names.get(selectedDebt.counterpartyId)}
          meId={me.id}
          open
          onClose={() => setSelectedDebt(null)}
          anchor={debtAnchor}
          onPay={openPay}
          onCollect={openCollect}
          onReceiveGuest={() => setGuestReceipt({
            groupId: selectedDebt.groupId,
            creditorId: me.id,
            id: selectedDebt.counterpartyId,
            name: names.get(selectedDebt.counterpartyId) ?? selectedDebt.counterpartyName,
          })}
          nudgeState={
            nudgeStates[
              `${selectedDebt.groupId}:${selectedDebt.counterpartyId}`
            ] ?? "idle"
          }
          onNudge={(row) => {
            void handleNudge(row.groupId, row.counterpartyId);
          }}
        />
      )}

      {quickChargeOpen && (
        <QuickChargeModal
          open
          onClose={() => setQuickChargeOpen(false)}
          onChargeConfirmed={offer?.showAfterOrphanWrite}
          anchor={quickChargeAnchor}
        />
      )}

      <Dialog open={missingKeyOpen} onOpenChange={setMissingKeyOpen}>
        <DialogContent className="rounded-xl bg-card p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
            <QrCode className="size-6" />
          </div>
          <div className="space-y-1">
            <DialogTitle className="text-base font-bold">
              Pra receber, você precisa de uma chave Pix.
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Leva um minuto, e só quem recebe precisa dela.
            </DialogDescription>
          </div>
          <div className="space-y-2">
            <Link
              href="/app/profile"
              className="flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Cadastrar agora
            </Link>
          </div>
        </DialogContent>
      </Dialog>

      {pixTarget && !pixTarget.debt.counterpartyDeparted && (
        <PixQrModal
          open
          onClose={() => setPixTarget(null)}
          recipientName={names.get(pixTarget.debt.counterpartyId) ?? pixTarget.debt.counterpartyName}
          counterpartyId={pixTarget.debt.counterpartyId}
          counterpartyAvatarUrl={pixTarget.debt.counterpartyAvatarUrl}
          recipientUserId={
            pixTarget.mode === "pay" ? pixTarget.debt.counterpartyId : me.id
          }
          groupId={pixTarget.debt.groupId}
          mode={pixTarget.mode}
          resume={pixTarget.resume}
          onMarkPaid={handleMarkPaid}
        />
      )}
      {guestReceipt && (
        <GuestSettlementSheet
          groupId={guestReceipt.groupId}
          creditorId={guestReceipt.creditorId}
          guest={guestReceipt}
          onClose={() => setGuestReceipt((current) => current === guestReceipt ? null : current)}
        />
      )}
    </div>
  );
}
