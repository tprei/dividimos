"use client";

import { Check } from "lucide-react";
import { useMemo } from "react";
import type { DivideLeftoversInput, RoomSnapshot } from "@/rooms/domain/room";
import { peopleLabel, projectRoomMoney } from "@/rooms/domain/room-preview";
import { RoomFooter, roomFooterActionClass } from "@/rooms/ui/board/room-footer";
import { RoomNotice, type RoomBoardNotice } from "@/rooms/ui/board/room-notice";
import { LeftoverItems } from "@/rooms/ui/leftovers/leftover-items";
import { LeftoverPeople } from "@/rooms/ui/leftovers/leftover-people";
import { LeftoverStatement } from "@/rooms/ui/leftovers/leftover-statement";
import { useLeftoverSplit } from "@/rooms/ui/leftovers/use-leftover-split";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";

export type RoomLeftoverItemRevision = DivideLeftoversInput["items"][number];

export interface RoomLeftoversProps {
  room: RoomSnapshot;
  connected: boolean;
  pending: boolean;
  error?: string | null;
  notice?: RoomBoardNotice | null;
  onBack: () => void;
  onSplit: (items: RoomLeftoverItemRevision[], participantIds: string[]) => void;
}

export function RoomLeftovers({ room, connected, pending, error = null, notice = null, onBack, onSplit }: RoomLeftoversProps) {
  const split = useLeftoverSplit(room);
  const { checked, chosen, leftovers } = split;
  const money = useMemo(() => {
    const projection = projectRoomMoney(room);
    return projection.ok ? projection.value : null;
  }, [room]);
  const locked = pending || !connected;
  const ready = checked.length > 0 && chosen.length > 0 && split.preview.ok;

  function divide() {
    haptics.impact();
    onSplit(
      checked.map(({ item }) => ({ itemId: item.id, expectedItemRevision: item.revision })),
      chosen.map(({ id }) => id),
    );
  }

  const footerStatus = error ? <p role="alert" className="mb-2 text-sm text-destructive-text">{error}</p> : undefined;

  return (
    <div className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal">
      <ScreenHeader
        title={room.title}
        subtitle={`Sala ${room.status === "open" ? "aberta" : "fechada"}, ${peopleLabel(split.people.active.length)}`}
        back
        onBack={onBack}
      />
      <main className="mx-auto w-full max-w-lg flex-1 space-y-6 px-4 pt-2 pb-8 md:max-w-2xl">
        {!connected && <p role="status" className="rounded-xl border bg-muted px-4 py-3 text-sm">Reconectando...</p>}

        <LeftoverItems leftovers={leftovers} money={money} uncheckedIds={split.uncheckedIds} locked={locked} onToggle={split.toggleItem} />
        {leftovers.length > 0 && (
          <LeftoverPeople people={split.people} chosenIds={split.chosenIds} locked={locked} onToggle={split.togglePerson} />
        )}
      </main>
      <div className="sticky bottom-0 z-10">
        {notice && (
          <div className="mx-auto max-w-lg px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
            <RoomNotice key={notice.id} {...notice} />
          </div>
        )}
        {leftovers.length === 0 ? (
          <RoomFooter
            status={footerStatus}
            action={<Button type="button" className={roomFooterActionClass} onClick={onBack}>Voltar à sala</Button>}
          />
        ) : (
          <RoomFooter
            status={footerStatus}
            summary={<LeftoverStatement split={split} />}
            action={
              <Button
                type="button"
                className={roomFooterActionClass}
                disabled={!ready || locked}
                pending={pending}
                pendingLabel="Dividindo…"
                onClick={divide}
              >
                <Check aria-hidden="true" strokeWidth={2.5} />
                Dividir
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
}
