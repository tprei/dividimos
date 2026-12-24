import { InviteExit, InviteScreen } from "@/shared/ui/invite-screen";
import { InviteUnavailable } from "@/shared/ui/invite-unavailable";
import type { RoomRefusal } from "./use-room-joining";

/** The invite was read, but the room will not take anyone else. */
export function RoomRefused({ refusal, signedIn }: { refusal: RoomRefusal; signedIn: boolean }) {
  if (refusal === "invalid_token" || refusal === "room_not_found") {
    return <main className="h-full"><InviteUnavailable problem="expired" signedIn={signedIn} /></main>;
  }
  const cancelled = refusal === "room_cancelled";
  return (
    <main className="h-full">
      <InviteScreen
        title={cancelled ? "Essa sala foi cancelada" : "Essa sala já fechou"}
        from={cancelled ? "Nenhuma conta foi registrada por ela." : "Os itens já foram divididos. Veja sua parte com quem te convidou."}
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
