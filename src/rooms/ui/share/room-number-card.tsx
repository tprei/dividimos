import { NumberTiles } from "@/rooms/ui/number/number-tiles";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";

export type RoomNumberState =
  | { status: "loading" }
  | { status: "ready"; digits: string }
  | { status: "expired" }
  | { status: "failed"; message: string };

export interface RoomNumberCardProps {
  state: RoomNumberState;
  /** Asks for a number after the last one expired or could not be made. */
  onRenew: () => void;
}

function PendingNumber() {
  return (
    <div role="status" aria-label="Gerando número…" className="grid grid-cols-4 gap-2">
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="aspect-square rounded-control" />
      ))}
    </div>
  );
}

/** The number of a room, to say out loud across the table to whoever does not scan the code. */
export function RoomNumberCard({ state, onRenew }: RoomNumberCardProps) {
  if (state.status === "expired" || state.status === "failed") {
    const failed = state.status === "failed";
    return (
      <div
        role={failed ? "alert" : "status"}
        className="flex min-h-19 flex-col items-center justify-center gap-2 text-center"
      >
        <p className={failed ? "text-sm text-pretty text-destructive-text" : "text-sm text-obj-ink-soft"}>
          {failed ? state.message : "Esse número venceu"}
        </p>
        <Button type="button" onClick={onRenew}>
          {failed ? "Tentar de novo" : "Novo número"}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-center text-sm text-obj-ink-soft">
        ou digite em <b className="font-bold text-obj-ink">Entrar em sala</b>
      </p>
      <div className="mx-auto w-full max-w-56">
        {state.status === "loading" ? (
          <PendingNumber />
        ) : (
          <div role="group" aria-label="Número da sala" key={state.digits}>
            <NumberTiles digits={state.digits} />
          </div>
        )}
      </div>
    </div>
  );
}
