"use client";

import { MessageSquarePlus, Search, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { BrandMark } from "@/components/shared/brand-mark";
import { ContactRowSkeleton } from "@/components/shared/skeleton";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useMe } from "@/hooks/use-me";
import { lookupUserByHandle } from "@/people/application/find-person";
import { dmErrorMessage, getOrCreateDm } from "@/conversations/application/start-direct-message";
import { useAppStore } from "@/stores/app-store";
import type { UserProfile } from "@/people/domain/person";
import { ConversationShareModal } from "./conversation-share-modal";

type HandleSearch = { handle: string; result: UserProfile | "not_found" | "failed" };

export function NewConversationButton({ inline = false, label }: { inline?: boolean; label?: string }) {
  const router = useRouter();
  const me = useMe();
  const groupOrder = useAppStore((s) => s.groupOrder);
  const groups = useAppStore((s) => s.groups);
  const [open, setOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [handleInput, setHandleInput] = useState("");
  const [handleSearch, setHandleSearch] = useState<HandleSearch | null>(null);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const debounceRef = useRef<number | undefined>(undefined);
  const handle = handleInput.trim().replace(/^@/, "");
  const showSearchSection = handle.length >= 2;
  const searchResult = handleSearch?.handle === handle ? handleSearch.result : null;
  const searching = showSearchSection && me !== null && searchResult === null;

  const { knownContacts, existingDmIds } = useMemo(() => {
    const contacts = new Map<string, UserProfile>();
    const dmIds = new Set<string>();
    if (me) {
      for (const groupId of groupOrder) {
        const snapshot = groups[groupId];
        if (!snapshot) continue;
        if (snapshot.group.kind === "dm") {
          const other = snapshot.members.find((m) => m.userId !== me.id);
          const counterpartId = other?.userId ?? snapshot.dmCounterparty?.id;
          if (counterpartId) dmIds.add(counterpartId);
          continue;
        }
        for (const member of snapshot.members) {
          if (member.userId === me.id || member.status !== "accepted") continue;
          if (!contacts.has(member.userId)) {
            contacts.set(member.userId, member.user);
          }
        }
      }
    }
    return { knownContacts: [...contacts.values()], existingDmIds: dmIds };
  }, [me, groupOrder, groups]);

  useEffect(() => {
    if (!open) return;
    setHandleInput("");
  }, [open]);

  useEffect(() => {
    if (handle.length < 2 || !me) return;

    let stale = false;
    clearTimeout(debounceRef.current);

    debounceRef.current = window.setTimeout(() => {
      lookupUserByHandle(handle)
        .then((profile) => {
          if (stale) return;
          setHandleSearch({ handle, result: !profile || profile.id === me.id ? "not_found" : profile });
        })
        .catch(() => {
          if (!stale) setHandleSearch({ handle, result: "failed" });
        });
    }, 500);

    return () => {
      stale = true;
      clearTimeout(debounceRef.current);
    };
  }, [handle, me, lookupAttempt]);

  const handleSelect = useCallback(
    async (userId: string) => {
      setCreatingId(userId);
      try {
        await getOrCreateDm(userId);
        setOpen(false);
        router.push(`/app/conversations/${userId}`);
      } catch (error) {
        toast.error(dmErrorMessage(error));
      } finally {
        setCreatingId(null);
      }
    },
    [router],
  );

  const hasExistingDm = useCallback(
    (userId: string) => existingDmIds.has(userId),
    [existingDmIds],
  );

  return (
    <>
      {inline ? (
        <Button
          type="button"
          variant={label ? "default" : "ghost"}
          size={label ? "default" : "icon"}
          className={label ? "gap-2" : undefined}
          onClick={() => setOpen(true)}
          aria-label={label ?? "Nova conversa"}
        >
          <MessageSquarePlus className="h-5 w-5" />
          {label}
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-24 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95"
          aria-label="Nova conversa"
        >
          <MessageSquarePlus className="h-6 w-6" />
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader className="shrink-0">
            <DialogTitle>Nova conversa</DialogTitle>
          </DialogHeader>
          {/* The handle field stays outside the scroller so it remains visible
              above the keyboard while results scroll underneath it. */}
          <div className="mt-2 shrink-0">
            <div className="relative">
              <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted-foreground fine-only:text-sm">@</span>
              <Input
                autoFocus
                placeholder="buscar por handle"
                value={handleInput}
                onChange={(e) => setHandleInput(e.target.value.replace(/ /g, "."))}
                className="pr-9 pl-7"
              />
              {searching ? (
                <BrandMark state="working" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" />
              ) : (
                <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {showSearchSection && (
              <div className="mt-3">
                {searching && (
                  <div role="status" aria-label="Buscando…">
                    <ContactRowSkeleton />
                  </div>
                )}
                {searchResult === "not_found" && (
                  <p className="text-sm text-muted-foreground">
                    Nenhum usuário encontrado com @{handle}
                  </p>
                )}
                {searchResult === "failed" && (
                  <div role="alert" className="flex items-center justify-between gap-3">
                    <p className="text-sm text-muted-foreground">Não foi possível buscar esse @handle.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setHandleSearch(null);
                        setLookupAttempt((attempt) => attempt + 1);
                      }}
                    >
                      Tentar de novo
                    </Button>
                  </div>
                )}
                {searchResult && searchResult !== "not_found" && searchResult !== "failed" && (
                  <button
                    type="button"
                    onClick={() => void handleSelect(searchResult.id)}
                    disabled={creatingId !== null}
                    aria-busy={creatingId === searchResult.id}
                    className="flex w-full items-center gap-3 rounded-xl border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-50"
                  >
                    <UserAvatar
                      id={searchResult.id}
                      name={searchResult.name}
                      avatarUrl={searchResult.avatarUrl}
                      size="sm"
                      isBot={searchResult.isBot}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{searchResult.name}</p>
                      <p className="text-xs text-muted-foreground">@{searchResult.handle}</p>
                      {hasExistingDm(searchResult.id) ? (
                        <p className="text-xs text-muted-foreground">Conversa já existe</p>
                      ) : (
                        knownContacts.every((c) => c.id !== searchResult.id) && (
                          <div className="mt-0.5 flex items-center gap-1 text-xs text-contact-warning">
                            <TriangleAlert className="h-3 w-3" />
                            Novo contato — será necessário confirmar o convite
                          </div>
                        )
                      )}
                    </div>
                    {creatingId === searchResult.id && (
                      <BrandMark state="working" className="size-5" />
                    )}
                  </button>
                )}
              </div>
            )}

            {(knownContacts.length > 0) && (
              <div className="mt-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Conhecidos
                </p>
                <div className="space-y-1">
                  {knownContacts.map((contact) => (
                    <button
                      key={contact.id}
                      type="button"
                      onClick={() => void handleSelect(contact.id)}
                      disabled={creatingId !== null}
                      aria-busy={creatingId === contact.id}
                      className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted/50 disabled:opacity-50"
                    >
                      <UserAvatar id={contact.id} name={contact.name} avatarUrl={contact.avatarUrl} size="sm" isBot={contact.isBot} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{contact.name}</p>
                        <p className="text-xs text-muted-foreground">@{contact.handle}</p>
                      </div>
                      {creatingId === contact.id && (
                        <BrandMark state="working" className="size-5" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {knownContacts.length === 0 && !showSearchSection && (
              <div className="mt-4 py-4 text-center">
                <p className="text-sm text-muted-foreground">
                  Busque por @handle para iniciar uma conversa
                </p>
              </div>
            )}
          </div>

          <div className="mt-4 shrink-0">
            <Button variant="outline" className="w-full" onClick={() => { setOpen(false); setShareOpen(true); }}>
              Compartilhar meu perfil
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {me && <ConversationShareModal open={shareOpen} onClose={() => setShareOpen(false)} handle={me.handle} />}
    </>
  );
}
