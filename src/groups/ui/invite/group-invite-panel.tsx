"use client";

import { motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import type { GroupMember } from "@/groups/domain/group";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { fade, popIn } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { IconButton } from "@/shared/ui/icon-button";
import { Input } from "@/shared/ui/input";
import { InviteButton } from "@/shared/ui/invite-button";
import { SectionCard } from "@/shared/ui/section-card";
import { ContactRowSkeleton } from "@/shared/ui/skeleton";
import { useGroupInvitePicker } from "./use-group-invite-picker";
import type { HandleLookup } from "./use-handle-lookup";

interface GroupInvitePanelProps {
  groupId: string;
  members: GroupMember[];
  onClose: () => void;
  onInvited: () => void;
}

const UNAVAILABLE_TEXT = {
  member: "Essa pessoa já está no grupo.",
  invited: "Essa pessoa já tem convite pendente.",
  blocked: "Você bloqueou essa pessoa. Para convidar, desbloqueie em Configurações.",
};

const LIST_ACTION_CLASS =
  "h-auto min-h-11 w-full gap-1.5 rounded-none border-0 border-t border-border py-2 whitespace-normal text-primary-text hover:text-primary-text focus-visible:ring-inset motion-safe:active:scale-100";

interface NoticeState {
  query: string;
  people: readonly Person[];
  lookup: HandleLookup;
  implicitHandle: string | null;
  unavailable: keyof typeof UNAVAILABLE_TEXT | null;
}

function noticeText({ query, people, lookup, implicitHandle, unavailable }: NoticeState): string | null {
  if (unavailable !== null) return UNAVAILABLE_TEXT[unavailable];
  if (lookup.status === "not_found") return `Ninguém com @${lookup.handle}`;
  if (lookup.status === "failed") return `Não foi possível buscar @${lookup.handle}.`;
  const typed = query.trim();
  if (typed === "" || people.length > 0 || implicitHandle !== null || lookup.status !== "idle") return null;
  return typed.startsWith("@")
    ? "Digite o @ completo da pessoa, sem acentos nem espaços."
    : "Ninguém com esse nome. Digite o @ completo da pessoa.";
}

interface InvitePersonRowProps {
  person: Person;
  label: string;
  pending: boolean;
  disabled: boolean;
  onInvite: () => void;
}

function InvitePersonRow({ person, label, pending, disabled, onInvite }: InvitePersonRowProps) {
  return (
    <div className="flex items-center gap-x-3 gap-y-1 py-1.5 pr-3 pl-4 large-text:max-[440px]:flex-wrap">
      <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" isBot={person.isBot} />
      <div className="min-w-0 flex-1 large-text:max-[440px]:basis-2/3">
        <p title={person.name} className="line-clamp-2 text-base leading-5 font-semibold wrap-anywhere">
          {person.name}
        </p>
        <p className="text-xs leading-4 text-muted-foreground wrap-anywhere">@{person.handle}</p>
      </div>
      <InviteButton
        aria-label={pending ? `Convidando ${label}…` : `Convidar ${label}`}
        pending={pending}
        disabled={disabled}
        onClick={onInvite}
        className="large-text:max-[440px]:ml-auto"
      />
    </div>
  );
}

export function GroupInvitePanel({ groupId, members, onClose, onInvited }: GroupInvitePanelProps) {
  const picker = useGroupInvitePicker({ groupId, members, onInvited });
  const { query, setQuery, people, hasMore, showMore, lookup, retry, implicitHandle, unavailable, invitingId, invite } =
    picker;
  const { keyboardOpen } = useAppViewport();
  const reduceMotion = useReducedMotion();
  const panelRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!keyboardOpen || document.activeElement !== inputRef.current) return;
    panelRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [keyboardOpen, query]);

  const idle = query.trim() === "";
  const failed = lookup.status === "failed";
  const found = lookup.status === "found" && unavailable === null ? lookup.profile : null;
  const rows = found === null ? people : [found, ...people];
  const labels = displayNames(rows, { style: "full" });
  const notice = noticeText(picker);

  const focusResults = () => resultsRef.current?.focus({ preventScroll: true });
  const clearQuery = () => {
    setQuery("");
    inputRef.current?.focus();
  };
  const submitSearch = () => {
    if (failed) retry();
    else if (implicitHandle !== null) setQuery(`@${implicitHandle}`);
    else if (rows.length > 0) focusResults();
  };
  const revealMore = () => {
    const shown = people.length;
    flushSync(showMore);
    resultsRef.current?.querySelectorAll("button")[shown]?.focus();
  };

  return (
    <motion.section
      ref={panelRef}
      aria-label="Convidar pro grupo"
      variants={reduceMotion ? fade : popIn}
      initial="hidden"
      animate="visible"
      exit="exit"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        if (query === "") onClose();
        else clearQuery();
      }}
      className="scroll-mt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+0.75rem)]"
    >
      <SectionCard>
        <form
          role="search"
          className="relative p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitSearch();
          }}
        >
          <Search
            className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={inputRef}
            aria-label="Buscar pessoas"
            placeholder={idle && people.length === 0 ? "@handle da pessoa" : "Nome ou @handle"}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="pr-12 pl-9"
          />
          {query !== "" && (
            <IconButton
              aria-label="Limpar busca"
              onClick={clearQuery}
              className="absolute top-3 right-3 text-muted-foreground"
            >
              <X aria-hidden="true" />
            </IconButton>
          )}
        </form>
        <div
          ref={resultsRef}
          role="group"
          aria-label="Pessoas para convidar"
          tabIndex={-1}
          className="relative max-h-[clamp(7rem,calc(var(--app-viewport-height)-6rem-var(--safe-area-inset-top,env(safe-area-inset-top,0px))-var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))),24rem)] overflow-y-auto outline-none"
        >
          {rows.length > 0 && (
            <div className="border-t border-border">
              {idle && <p className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">Pessoas recentes</p>}
              <ul className="divide-y divide-border">
                {rows.map((person) => (
                  <li key={person.id} data-testid={person === found ? "lookup-result" : undefined}>
                    <InvitePersonRow
                      person={person}
                      label={labels.get(person.id) ?? person.name}
                      pending={invitingId === person.id}
                      disabled={invitingId !== null}
                      onInvite={() => {
                        haptics.tap();
                        void invite(person);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-x-3",
              notice !== null && "min-h-14 border-t border-border px-4 py-1.5",
            )}
          >
            <div
              role="status"
              aria-label={lookup.status === "loading" ? `Buscando @${lookup.handle}` : undefined}
              className="min-w-0 flex-1 basis-40"
            >
              {lookup.status === "loading" && (
                <div className="border-t border-border px-2 py-1">
                  <ContactRowSkeleton />
                </div>
              )}
              {found !== null && <span className="sr-only">Perfil encontrado</span>}
              {notice !== null && (
                <p
                  className={cn(
                    "py-2 text-sm wrap-anywhere",
                    failed ? "text-destructive-text" : "text-muted-foreground",
                  )}
                >
                  {notice}
                </p>
              )}
            </div>
            {failed && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  focusResults();
                  retry();
                }}
              >
                Tentar de novo
              </Button>
            )}
          </div>
          {implicitHandle !== null && (
            <Button
              variant="ghost"
              className={LIST_ACTION_CLASS}
              onClick={() => {
                focusResults();
                setQuery(`@${implicitHandle}`);
              }}
            >
              <Search aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere">Buscar @{implicitHandle}</span>
            </Button>
          )}
        </div>
        {hasMore && (
          <Button variant="ghost" className={LIST_ACTION_CLASS} onClick={revealMore}>
            Ver mais pessoas
            <ChevronDown aria-hidden="true" />
          </Button>
        )}
      </SectionCard>
    </motion.section>
  );
}
