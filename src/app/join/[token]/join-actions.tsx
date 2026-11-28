"use client";

import { Loader2, LogIn, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";
import { useLinkRecipient } from "@/hooks/use-link-recipient";
import { joinViaLink } from "@/lib/sync/mutations-group";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { haptics } from "@/hooks/use-haptics";

interface JoinActionsProps {
  token: string;
  userId: string | null;
  preview: { groupId: string | null; currentEpoch: number | null; sealedKeyring: string | null } | null;
}

export function JoinActions({ token, userId, preview }: JoinActionsProps) {
  const router = useRouter();
  const { view, matches, verify, signIn } = useLinkRecipient({ kind: "invite", token }, userId);
  const [result, setResult] = useState<{
    id: number;
    joining?: boolean;
    error?: string;
    existingGroupId?: string;
  } | null>(null);

  if (view === "reopen") return <p role="alert" className="text-sm text-destructive-text">Reabra o link do convite.</p>;
  if (preview === null) {
    return (
      <Link href={userId ? "/app" : "/auth"} className={cn(buttonVariants(), "mt-6 w-full")}>
        {userId ? "Ir para o início" : "Entrar no Dividimos"}
      </Link>
    );
  }
  if (view === null) return null;
  const linkKey = view.link?.kind === "invite" ? view.link.linkKey : null;
  if (linkKey === null) {
    return (
      <p role="alert" className="text-sm text-destructive-text">
        Esse link está incompleto. Peça o link completo a quem te convidou.
      </p>
    );
  }

  const { joining, error, existingGroupId } = result?.id === view.id ? result : {};
  const handleJoin = async () => {
    if (view.userId === null) {
      await signIn(view, (path) => router.push(path));
      return;
    }
    if (!(await verify(view)) || !matches(view)) return;
    if (existingGroupId) {
      router.push(`/app/groups/${existingGroupId}`);
      return;
    }
    setResult({ id: view.id, joining: true });
    try {
      const ack = await joinViaLink(token, {
        linkKey,
        preview,
        isCurrent: () => matches(view),
      });
      if (!(await verify(view)) || !matches(view)) return;
      haptics.success();
      if (ack.eventId === null) setResult({ id: view.id, existingGroupId: ack.groupId });
      else router.push(`/app/groups/${ack.groupId}`);
    } catch (error) {
      if (!(await verify(view)) || !matches(view)) return;
      haptics.error();
      setResult({ id: view.id, error: ledgerErrorMessage(error) });
    }
  };

  return (
    <div className="space-y-3">
      {existingGroupId && <p role="status" className="text-sm text-muted-foreground">Você já faz parte deste grupo.</p>}
      <Button
        className="w-full gap-2"
        size="lg"
        onClick={handleJoin}
        disabled={joining}
      >
        {joining ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : view.userId === null ? (
          <LogIn className="h-4 w-4" />
        ) : (
          <UserPlus className="h-4 w-4" />
        )}
        {existingGroupId ? "Abrir grupo" : joining ? "Entrando…" : "Entrar no grupo"}
      </Button>
      {error && (
        <p role="alert" className="text-center text-sm text-destructive-text">{error}</p>
      )}
    </div>
  );
}
