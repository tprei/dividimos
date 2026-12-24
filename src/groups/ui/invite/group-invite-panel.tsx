"use client";

import { motion } from "framer-motion";
import { Search, UserPlus, X } from "lucide-react";
import { useState } from "react";
import toast from "react-hot-toast";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";
import { popIn } from "@/shared/ui/animations";
import { haptics } from "@/shared/device/haptics";
import { lookupUserByHandle } from "@/groups/application/find-person";
import { inviteMember } from "@/groups/application/invite-member";
import type { GroupMember } from "@/groups/domain/group";
import type { UserProfile } from "@/people/domain/person";

interface InviteByHandlePanelProps {
  groupId: string;
  members: GroupMember[];
  onClose: () => void;
  onInvited: () => void;
}

export function InviteByHandlePanel({ groupId, members, onClose, onInvited }: InviteByHandlePanelProps) {
  const [handleInput, setHandleInput] = useState("");
  const [lookupResult, setLookupResult] = useState<UserProfile | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [searching, setSearching] = useState(false);
  const [inviting, setInviting] = useState(false);

  const handleLookup = async () => {
    const handle = handleInput.toLowerCase().replace(/^@/, "").trim();
    if (!handle || searching) return;

    setSearching(true);
    setLookupResult(null);
    setLookupError("");

    try {
      const profile = await lookupUserByHandle(handle);
      if (!profile) {
        setLookupError(`Nenhum usuário encontrado com @${handle}`);
      } else if (members.some((m) => m.userId === profile.id)) {
        setLookupError("Já tá no grupo");
      } else {
        setLookupResult(profile);
      }
    } catch (e) {
      setLookupError(ledgerErrorMessage(e));
    } finally {
      setSearching(false);
    }
  };

  const handleInvite = async () => {
    if (!lookupResult || inviting) return;
    setInviting(true);
    try {
      await inviteMember(groupId, lookupResult.id);
      toast.success(`Convite enviado para @${lookupResult.handle}`);
      onInvited();
    } catch (e) {
      toast.error(ledgerErrorMessage(e));
    } finally {
      setInviting(false);
    }
  };

  return (
    <motion.div
      variants={popIn}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="overflow-hidden rounded-2xl border bg-card p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold">Convidar por @handle</span>
        <Button variant="ghost" size="icon" aria-label="Fechar convite por handle"
          onClick={() => {
            onClose();
            setLookupResult(null);
            setLookupError("");
          }}
          className="-my-2 -mr-2 text-muted-foreground"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            @
          </span>
          <Input
            className="pl-7"
            aria-label="Handle da pessoa"
            placeholder="handle do usuario"
            value={handleInput}
            onChange={(e) => {
              setHandleInput(e.target.value.replace(/ /g, "."));
              setLookupResult(null);
              setLookupError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && handleLookup()}
          />
        </div>
        <Button
          size="icon"
          variant="outline"
          onClick={handleLookup}
          disabled={!handleInput.trim()}
          pending={searching}
          aria-label="Buscar handle"
        >
          <Search />
        </Button>
      </div>

      {lookupError && (
        <p role="alert" className="mt-2 text-sm text-destructive-text">{lookupError}</p>
      )}

      {lookupResult && (
        <motion.div
          variants={popIn}
          initial="hidden"
          animate="visible"
          data-testid="lookup-result"
          className="mt-3 flex items-center gap-3 rounded-xl border bg-muted/30 p-3"
        >
          <UserAvatar
            id={lookupResult.id}
            name={lookupResult.name}
            avatarUrl={lookupResult.avatarUrl}
            size="sm"
            isBot={lookupResult.isBot}
          />
          <div className="min-w-0 flex-1">
            <p title={lookupResult.name} className="truncate text-base font-semibold">{lookupResult.name}</p>
            <p title={`@${lookupResult.handle}`} className="truncate text-xs text-muted-foreground">
              @{lookupResult.handle}
            </p>
          </div>
          <Button
            size="sm"
            className="shrink-0 gap-1"
            onClick={() => { haptics.tap(); void handleInvite(); }}
            pending={inviting}
            pendingLabel="Convidando…"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Convidar
          </Button>
        </motion.div>
      )}
    </motion.div>
  );
}
