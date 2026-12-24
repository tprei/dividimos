"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { useMe } from "@/people/ui/use-me";
import { findPersonByHandle } from "@/groups/application/find-person";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import type { Person } from "@/people/domain/person";
import { ConversationShareModal } from "./conversation-share-modal";
import { useKnownContacts } from "@/conversations/ui/list/use-known-contacts";
import { NewConversationTrigger } from "@/conversations/ui/list/new-conversation-trigger";
import { HandleSearchField } from "@/conversations/ui/list/handle-search-field";
import { PersonSearchResults } from "@/conversations/ui/list/person-search-results";
import { KnownContactsList } from "@/conversations/ui/list/known-contacts-list";

export type HandleSearchResult = Person | "not_found" | "failed";
type HandleSearch = { handle: string; result: HandleSearchResult };

export function NewConversationButton({ inline = false, label }: { inline?: boolean; label?: string }) {
  const router = useRouter();
  const me = useMe();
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
  const { knownContacts, existingDmIds } = useKnownContacts({ me });

  useEffect(() => {
    if (!open) return;
    setHandleInput("");
  }, [open]);

  useEffect(() => {
    if (handle.length < 2 || !me) return;

    let stale = false;
    clearTimeout(debounceRef.current);

    debounceRef.current = window.setTimeout(() => {
      findPersonByHandle(handle)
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
        await startDirectMessage(userId);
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

  return (
    <>
      <NewConversationTrigger inline={inline} label={label} onOpen={() => setOpen(true)} />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader className="shrink-0">
            <DialogTitle>Nova conversa</DialogTitle>
          </DialogHeader>
          {/* The handle field stays outside the scroller so it remains visible
              above the keyboard while results scroll underneath it. */}
          <HandleSearchField
            value={handleInput}
            onValueChange={setHandleInput}
            searching={searching}
          />

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {showSearchSection && (
              <PersonSearchResults
                searching={searching}
                result={searchResult}
                handle={handle}
                onRetry={() => {
                  setHandleSearch(null);
                  setLookupAttempt((attempt) => attempt + 1);
                }}
                creatingId={creatingId}
                existingDmIds={existingDmIds}
                knownContacts={knownContacts}
                onSelect={handleSelect}
              />
            )}

            {(knownContacts.length > 0) && (
              <KnownContactsList
                contacts={knownContacts}
                creatingId={creatingId}
                onSelect={handleSelect}
              />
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
