"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { retryNudgeDispatch, sendNudge } from "@/settlements/application/nudge";
import { requestErrorMessage, RequestError } from "@/shared/kernel/request-error";
import { nudgeRetryMessage } from "@/shell/ui/home/nudge-retry-toast";

export function useDashboardNudge() {
  /**
   * Reminder lifecycle per counterparty, keyed `${groupId}:${counterpartyId}`.
   * Session-scoped on purpose: the RPC's 24h cooldown is the real authority,
   * this only stops the button from looking idle after it fired.
   */
  const [nudgeStates, setNudgeStates] = useState<
    Record<string, "sending" | "sent">
  >({});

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
        (t) =>
          nudgeRetryMessage(() => {
            toast.loading("Enviando lembrete…", { id: t.id });
            settle("sending");
            void retryNudgeDispatch(eventId, groupId).then((result) => {
              if (result === "delivered") {
                settle("sent");
                toast.success("Lembrete enviado", { id: t.id });
              } else if (result === "suppressed") {
                settle("sent");
                toast.success("Lembrete registrado", { id: t.id });
              } else if (result === "unavailable") {
                settle(null);
                toast.error("A outra pessoa não tem notificações ativas.", { id: t.id });
              } else {
                settle(null);
                toast.error("Ainda não conseguimos entregar.", { id: t.id });
              }
            });
          }),
        { duration: 8000 }
      );
    } catch (error) {
      // A cooldown means today's reminder already went out, so the button
      // must stay spent rather than invite a second pointless attempt.
      settle(
        error instanceof RequestError && error.code === "nudge_cooldown"
          ? "sent"
          : null
      );
      toast.error(requestErrorMessage(error));
    }
  };

  return { nudgeStates, handleNudge };
}
