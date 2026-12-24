"use client";

import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { inviteMember } from "@/groups/application/invite-member";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import type { Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

const COLLAPSED_GROUP_COUNT = 3;

function InviteRow({ group, person, displayName }: { group: GroupSnapshot; person: Person; displayName: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const { id, name } = group.group;
  const invited = state === "sent" || memberOf(group.members, person.id)?.status === "invited";

  const invite = async () => {
    haptics.tap();
    setState("sending");
    try {
      await inviteMember(id, person.id);
      haptics.success();
      setState("sent");
    } catch (error) {
      haptics.error();
      toast.error(requestErrorMessage(error));
      setState("idle");
    }
  };

  return (
    <ListRow
      className="min-h-14 py-1.5"
      title={name}
      leading={<GroupAvatar name={name} groupId={id} avatar={group.overview?.avatar} size="sm" />}
      trailingAlign="center"
      trailing={
        <>
          <span role="status" className="text-xs text-muted-foreground empty:absolute">{invited && "Convite enviado"}</span>
          {!invited && (
            <IconButton
              aria-label={`Chamar ${displayName} pra ${name}`}
              pending={state === "sending"}
              className="-mr-1 text-primary-text large-text:size-[44px]"
              onClick={() => void invite()}
            >
              <span className="flex size-8 items-center justify-center rounded-full bg-primary/15">
                <Plus className="size-4" aria-hidden="true" />
              </span>
            </IconButton>
          )}
        </>
      }
    />
  );
}

export interface PersonInviteSectionProps {
  person: Person;
  displayName: string;
  groups: GroupSnapshot[];
}

export function PersonInviteSection({ person, displayName, groups }: PersonInviteSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    list.current?.querySelectorAll("[data-slot=list-row]")[COLLAPSED_GROUP_COUNT]?.querySelector("button")?.focus();
  }, [expanded]);

  const visible = expanded ? groups : groups.slice(0, COLLAPSED_GROUP_COUNT);
  return (
    <section aria-label="Chamar pra um grupo">
      <SectionHeading title="Chamar pra um grupo" />
      <SectionCard ref={list}>
        {visible.map((group) => (
          <InviteRow key={group.group.id} group={group} person={person} displayName={displayName} />
        ))}
        {visible.length < groups.length && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full rounded-none border-t border-border text-xs text-muted-foreground"
            onClick={() => {
              haptics.selectionChanged();
              setExpanded(true);
            }}
          >
            Ver todos ({groups.length})
          </Button>
        )}
      </SectionCard>
    </section>
  );
}
