import { AnimatePresence } from "framer-motion";
import { useCallback, useState } from "react";
import { sendMessage } from "@/conversations/application/send-message";
import { ChatAiInput, type SendOutcome } from "@/conversations/ui/composer/chat-ai-input";
import { ConversationQuickActions } from "@/conversations/ui/quick-actions/conversation-quick-actions";
import { QuickChargeSheet } from "@/conversations/ui/quick-actions/quick-charge-sheet";
import { QuickSplitSheet } from "@/conversations/ui/quick-actions/quick-split-sheet";
import type { QuickExpenses } from "@/conversations/ui/quick-actions/use-quick-expenses";
import type { Me, Person } from "@/people/domain/person";
import { requestErrorMessage } from "@/shared/kernel/request-error";

type ConversationComposerProps = { me: Me; groupId: string; counterparty: Person; quick: QuickExpenses };

/** The message field, and the forms that add an expense from it. */
export function ConversationComposer({ me, groupId, counterparty, quick }: ConversationComposerProps) {
  const [chargeAnchor, setChargeAnchor] = useState<HTMLElement | null>(null);
  const { charge, split, scope, sending } = quick;

  const send = useCallback(
    async (content: string, clientId: string): Promise<SendOutcome> => {
      try {
        await sendMessage(groupId, content, clientId);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: requestErrorMessage(error) };
      }
    },
    [groupId],
  );

  return (
    <>
      <AnimatePresence>
        {charge.open && (
          <QuickChargeSheet
            key={scope}
            counterpartyName={counterparty.name}
            counterpartyHandle={counterparty.handle}
            currentUserHandle={me.handle}
            onConfirm={quick.confirmCharge}
            onEdit={quick.editDraft}
            onDismiss={() => {
              if (charge.status !== "confirming") charge.close();
            }}
            onLeavePending={charge.close}
            status={charge.status}
            errorMessage={charge.errorMessage}
            frozen={charge.frozen}
            anchor={chargeAnchor}
          />
        )}
      </AnimatePresence>
      {split.open && (
        <QuickSplitSheet
          key={`split:${scope}`}
          onClose={split.close}
          currentUserId={me.id}
          currentUserHandle={me.handle}
          counterparty={counterparty}
          onConfirm={quick.confirmSplit}
          status={split.status}
          errorMessage={split.errorMessage}
          frozen={split.frozen}
        />
      )}
      <ChatAiInput
        key={scope}
        groupId={groupId}
        members={[
          { handle: me.handle, name: me.name },
          { handle: counterparty.handle, name: counterparty.name },
        ]}
        onSend={send}
        onConfirmDraft={quick.confirmDraft}
        onEditDraft={quick.editDraft}
        pendingDraft={quick.pendingDraft}
        actions={
          <ConversationQuickActions
            onCharge={(trigger) => {
              if (sending) return;
              split.close();
              setChargeAnchor(trigger);
              charge.toggle();
            }}
            onSplit={() => {
              if (sending) return;
              charge.close();
              split.toggle();
            }}
          />
        }
      />
    </>
  );
}
