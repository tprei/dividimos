"use client";

import "@/account/application/connect-contexts";
import { MessageCircle, Split } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import toast from "react-hot-toast";
import { Button } from "@/shared/ui/button";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { getAuthGeneration } from "@/shared/backend/session";
import { rememberContactKey } from "@/keys/application/trusted-keys";
import { useStartExpenseWithPerson } from "@/expenses/ui/wizard/use-start-expense-with-person";
import { useAppStore } from "@/store/app-store";
import type { ActiveAccountKey } from "@/people/domain/account-key";

interface ProfileActionProps {
  targetUserId: string;
  /** The key the profile lookup returned; the directory hides it from someone who shares no group yet. */
  targetKey: ActiveAccountKey | null;
}

function useBlockedByMe(targetUserId: string): boolean {
  return useAppStore((s) => s.blockedUsers.some((user) => user.id === targetUserId));
}

export function SendMessageButton({ targetUserId, targetKey }: ProfileActionProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const blocked = useBlockedByMe(targetUserId);

  const handleSendMessage = async () => {
    setLoading(true);
    try {
      rememberContactKey(targetUserId, targetKey, getAuthGeneration());
      await startDirectMessage(targetUserId);
      router.push(`/app/conversations/${targetUserId}`);
    } catch (error) {
      toast.error(dmErrorMessage(error));
      setLoading(false);
    }
  };

  if (blocked) return null;

  return (
    <Button
      onClick={handleSendMessage}
      pending={loading}
      pendingLabel="Abrindo conversa…"
      variant="outline"
      className="w-full gap-2"
      size="lg"
    >
      <MessageCircle className="size-5" />
      Enviar mensagem
    </Button>
  );
}

export function SplitBillButton({ targetUserId, targetKey }: ProfileActionProps) {
  const { startBill, starting } = useStartExpenseWithPerson();
  const blocked = useBlockedByMe(targetUserId);

  if (blocked) return null;

  return (
    <Button
      onClick={() => {
        rememberContactKey(targetUserId, targetKey, getAuthGeneration());
        void startBill(targetUserId);
      }}
      disabled={starting !== null}
      pending={starting === "bill"}
      pendingLabel="Abrindo conta…"
      className="w-full gap-2"
      size="lg"
    >
      <Split className="size-5" />
      Dividir uma conta
    </Button>
  );
}
