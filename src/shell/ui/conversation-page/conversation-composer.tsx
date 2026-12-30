import { useCallback } from "react";
import { sendMessage } from "@/conversations/application/send-message";
import { ChatAiInput, type SendOutcome } from "@/conversations/ui/composer/chat-ai-input";
import { QuickExpenseForms, quickExpenseItems } from "@/conversations/ui/quick-actions/quick-expense-forms";
import { type QuickExpenses, useQuickDraft } from "@/conversations/ui/quick-actions/use-quick-expenses";
import type { Me, Person } from "@/people/domain/person";
import { requestErrorMessage } from "@/shared/kernel/request-error";

type ConversationComposerProps = { me: Me; groupId: string; counterparty: Person; quick: QuickExpenses };

/** The message field, and the forms that add an expense from it. */
export function ConversationComposer({ me, groupId, counterparty, quick }: ConversationComposerProps) {
  const { pendingDraft, startDraft, confirmDraft, editDraft } = useQuickDraft({ me, groupId, counterparty });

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
      <QuickExpenseForms quick={quick} />
      <ChatAiInput
        key={quick.scope}
        groupId={groupId}
        members={[
          { handle: me.handle, name: me.name },
          { handle: counterparty.handle, name: counterparty.name },
        ]}
        onSend={send}
        onStartDraft={startDraft}
        onConfirmDraft={confirmDraft}
        onEditDraft={editDraft}
        pendingDraft={pendingDraft}
        menu={quickExpenseItems(quick)}
      />
    </>
  );
}
