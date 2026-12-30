import { InviteExit, InviteScreen } from "@/shared/ui/invite-screen";
import { InviteUnavailable } from "@/shared/ui/invite-unavailable";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import type { RoomRefusal } from "./use-room-joining";

type RoomBack = { onBack: (() => void) | undefined };

const REFUSALS: Record<"room_closed" | "room_cancelled" | "member_excluded", { title: string; next: string }> = {
  room_closed: {
    title: "Essa sala já fechou",
    next: "Os itens já foram divididos. Veja sua parte com quem te convidou.",
  },
  room_cancelled: { title: "Essa sala foi cancelada", next: "Nenhuma conta foi registrada por ela." },
  member_excluded: { title: "Você não pode entrar nessa sala", next: "Combine sua parte direto com quem te convidou." },
};

/** The invite was read, but the room will not take this person. */
export function RoomRefused({ refusal, signedIn, onBack }: { refusal: RoomRefusal; signedIn: boolean } & RoomBack) {
  if (refusal === "invalid_token" || refusal === "room_not_found") {
    return (
      <main className="h-full">
        <InviteUnavailable problem="expired" signedIn={signedIn} onBack={onBack} />
      </main>
    );
  }
  const { title, next } = REFUSALS[refusal];
  return (
    <main className="h-full">
      <InviteScreen
        title={title}
        from={next}
        actions={<InviteExit signedIn={signedIn} />}
        about={!signedIn}
        onBack={onBack}
      />
    </main>
  );
}

/** Someone without a seat in this room, or who lost it. */
export function RoomUnavailable({ message, signedIn, onBack }: { message: string; signedIn: boolean } & RoomBack) {
  return (
    <main className="h-full">
      <InviteScreen
        title="Não dá pra abrir essa sala"
        from={message}
        actions={<InviteExit signedIn={signedIn} />}
        about={!signedIn}
        onBack={onBack}
      />
    </main>
  );
}

type RoomLoadErrorProps = { message: string; retrying?: boolean; onRetry: () => void } & RoomBack;

export function RoomLoadError({ message, retrying, onRetry, onBack }: RoomLoadErrorProps) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      <ScreenHeader back={onBack !== undefined} onBack={onBack} title="Sala de divisão" />
      <div className="flex flex-1 items-center justify-center">
        <SyncErrorState message={message} onRetry={onRetry} retrying={retrying} />
      </div>
    </main>
  );
}
