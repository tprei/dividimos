import { InviteExit, InviteScreen } from "@/shared/ui/invite-screen";
import { InviteUnavailable } from "@/shared/ui/invite-unavailable";
import type { RoomRefusal } from "./use-room-joining";

const REFUSALS: Record<"room_closed" | "room_cancelled" | "member_excluded", { title: string; next: string }> = {
  room_closed: {
    title: "Essa sala já fechou",
    next: "Os itens já foram divididos. Veja sua parte com quem te convidou.",
  },
  room_cancelled: { title: "Essa sala foi cancelada", next: "Nenhuma conta foi registrada por ela." },
  member_excluded: { title: "Você não pode entrar nessa sala", next: "Combine sua parte direto com quem te convidou." },
};

/** The invite was read, but the room will not take this person. */
export function RoomRefused({ refusal, signedIn }: { refusal: RoomRefusal; signedIn: boolean }) {
  if (refusal === "invalid_token" || refusal === "room_not_found") {
    return <main className="h-full"><InviteUnavailable problem="expired" signedIn={signedIn} /></main>;
  }
  const { title, next } = REFUSALS[refusal];
  return (
    <main className="h-full">
      <InviteScreen
        title={title}
        from={next}
        actions={<InviteExit signedIn={signedIn} />}
        about={!signedIn}
      />
    </main>
  );
}

/** Someone without a seat in this room, or who lost it. */
export function RoomUnavailable({ message, signedIn }: { message: string; signedIn: boolean }) {
  return (
    <main className="h-full">
      <InviteScreen
        title="Não dá pra abrir essa sala"
        from={message}
        actions={<InviteExit signedIn={signedIn} />}
        about={!signedIn}
      />
    </main>
  );
}
