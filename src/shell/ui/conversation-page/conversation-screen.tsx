import { AnimatePresence, LayoutGroup, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { loadConversation } from "@/conversations/application/load-conversation";
import { ChatInput } from "@/conversations/ui/composer/chat-input";
import { useQuickExpenses } from "@/conversations/ui/quick-actions/use-quick-expenses";
import { ChatHistoryError } from "@/conversations/ui/thread/chat-history-error";
import { ChatThread, isFinancialEvent } from "@/conversations/ui/thread/chat-thread";
import { ClosedConversationNotice } from "@/conversations/ui/thread/closed-conversation-notice";
import { useChatHistory } from "@/conversations/ui/thread/use-chat-history";
import { useGroupChatActions } from "@/conversations/ui/thread/use-group-chat-actions";
import { useGroupChatMoney } from "@/conversations/ui/thread/use-group-chat-money";
import { useGroupReadAck } from "@/conversations/ui/thread/use-group-read-ack";
import type { DirectCounterparty } from "@/groups/application/direct-group";
import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { fade } from "@/shared/ui/animations";
import { PullReveal } from "@/shared/ui/pull-reveal";
import { useInfoView } from "@/shared/ui/use-info-view";
import { ViewLayer, viewLayerVariants } from "@/shared/ui/view-layer";
import { PersonProfile } from "@/shell/ui/person-page/person-profile";
import { personHeroLayoutId } from "@/shell/ui/person-page/person-profile-view";
import { useAppStore } from "@/store/app-store";
import { ConversationComposer } from "./conversation-composer";
import { ConversationHeader } from "./conversation-header";
import { ConversationMoneyStrip } from "./conversation-money-strip";

const NO_MONEY_ROWS: never[] = [];

const CHAT_HINT = { idle: "Puxe para ver o perfil", armed: "Solte para ver o perfil" };
const PROFILE_HINT = { idle: "Puxe para voltar", armed: "Solte para voltar" };

type ConversationScreenProps = { me: Me; dm: GroupSnapshot; counterparty: DirectCounterparty };

export function ConversationScreen({ me, dm, counterparty }: ConversationScreenProps) {
  const { person } = counterparty;
  const groupId = dm.group.id;
  const declined = dm.dmState === "declined";
  const history = useChatHistory(groupId);
  const { conversation } = history;
  const moneyRead = useAppStore((state) => selectMoneyRead(state, groupId));
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(groupId));
  const { refreshing, refresh } = useRefreshGroups();
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me.id);
  const { netCents, debtRows, nameOf, profileOf } = useGroupChatMoney({ me, snapshot: dm });
  const { handleSend, handleSendError } = useGroupChatActions(groupId);
  const quick = useQuickExpenses({ me, groupId, counterparty: person });
  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
  const handleRenderedThrough = useGroupReadAck({
    groupId,
    me,
    myStatus: "accepted",
    snapshot: dm,
    historyStatus: conversation?.reconcile.status,
    readableThroughId,
  });

  useEffect(() => {
    if (!declined) return;
    void loadGroup(groupId).catch(() => {});
    void loadConversation(groupId).catch(() => {});
  }, [declined, groupId]);

  const events = useMemo(() => {
    const all = conversation?.events ?? [];
    return locked ? all.filter((event) => !isFinancialEvent(event)) : all;
  }, [conversation, locked]);
  const messages = conversation?.messages ?? [];

  const { keyboardOpen } = useAppViewport();
  const reduced = useReducedMotion() ?? false;
  const screenRef = useRef<HTMLDivElement | null>(null);
  const avatarButtonRef = useRef<HTMLButtonElement | null>(null);
  const { view, openProfile, closeProfile } = useInfoView({
    historyKey: "personProfile",
    screenRef,
    mainFocusRef: avatarButtonRef,
    profileFocusSelector: '[data-slot="person-hero"] [aria-label="Voltar"]',
  });
  const { sending, closeForms } = quick;
  const showProfile = useCallback(() => {
    if (sending) return;
    closeForms();
    openProfile();
  }, [sending, closeForms, openProfile]);

  return (
    <PullReveal
      ref={screenRef}
      className="h-full"
      enabled={!keyboardOpen && !quick.charge.open && !quick.split.open}
      hint={view === "profile" ? PROFILE_HINT : CHAT_HINT}
      onPull={view === "profile" ? closeProfile : showProfile}
    >
      <LayoutGroup>
        <div
          className="isolate mx-auto flex h-full min-h-0 w-full max-w-lg flex-col md:max-w-2xl"
          inert={view === "profile"}
          aria-hidden={view === "profile"}
        >
          <ConversationHeader
            counterparty={person}
            departed={counterparty.status === "departed"}
            avatarButtonRef={avatarButtonRef}
            onShowProfile={showProfile}
          />
          {isGroupArchived(dm) && <ArchivedGroupBanner groupId={groupId} kind="conversation" />}
          {declined && <ClosedConversationNotice />}
          <ConversationMoneyStrip
            groupId={groupId}
            meId={me.id}
            counterparty={counterparty}
            declined={declined}
            locked={locked}
            moneyRead={moneyRead}
            netCents={netCents}
            debtRows={debtRows}
            retrying={refreshing}
            onRetry={() => refresh([groupId])}
          />
          <ChatHistoryError history={history} />
          {(history.errorCode === null || !history.empty) && (
            <div className="flex min-h-0 flex-1 flex-col justify-center">
              <ChatThread
                groupId={groupId}
                meId={me.id}
                messages={messages}
                events={events}
                settlements={locked ? NO_MONEY_ROWS : dm.settlements}
                expenses={locked ? NO_MONEY_ROWS : dm.recentExpenses}
                nameOf={nameOf}
                profileOf={profileOf}
                showSenderNames={false}
                loading={history.loading}
                hasMore={conversation?.messageCursor !== null || conversation?.eventCursor !== null}
                acknowledgeThroughId={readableThroughId}
                onRenderedThrough={handleRenderedThrough}
                onLoadMore={history.loadOlder}
                pendingRoomId={pendingRoomId}
                onOpenRoom={openRoom}
                moneyHidden={locked}
                onOpenPerson={(id) => {
                  if (id === person.id) showProfile();
                }}
              />
            </div>
          )}
          {counterparty.status === "accepted" && !declined && locked && (
            <ChatInput key={quick.scope} groupId={groupId} onSend={handleSend} onError={handleSendError} />
          )}
          {counterparty.status === "accepted" && !declined && !locked && (
            <ConversationComposer me={me} groupId={groupId} counterparty={person} quick={quick} />
          )}
        </div>
        <AnimatePresence initial={false}>
          {view === "profile" && (
            <ViewLayer
              key="profile"
              className="absolute inset-x-0 top-0 z-10 min-h-full bg-background"
              variants={reduced ? fade : viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <PersonProfile
                userId={person.id}
                onBack={closeProfile}
                onMessage={closeProfile}
                heroLayoutId={reduced ? undefined : personHeroLayoutId(person.id)}
              />
            </ViewLayer>
          )}
        </AnimatePresence>
      </LayoutGroup>
    </PullReveal>
  );
}
